package main

import (
	"errors"
	"golang.org/x/sys/windows/registry"
	"os"
	"path/filepath"
	"testing"
)

// Exercise the same Windows API under an isolated non-startup test subkey.
// This test never changes the user's actual list of startup apps.
func TestWindowsLoginOption(t *testing.T) {
	key := `Software\PrivateFiles-Test-` + randomToken(10)
	path := filepath.Join(t.TempDir(), "支持 空格", "PrivateFiles.exe")
	t.Cleanup(func() { _ = registry.DeleteKey(registry.CURRENT_USER, key) })
	yes, no := true, false
	check := func(set *bool, want bool) {
		t.Helper()
		on, err := updateLogin(key, path, set)
		if err != nil || on != want {
			t.Fatal(on, err, want)
		}
	}
	check(nil, false)
	check(&yes, true)
	check(nil, true)
	otherPath := filepath.Join(t.TempDir(), "PrivateFiles.exe")
	if on, err := updateLogin(key, otherPath, nil); !on || err == nil {
		t.Fatal("incorrect state after moving the executable")
	}
	k, err := registry.OpenKey(registry.CURRENT_USER, key, registry.QUERY_VALUE|registry.SET_VALUE)
	must(t, err)
	defer k.Close()
	v, _, err := k.GetStringValue(loginValue)
	must(t, err)
	if v != `"`+path+`" --autostart` {
		t.Fatal(v)
	}
	path = filepath.Join(filepath.Dir(path), "TailPool.exe")
	if enabled, err := updateLogin(key, path, nil); !enabled || err == nil {
		t.Fatal("old startup entry should be reported as moved")
	}
	check(&yes, true)
	check(nil, true)
	check(&no, false)
	check(nil, false)
	if _, _, err = k.GetStringValue(loginValue); !errors.Is(err, registry.ErrNotExist) {
		t.Fatal(err)
	}
	must(t, k.SetStringValue(loginValue, "some-other-desktop-app"))
	if _, err = updateLogin(key, path, &yes); err == nil {
		t.Fatal("overwrote unrelated entry")
	}
	exe, err := os.Executable()
	must(t, err)
	if _, err = updateLogin(key, exe, &no); err == nil {
		t.Fatal("deleted unrelated entry")
	}
	v, _, err = k.GetStringValue(loginValue)
	must(t, err)
	if v != "some-other-desktop-app" {
		t.Fatal("unexpected mutation")
	}
}
