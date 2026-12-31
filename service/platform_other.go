//go:build linux || darwin

package main

import (
	"context"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
)

func redirect(info fs.FileInfo) bool { return info.Mode()&fs.ModeSymlink != 0 }
func directoryID(f *os.File) (string, error) {
	info, err := f.Stat()
	if err != nil {
		return "", err
	}
	d := info.Sys().(*syscall.Stat_t)
	return fmt.Sprintf("%x:%x", d.Dev, d.Ino), nil
}
func executable(paths ...string) string {
	for _, p := range paths {
		if st, err := os.Stat(p); err == nil && st.Mode().IsRegular() && st.Mode().Perm()&0111 != 0 {
			return p
		}
	}
	return ""
}
func installedCLI() string {
	if runtime.GOOS == "darwin" {
		return executable("/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/opt/local/bin/tailscale")
	}
	return executable("/usr/bin/tailscale", "/usr/local/bin/tailscale", "/snap/bin/tailscale", "/usr/sbin/tailscale")
}
func tailscaleCLI(ctx context.Context, args ...string) ([]byte, error) {
	exe := installedCLI()
	if exe == "" {
		return nil, errNoCLI
	}
	cmd := exec.CommandContext(ctx, exe, args...)
	cmd.Dir = "/"
	if runtime.GOOS == "darwin" {
		cmd.Env = append(os.Environ(), "TAILSCALE_BE_CLI=1")
	}
	return cmd.Output()
}
func chooseDirectory() (string, error) {
	var c *exec.Cmd
	switch {
	case runtime.GOOS == "darwin":
		c = exec.Command("/usr/bin/osascript", "-e", `POSIX path of (choose folder with prompt "选择本机文件夹")`)
	case executable("/usr/bin/zenity") != "":
		c = exec.Command("/usr/bin/zenity", "--file-selection", "--directory", "--title=选择本机文件夹")
	case executable("/usr/bin/kdialog") != "":
		c = exec.Command("/usr/bin/kdialog", "--getexistingdirectory")
	default:
		return "", fmt.Errorf("no desktop chooser")
	}
	b, err := c.Output()
	if err != nil {
		if exit, ok := err.(*exec.ExitError); ok && (strings.Contains(string(exit.Stderr), "(-128)") || runtime.GOOS == "linux" && exit.ExitCode() == 1) {
			return "", nil
		}
		return "", err
	}
	return strings.TrimRight(string(b), "\r\n"), nil
}
func openURL(url string) error {
	cmd := exec.Command("/usr/bin/xdg-open", url)
	if runtime.GOOS == "darwin" {
		cmd = exec.Command("/usr/bin/open", url)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}
func desktopError(msg string) {
	fmt.Fprintln(os.Stderr, msg)
	if runtime.GOOS == "darwin" {
		_ = exec.Command("/usr/bin/osascript", "-e", `on run argv
 display alert "TailPool" message (item 1 of argv)
end run`, msg).Run()
	} else if os.Getenv("DISPLAY") != "" && executable("/usr/bin/zenity") != "" {
		_ = exec.Command("/usr/bin/zenity", "--error", "--no-markup", "--title=TailPool", "--text="+msg).Run()
	}
}

func revealFile(path string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if runtime.GOOS == "darwin" {
		return exec.CommandContext(ctx, "/usr/bin/open", "-R", path).Run()
	}
	// FileManager1 reveals the item without launching it. Some lightweight
	// file managers only implement opening the containing directory.
	if dbus := executable("/usr/bin/dbus-send"); dbus != "" && !strings.Contains(path, ",") {
		uri := (&url.URL{Scheme: "file", Path: path}).String()
		if err := exec.CommandContext(ctx, dbus, "--session", "--print-reply", "--reply-timeout=2000", "--dest=org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1.ShowItems", "array:string:"+uri, "string:").Run(); err == nil {
			return nil
		}
	}
	return openURL(filepath.Dir(path))
}

func defaultDownloadPath() string {
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return ""
	}
	dir := filepath.Join(home, "Downloads")
	if runtime.GOOS == "linux" {
		if config, err := os.UserConfigDir(); err == nil {
			cfg := filepath.Join(config, "user-dirs.dirs")
			if st, e := os.Stat(cfg); e == nil && st.Mode().IsRegular() && st.Size() < 64<<10 {
				if data, e := os.ReadFile(cfg); e == nil {
					if target := xdgDownloads(home, string(data)); target != "" {
						dir = target
					}
				}
			}
		}
	}
	return filepath.Join(dir, "TailPool")
}

// Parse the literal directory only. Never run a user's shell configuration.
func xdgDownloads(home, config string) string {
	for _, line := range strings.Split(config, "\n") {
		v, ok := strings.CutPrefix(strings.TrimSpace(line), `XDG_DOWNLOAD_DIR="`)
		if !ok || !strings.HasSuffix(v, `"`) {
			continue
		}
		v = strings.TrimSuffix(v, `"`)
		if suffix, ok := strings.CutPrefix(v, "$HOME/"); ok {
			if suffix == "" || !filepath.IsLocal(suffix) {
				return ""
			}
			v = filepath.Join(home, suffix)
		}
		if strings.ContainsAny(v, "$\"\\\x60\x00") || !filepath.IsAbs(v) || filepath.Dir(v) == v || filepath.Clean(v) == filepath.Clean(home) {
			return ""
		}
		return filepath.Clean(v)
	}
	return ""
}
