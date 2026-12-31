//go:build !windows

package main

import (
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// Unix doesn't expose drive letters. Start at the user's home and local
// data volumes, never at the system root or virtual filesystems.
func systemDrives() []diskRoot {
	var disks []diskRoot
	home, err := os.UserHomeDir()
	if err == nil && filepath.IsAbs(home) && filepath.Dir(home) != home {
		disks = append(disks, diskRoot{Name: filepath.Base(home), path: home})
	}
	mounts := []string{"/Volumes"}
	if runtime.GOOS == "linux" {
		mounts = []string{"/mnt", "/media"}
		if home != "" {
			mounts = append(mounts, filepath.Join("/media", filepath.Base(home)))
		}
	}
	for _, parent := range mounts {
		entries, _ := os.ReadDir(parent)
		for _, entry := range entries {
			if !entry.IsDir() || !diskComponent(entry.Name()) {
				continue
			}
			path := filepath.Join(parent, entry.Name())
			if path == home || (parent == "/media" && entry.Name() == filepath.Base(home)) {
				continue
			}
			disks = append(disks, diskRoot{Name: entry.Name(), path: path})
		}
	}
	return disks
}

func privateDirectory(path string, _ fs.FileInfo) bool {
	switch strings.ToLower(filepath.Base(path)) {
	case "library", "system volume information", "lost+found":
		return true
	}
	return false
}
func canonicalComponent(string) bool { return true }
func userContainer(string) bool      { return false }
