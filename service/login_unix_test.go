//go:build linux || darwin

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDesktopLoginSetting(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, "config"))
	exe, err := os.Executable()
	must(t, err)
	file, body, err := loginFile(exe)
	must(t, err)
	if !strings.HasPrefix(file, home+string(os.PathSeparator)) || !strings.Contains(body, "--autostart") {
		t.Fatal("not an isolated test profile")
	}
	check := func(set *bool, want bool) {
		t.Helper()
		actual, e := loginSetting(set)
		must(t, e)
		if actual != want {
			t.Fatal(actual, want)
		}
	}
	on, off := true, false
	check(nil, false)
	if _, e := os.Stat(file); !os.IsNotExist(e) {
		t.Fatal("startup enabled by inspection")
	}
	check(&on, true)
	check(nil, true)
	data, err := os.ReadFile(file)
	must(t, err)
	if string(data) != body {
		t.Fatal("wrong startup command")
	}
	check(&off, false)
	check(nil, false)
	must(t, os.WriteFile(file, []byte("another application"), 0600))
	for _, value := range []*bool{&on, &off} {
		if _, e := loginSetting(value); e == nil {
			t.Fatal("replaced another login item")
		}
	}
	data, err = os.ReadFile(file)
	must(t, err)
	if string(data) != "another application" {
		t.Fatal("overwrote login item")
	}
	if _, _, err = loginFile("/opt/Apps/test\nfile"); err == nil {
		t.Fatal("invalid path")
	}
}
