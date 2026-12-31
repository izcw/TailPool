package main

import (
	"io/fs"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/windows"
)

// GetLogicalDrives also includes network mappings and empty card readers.
// Only fixed/removable volumes that can actually be opened are offered.
func systemDrives() []diskRoot {
	mask, err := windows.GetLogicalDrives()
	if err != nil {
		return nil
	}
	var drives []diskRoot
	for i := 0; i < 26; i++ {
		if mask&(1<<i) == 0 {
			continue
		}
		name := string(rune('A'+i)) + ":"
		path := name + `\`
		if localVolume(path) {
			drives = append(drives, diskRoot{path: path, Name: name})
		}
	}
	return drives
}

func privateDirectory(path string, info fs.FileInfo) bool {
	if info != nil {
		if data, ok := info.Sys().(*syscall.Win32FileAttributeData); ok &&
			data.FileAttributes&(windows.FILE_ATTRIBUTE_HIDDEN|windows.FILE_ATTRIBUTE_SYSTEM) != 0 {
			return true
		}
	}
	switch strings.ToLower(filepath.Base(path)) {
	case "windows", "program files", "program files (x86)", "programdata", "system volume information", "recovery", "perflogs", "appdata", "windows.old", "windowsapps", "msocache", "config.msi":
		return true
	}
	return false
}

// Resolve DOS aliases before accepting a supplied component. A client should
// not be able to select a hidden folder using an alternate 8.3 name.
func canonicalComponent(path string) bool {
	if !strings.Contains(filepath.Base(path), "~") {
		return true
	}
	var buf [windows.MAX_PATH + 1]uint16
	n, err := windows.GetLongPathName(u16(path), &buf[0], uint32(len(buf)))
	return err == nil && n > 0 && int(n) < len(buf) && strings.EqualFold(filepath.Base(windows.UTF16ToString(buf[:n])), filepath.Base(path))
}

func userContainer(path string) bool {
	parts := strings.Split(strings.TrimPrefix(path, filepath.VolumeName(path)+`\`), `\`)
	return len(parts) <= 2 && strings.EqualFold(parts[0], "Users")
}
