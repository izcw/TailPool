//go:build darwin || linux

package main

import (
	"bytes"
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const loginMarker = "PrivateFiles desktop login item v1"

func loginFile(exe string) (path, body string, err error) {
	if !filepath.IsAbs(exe) || strings.ContainsAny(exe, "\r\n\t") {
		return "", "", errors.New("程序路径不适合自动启动。")
	}
	if runtime.GOOS == "darwin" {
		home, e := os.UserHomeDir()
		if e != nil {
			return "", "", e
		}
		var arg bytes.Buffer
		if e = xml.EscapeText(&arg, []byte(exe)); e != nil {
			return "", "", e
		}
		path = filepath.Join(home, "Library", "LaunchAgents", "app.privatefiles.desktop.plist")
		body = `<?xml version="1.0" encoding="UTF-8"?>
<!-- ` + loginMarker + ` -->
<plist version="1.0"><dict>
<key>Label</key><string>app.privatefiles.desktop</string>
<key>ProgramArguments</key><array><string>` + arg.String() + `</string><string>--autostart</string></array>
<key>LimitLoadToSessionType</key><string>Aqua</string>
<key>RunAtLoad</key><true/>
</dict></plist>
`
	} else {
		dir, e := os.UserConfigDir()
		if e != nil {
			return "", "", e
		}
		path = filepath.Join(dir, "autostart", "PrivateFiles.desktop")
		// Avoid field codes, shell expansion and ambiguous escaping in Exec.
		if strings.ContainsAny(exe, "\"%$\\\x60") {
			return "", "", errors.New("请将程序移至不含特殊字符的固定目录。")
		}
		body = "[Desktop Entry]\n# " + loginMarker + "\nType=Application\nName=TailPool\nExec=\"" + exe + "\" --autostart\nTerminal=false\n"
	}
	return path, body, nil
}

// Only a user-initiated action in the authenticated desktop settings writes
// the current user's login entry. Neither normal launch nor installation does.
func loginSetting(set *bool) (bool, error) {
	exe, err := os.Executable()
	if err != nil {
		return false, err
	}
	path, body, err := loginFile(exe)
	if err != nil {
		return false, err
	}
	old, err := os.ReadFile(path)
	exists := err == nil
	if err != nil && !os.IsNotExist(err) {
		return false, errors.New("无法读取用户的登录启动设置。")
	}
	if exists && !strings.Contains(string(old), loginMarker) {
		return false, errors.New("检测到同名启动项，已保留原文件。")
	}
	if set == nil {
		if exists && string(old) != body {
			return true, errors.New("自启路径已改变，请关闭后重新开启。")
		}
		return exists, nil
	}
	if !*set {
		if exists {
			err = os.Remove(path)
			if err != nil {
				return true, errors.New("无法移除登录启动项。")
			}
		}
		return false, nil
	}
	if runtime.GOOS == "darwin" && strings.Contains(exe, "/AppTranslocation/") {
		return false, errors.New("请将 TailPool 移至应用程序文件夹后再开启。")
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return false, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".privatefiles-*")
	if err != nil {
		return false, err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.WriteString(body); err == nil {
		err = tmp.Sync()
	}
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		return false, errors.New("无法保存用户的登录启动设置。")
	}
	return true, nil
}
