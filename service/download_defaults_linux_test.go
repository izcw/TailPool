package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestXDGDownloadDestination(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	for line, want := range map[string]string{
		"":                                 "Downloads",
		`XDG_DOWNLOAD_DIR="$HOME/下载 内容"`:   "下载 内容",
		`XDG_DOWNLOAD_DIR="$HOME/"`:        "Downloads",
		`XDG_DOWNLOAD_DIR="$HOME/../test"`: "Downloads",
		`XDG_DOWNLOAD_DIR="$(something)"`:  "Downloads",
		`XDG_DOWNLOAD_DIR="/tmp/$name"`:    "Downloads",
	} {
		must(t, os.WriteFile(filepath.Join(home, "user-dirs.dirs"), []byte(line), 0600))
		if got := defaultDownloadPath(); got != filepath.Join(home, want, "TailPool") {
			t.Fatal(line, got)
		}
	}
}
