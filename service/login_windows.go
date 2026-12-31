package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// This entry belongs to the current desktop user and is visible in Windows
// Startup Apps. A read never creates the key. Only an explicit local panel
// action can add, change or remove the value.
const loginKey = `Software\Microsoft\Windows\CurrentVersion\Run`
const loginValue = "PrivateFiles"
const loginFlag = "--autostart"

func loginSetting(set *bool) (bool, error) {
	exe, err := os.Executable()
	if err != nil || !filepath.IsAbs(exe) {
		return false, errors.New("无法确定程序位置。")
	}
	return updateLogin(loginKey, exe, set)
}

func updateLogin(key, exe string, set *bool) (bool, error) {
	var k registry.Key
	var err error
	if set != nil && *set {
		k, _, err = registry.CreateKey(registry.CURRENT_USER, key, registry.QUERY_VALUE|registry.SET_VALUE)
	} else {
		access := uint32(registry.QUERY_VALUE)
		if set != nil {
			access |= registry.SET_VALUE
		}
		k, err = registry.OpenKey(registry.CURRENT_USER, key, access)
		if errors.Is(err, registry.ErrNotExist) {
			return false, nil
		}
	}
	if err != nil {
		return false, errors.New("无法访问当前用户的 Windows 启动设置。")
	}
	defer k.Close()
	value, kind, err := k.GetStringValue(loginValue)
	exists := err == nil
	if exists {
		args, parseErr := windows.DecomposeCommandLine(value)
		if kind != registry.SZ || parseErr != nil || len(args) != 2 || args[1] != loginFlag || !matchesStartupProgram(args[0], exe) {
			return false, errors.New("Windows 中存在同名启动项，已保留原设置。")
		}
	} else if !errors.Is(err, registry.ErrNotExist) {
		return false, errors.New("无法读取 Windows 启动项。")
	}
	cmd := `"` + exe + `" ` + loginFlag
	enabled := exists && strings.EqualFold(value, cmd)
	if set == nil {
		if exists && !enabled {
			return true, errors.New("启动项指向旧位置。请关闭后重新开启，以使用当前程序。")
		}
		return enabled, nil
	}
	if *set {
		if len(utf16.Encode([]rune(cmd))) >= 260 || !localVolume(exe) {
			return enabled, errors.New("请把程序解压到本机较短的固定路径后，再开启自启动。")
		}
		err = k.SetStringValue(loginValue, cmd)
	} else if exists {
		err = k.DeleteValue(loginValue)
	} else {
		return false, nil
	}
	if err != nil {
		return enabled, errors.New("未能更改 Windows 启动项，请检查当前用户权限。")
	}
	return *set, nil
}

// Accept the former executable name so an explicit toggle can update the
// original startup entry after upgrading. Reading it never changes it.
func matchesStartupProgram(saved, current string) bool {
	name := filepath.Base(current)
	return strings.EqualFold(filepath.Base(saved), name) ||
		(strings.EqualFold(name, "TailPool.exe") && filepath.IsAbs(saved) && strings.EqualFold(filepath.Base(saved), "PrivateFiles.exe"))
}
