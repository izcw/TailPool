package main

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestShareFolderDrives(t *testing.T) {
	_, s := seed(t)
	m := s.m
	m.file = filepath.Join(t.TempDir(), "Settings", "settings.json")
	m.control = randomToken(20)
	t.Cleanup(func() { s.shares[1:].close() })
	root := filepath.Join(t.TempDir(), "图库")
	for _, dir := range []string{"已整理", "2026/旅行", "PF-TRASH", ".private"} {
		must(t, os.MkdirAll(filepath.Join(root, dir), 0700))
	}
	must(t, os.WriteFile(filepath.Join(root, "private.txt"), []byte("private"), 0600))
	_ = os.Symlink(t.TempDir(), filepath.Join(root, "link"))
	jsonBody := func(v any) string { b, e := json.Marshal(v); must(t, e); return string(b) }
	grant := jsonBody(fields{"path": root})
	if w := localRequest(m, "POST", "manage/storage", grant, false, nil); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "POST", "/api/manage/storage", grant, nil); w.Code < 400 {
		t.Fatal(w.Code)
	}
	m.diskRoots = func() []diskRoot { return []diskRoot{{Name: "D:", path: root}} }
	loc := m.drives()[0]
	list := func(path string, want int) string {
		t.Helper()
		w := invoke(s, "GET", "/api/share-folder"+path, "", nil)
		if w.Code != want || strings.Contains(w.Body.String(), filepath.Dir(root)) || strings.Contains(w.Body.String(), root) {
			t.Fatal(w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	if got := list("", 200); !strings.Contains(got, "D:") || !strings.Contains(got, loc.ID) {
		t.Fatal(got)
	}
	dir := func(rel string, want int) (string, string) {
		t.Helper()
		result := list("?storage="+loc.ID+"&path="+url.QueryEscape(rel), want)
		var item struct{ Version string }
		must(t, json.Unmarshal([]byte(result), &item))
		return result, item.Version
	}
	contents, rootVersion := dir("", 200)
	if !strings.Contains(contents, "已整理") || !strings.Contains(contents, "2026") || strings.Contains(contents, "private") || strings.Contains(contents, "link") || strings.Contains(contents, "TRASH") {
		t.Fatal(contents)
	}
	for _, invalid := range []string{"..", "2026/../已整理", "/", "link", "private.txt", "PF-TRASH", ".private"} {
		dir(invalid, 409)
	}
	publish := func(choice shareChoice, want int) shareInfo {
		t.Helper()
		w := invoke(s, "POST", "/api/share-folder", jsonBody(choice), nil)
		if w.Code != want {
			t.Fatal(choice, w.Code, w.Body.String())
		}
		var item shareInfo
		must(t, json.Unmarshal(w.Body.Bytes(), &item))
		return item
	}
	publish(shareChoice{Local: root, NewFolder: "未授权"}, 409)
	publish(shareChoice{Storage: loc.ID, Version: rootVersion}, 409)
	for _, name := range []string{".private", "PF-TRASH", "CON", "abc/def", "../abc", "已整理", "2026"} {
		publish(shareChoice{Storage: loc.ID, Version: rootVersion, NewFolder: name}, 409)
	}
	_, version := dir("已整理", 200)
	existing := publish(shareChoice{Storage: loc.ID, Path: "已整理", Version: version}, 201)
	if existing.Edit || existing.Upload || existing.Name != "已整理" || s.shares.find(existing.ID) == nil {
		t.Fatal(existing)
	}
	dir("已整理", 409)
	_, version = dir("2026/旅行", 200)
	input := shareChoice{Storage: loc.ID, Path: "2026/旅行", NewFolder: "海边", Version: version}
	fresh := publish(input, 201)
	if !fresh.Upload || !fresh.Edit || fresh.Name != "海边" || s.shares.find(fresh.ID) == nil {
		t.Fatal(fresh)
	}
	publish(input, 409)
	m.diskRoots = func() []diskRoot { return nil }
	input.NewFolder = "二月"
	publish(input, 409)
	dir("", 409)
	saved, err := readSettings(m.file)
	must(t, err)
	check := saved.openSaved()
	defer check.close()
	if len(check) != 2 || !check.find(fresh.ID).Edit || check.find(existing.ID).Upload {
		t.Fatal(saved)
	}
}

func TestShareFolderReplacedAndRollback(t *testing.T) {
	_, s := seed(t)
	m := s.m
	parent := t.TempDir()
	base := filepath.Join(parent, "storage")
	child := filepath.Join(base, "child")
	must(t, os.MkdirAll(child, 0700))
	m.diskRoots = func() []diskRoot { return []diskRoot{{Name: "D:", path: base}} }
	input := shareChoice{Storage: m.drives()[0].ID, Path: "child", NewFolder: "new"}
	dir, _, err := m.diskAccessLocked().storageDir(input, false, m.drives())
	must(t, err)
	input.Version = directoryVersion(dir)
	must(t, dir.Close())
	m.file = filepath.Join(t.TempDir(), "bad", "settings.json")
	must(t, os.WriteFile(filepath.Dir(m.file), []byte("blocked"), 0600))
	if _, err := m.createShare(input, s); err == nil {
		t.Fatal("save should fail")
	}
	if _, err = os.Stat(filepath.Join(child, "new")); !os.IsNotExist(err) {
		t.Fatal("incomplete directory", err)
	}
	m.file = ""
	must(t, os.Rename(child, child+"-old"))
	must(t, os.Mkdir(child, 0700))
	if _, err = m.createShare(input, s); err == nil {
		t.Fatal("stale selection")
	}
	must(t, os.Rename(base, base+"-old"))
	must(t, os.MkdirAll(child, 0700))
	if _, _, err = m.diskAccessLocked().storageDir(input, false, m.drives()); err == nil {
		t.Fatal("replaced approval")
	}
	if len(m.cfg.Folders) != 0 {
		t.Fatal(m.cfg.Folders)
	}
}

func TestFirstShareFromDrive(t *testing.T) {
	ctx := t.Context()
	file := filepath.Join(t.TempDir(), "profile", "settings.json")
	m := restored(t, file)
	root := t.TempDir()
	if m.sharing != nil || m.cfg.Running || m.state(ctx)["firstShareReady"] != true {
		t.Fatal("an empty library must only open after a deliberate start")
	}
	must(t, m.start(ctx, defaultPort, false))
	m.shutdown()
	m = restored(t, file)
	m.check(ctx)
	m.check(ctx)
	if m.sharing == nil || len(m.sharing.remote.shares) != 0 {
		t.Fatal("expected an empty library after restart")
	}
	s := m.sharing.remote
	w := invoke(s, "GET", "/api/device", "", nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"firstShareReady":true`) || !strings.Contains(w.Body.String(), `"shares":[]`) || strings.Contains(w.Body.String(), root) {
		t.Fatal(w.Code, w.Body.String())
	}
	m.diskRoots = func() []diskRoot { return []diskRoot{{Name: "C:", path: root}} }
	loc := m.drives()[0]
	w = invoke(s, "GET", "/api/share-folder?storage="+loc.ID, "", nil)
	var listing struct{ Version string }
	must(t, json.Unmarshal(w.Body.Bytes(), &listing))
	created, err := m.createShare(shareChoice{Storage: loc.ID, Version: listing.Version, NewFolder: "第一份"}, s)
	must(t, err)
	if !created.Edit || !created.Upload || len(m.cfg.Folders) != 1 || m.cfg.Folders[0].Path != filepath.Join(root, "第一份") {
		t.Fatal(created)
	}
	m.diskRoots = func() []diskRoot { return nil }
	if m.sharing == nil || s.shares.find(created.ID) == nil {
		t.Fatal("removing the disk from the picker must not unpublish existing shares")
	}
	must(t, m.remove(created.ID))
	if m.cfg.Running || m.sharing != nil {
		t.Fatal("last share removal did not stop service")
	}
}

func TestDriveBoundaries(t *testing.T) {
	_, s := seed(t)
	m := s.m
	root := t.TempDir()
	m.file = filepath.Join(root, "个人", "设置", "prefs.json")
	m.defaultDownloads = filepath.Join(root, "下载", "TailPool")
	for _, p := range []string{"个人/设置", "下载/PrivateFiles", "下载/TailPool", "下载/测试", "新盘/资料", "$RECYCLE.BIN", ".secret", "Library"} {
		must(t, os.MkdirAll(filepath.Join(root, p), 0700))
	}
	m.diskRoots = func() []diskRoot { return []diskRoot{{Name: "D:", path: root}} }
	id := m.drives()[0].ID
	var version string
	check := func(path string, want int, canShare bool) {
		t.Helper()
		w := invoke(s, "GET", "/api/share-folder?storage="+id+"&path="+url.QueryEscape(path), "", nil)
		if w.Code != want {
			t.Fatal(path, w.Code, w.Body.String())
		}
		if want == 200 {
			var data struct {
				Version  string
				CanShare bool
			}
			must(t, json.Unmarshal(w.Body.Bytes(), &data))
			if data.CanShare != canShare || data.Version == "" || strings.Contains(w.Body.String(), "设置") || strings.Contains(w.Body.String(), "PrivateFiles") {
				t.Fatal(path, w.Body.String())
			}
			version = data.Version
		}
	}
	check("", 200, false)
	check("个人", 200, false)
	if _, err := m.createShare(shareChoice{Storage: id, Path: "个人", Version: version}, s); err == nil {
		t.Fatal("published a parent of settings")
	}
	check("个人/设置", 409, false)
	check("下载", 200, false)
	check("下载/PrivateFiles", 409, false)
	check("下载/TailPool", 409, false)
	check("下载/测试", 200, true)
	check("$RECYCLE.BIN", 409, false)
	check(".secret", 409, false)
	check("新盘/资料", 200, true)
	check("新盘", 200, true)
	newChild, err := m.createShare(shareChoice{Storage: id, Path: "新盘", NewFolder: "手机", Version: version}, s)
	must(t, err)
	t.Cleanup(func() { s.shares[1:].close() })
	if newChild.Name != "手机" {
		t.Fatal(newChild)
	}
	check("新盘", 200, false)
	check("新盘/手机", 409, false)
	check("新盘/资料", 200, true)
	if _, err = m.createShare(shareChoice{Storage: id, Local: root, Path: "新盘/资料", Version: version}, s); err == nil {
		t.Fatal("accepted absolute input")
	}
	// A drive newly attached at the same path must not inherit prior UI choices.
	m.diskRoots = func() []diskRoot { return []diskRoot{{Name: "D:", path: filepath.Join(root, "新盘")}} }
	check("资料", 409, false)
}

func TestOlderLocationConfig(t *testing.T) {
	cfg := defaults()
	cfg.LegacyStorage = json.RawMessage(`[{"id":"previous","path":"old","fileID":"old-id"}]`)
	file := filepath.Join(t.TempDir(), "settings.json")
	must(t, writeSettings(file, cfg))
	got, err := readSettings(file)
	must(t, err)
	if len(got.LegacyStorage) > 0 || got.Running {
		t.Fatal("a v0.5.7 location should not be active or start sharing")
	}
}
