package main

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDesktopDefaultDownloads(t *testing.T) {
	m, _, id := testDesktop(t)
	out := filepath.Join(t.TempDir(), "Downloads", "TailPool")
	m.defaultDownloads = out
	state := m.state(context.Background())
	if state["downloadPath"] != out || state["defaultDownloadPath"] != out {
		t.Fatal("incorrect initial destination")
	}
	if _, err := os.Stat(filepath.Dir(out)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("settings created a downloads directory")
	}
	route := "library/local/save?share=" + id + "&path=notes.txt"
	if w := localRequest(m, "POST", route, "{}", false, nil); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := localRequest(m, "POST", route+"-missing", "{}", true, nil); w.Code != 409 {
		t.Fatal(w.Code)
	}
	if _, err := os.Stat(filepath.Dir(out)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("unapproved request created a directory")
	}
	save := func(name, subfolder string) {
		t.Helper()
		w := localRequest(m, "POST", route, "{}", true, nil)
		var saved struct{ Token, Name, Subfolder string }
		must(t, json.Unmarshal(w.Body.Bytes(), &saved))
		if w.Code != 200 || saved.Name != name || saved.Subfolder != subfolder || saved.Token == "" || strings.Contains(w.Body.String(), out) {
			t.Fatal(w.Code, w.Body.String())
		}
		var revealed string
		m.reveal = func(p string) error { revealed = p; return nil }
		must(t, m.revealDownload(saved.Token))
		expected, err := filepath.EvalSymlinks(filepath.Join(out, subfolder, name))
		must(t, err)
		if revealed != expected {
			t.Fatal("wrong download location", revealed, expected)
		}
		b, err := os.ReadFile(expected)
		must(t, err)
		if string(b) != "draft" {
			t.Fatal("bad data")
		}
	}
	save("notes.txt", "Studio")
	save("notes (2).txt", "Studio")
	m = restored(t, m.file)
	m.defaultDownloads = out
	if m.cfg.Downloads.FileID == "" {
		t.Fatal("download root was not pinned")
	}
	must(t, m.setupDownloads("group", false))
	save("notes.txt", "")
	must(t, m.setupDownloads("clear", false))
	m = restored(t, m.file)
	m.defaultDownloads = out
	if m.state(context.Background())["downloadPath"] != "" {
		t.Fatal("browser choice not saved")
	}
	if w := localRequest(m, "POST", route, "{}", true, nil); w.Code != 409 {
		t.Fatal("browser mode permitted native save")
	}
	must(t, m.setupDownloads("default", true))
	save("notes (3).txt", "Studio")
	must(t, os.Rename(out, out+".moved"))
	must(t, os.Mkdir(out, 0700))
	if w := localRequest(m, "POST", route, "{}", true, nil); w.Code != 409 {
		t.Fatal("accepted replacement folder")
	}
}

func TestDesktopDefaultRejectsSharedOrRedirectedFolder(t *testing.T) {
	m, folder, _ := testDesktop(t)
	m.defaultDownloads = filepath.Join(folder, "TailPool")
	if _, err := m.downloadDestination(); err == nil {
		t.Fatal("accepted shared folder")
	}
	if _, err := os.Stat(m.defaultDownloads); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("wrote inside share")
	}
	m.defaultDownloads = filepath.Join(filepath.Dir(m.file), "TailPool")
	if _, err := m.downloadDestination(); err == nil {
		t.Fatal("accepted settings folder")
	}
	link := filepath.Join(t.TempDir(), "TailPool")
	if err := os.Symlink(folder, link); err != nil {
		t.Skip("symlinks unavailable")
	}
	m.defaultDownloads = link
	if _, err := m.downloadDestination(); err == nil {
		t.Fatal("accepted redirected download directory")
	}
	m.defaultDownloads = filepath.Join(link, "TailPool")
	if _, err := m.downloadDestination(); err == nil {
		t.Fatal("accepted redirected parent")
	}
}
