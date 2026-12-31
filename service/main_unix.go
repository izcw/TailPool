//go:build darwin || linux

package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

func main() {
	mode := ""
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}
	switch mode {
	case "--help", "-h":
		fmt.Println("TailPool [--no-browser]")
		return
	case "--no-browser", "--desktop-session", "--autostart":
	case "":
		// The clickable launcher exits, so clicking the .app again can ask the
		// resident process to open its authenticated local workspace.
		if runtime.GOOS == "linux" && os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
			mode = "--no-browser"
		} else {
			path, err := os.Executable()
			if err == nil {
				cmd := exec.Command(path, "--desktop-session")
				cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
				err = cmd.Start()
				if err == nil {
					_ = cmd.Process.Release()
					return
				}
			}
			desktopError("无法启动 TailPool。请检查程序位置和权限。")
			os.Exit(1)
		}
	default:
		fmt.Fprintln(os.Stderr, "TailPool [--no-browser]")
		os.Exit(2)
	}
	if err := runDesktop(mode); err != nil {
		if mode == "--no-browser" {
			fmt.Fprintln(os.Stderr, err)
		} else {
			desktopError(err.Error())
		}
		os.Exit(1)
	}
}
func runDesktop(mode string) error {
	base, err := os.UserConfigDir()
	if err != nil {
		return errors.New("无法读取当前用户的配置目录。")
	}
	dir := filepath.Join(base, "PrivateFiles")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	st, err := os.Lstat(dir)
	if err != nil || !st.IsDir() || st.Mode().Perm()&0077 != 0 || st.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return fmt.Errorf("请确认配置目录属于当前用户且权限为 0700。%s", dir)
	}
	lock, err := os.OpenFile(filepath.Join(dir, "session.lock"), os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	socket := filepath.Join(dir, "open.sock")
	if err = unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		if mode == "--autostart" {
			return nil
		}
		if mode == "--no-browser" {
			return errors.New("TailPool 正在运行。请使用首次启动时显示的本机地址。")
		}
		if c, e := net.DialTimeout("unix", socket, time.Second); e == nil {
			_ = c.Close()
			return nil
		}
		return errors.New("TailPool 正在启动，请稍后再次打开。")
	}
	cfgFile := filepath.Join(dir, "settings.json")
	cfg, err := readSettings(cfgFile)
	if err != nil {
		return fmt.Errorf("无法读取设置，未开启共享。请先检查 %s。", cfgFile)
	}
	ln, err := exactListener("127.0.0.1", 0)
	if err != nil {
		return errors.New("无法启动本机服务。")
	}
	defer ln.Close()
	if s, e := os.Lstat(socket); e == nil && s.Mode()&os.ModeSocket != 0 {
		if err = os.Remove(socket); err != nil {
			return err
		}
	}
	ipc, err := net.Listen("unix", socket)
	if err != nil {
		return fmt.Errorf("无法启动本机窗口通知。%w", err)
	}
	defer ipc.Close()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	m := &manager{defaultDownloads: defaultDownloadPath(), control: randomToken(32), run: tailscaleCLI, listen: exactListener, browse: chooseDirectory, exit: cancel, cfg: cfg, file: cfgFile, login: loginSetting}
	defer m.shutdown()
	addr := ln.Addr().String()
	url := "http://" + addr + "/manage#control=" + m.control
	open := func() {
		if err := openURL(url); err != nil {
			desktopError("无法打开默认浏览器。请确认已配置图形桌面及默认浏览器，或在终端使用 --no-browser 运行。")
		}
	}
	admin := server(guard(addr, true, m))
	go func() {
		if err := admin.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			cancel()
		}
	}()
	go m.maintain(ctx)
	go func() {
		for {
			c, e := ipc.Accept()
			if e != nil {
				return
			}
			_ = c.Close()
			if mode != "--no-browser" {
				open()
			}
		}
	}()
	if mode == "--no-browser" {
		fmt.Println("本机管理入口，仅限当前用户，请勿转发。")
		fmt.Println(url)
	} else if mode != "--autostart" {
		open()
	}
	<-ctx.Done()
	stop, done := context.WithTimeout(context.Background(), 2*time.Second)
	defer done()
	_ = admin.Shutdown(stop)
	return nil
}
