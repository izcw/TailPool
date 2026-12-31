package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestMoveNoReplace(t *testing.T) {
	m, dir, id := testDesktop(t)
	target := filepath.Join(dir, "归档")
	must(t, os.Mkdir(target, 0700))
	send := func(src, dest string, folder bool, delta int64, status int) {
		srcPath := filepath.Join(dir, src)
		st, err := os.Stat(srcPath)
		must(t, err)
		payload, err := json.Marshal(map[string]any{"path": src, "destination": dest, "changed": st.ModTime().UnixMilli() + delta, "folder": folder})
		must(t, err)
		w := localRequest(m, http.MethodPost, "library/local/move?share="+id, string(payload), true, nil)
		if w.Code != status {
			t.Fatalf("move %s -> %s got %d, want %d: %s", src, dest, w.Code, status, w.Body.String())
		}
	}
	send("notes.txt", "归档", false, 0, 403)
	must(t, m.permission(id, true, false))
	send("notes.txt", "归档", false, 0, 403)
	must(t, m.permission(id, true, true))
	send("notes.txt", "归档", false, 1, 409)
	send("归档", "归档/嵌套", true, 0, 400)
	send("notes.txt", "../其他位置", false, 0, 400)
	send("notes.txt", "PF-TRASH", false, 0, 400)
	send("notes.txt", "不存在", false, 0, 404)
	send("notes.txt", "归档", false, 0, 200)
	winner := filepath.Join(target, "notes.txt")
	if _, err := os.Stat(filepath.Join(dir, "notes.txt")); !os.IsNotExist(err) {
		t.Fatal("source still present")
	}
	must(t, os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("replacement"), 0600))
	send("notes.txt", "归档", false, 0, 409)
	for file, text := range map[string]string{winner: "draft", filepath.Join(dir, "notes.txt"): "replacement"} {
		b, err := os.ReadFile(file)
		must(t, err)
		if string(b) != text {
			t.Fatal("overwrite", file)
		}
	}
	must(t, os.Mkdir(filepath.Join(dir, "福船 + 模型"), 0700))
	send("福船 + 模型", "归档", true, 0, 200)
	if _, err := os.Stat(filepath.Join(target, "福船 + 模型")); err != nil {
		t.Fatal(err)
	}
	send("归档/福船 + 模型", "", true, 0, 200)
	if _, err := os.Stat(filepath.Join(dir, "福船 + 模型")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(dir, "link")); err == nil {
		// Some Wine configurations report success but do not create a symlink.
		if _, e := os.Lstat(filepath.Join(dir, "link")); e == nil {
			send("notes.txt", "link", false, 0, 403)
		} else {
			send("notes.txt", "link", false, 0, 404)
		}
	}
}

func TestMoveBetweenWritableShares(t *testing.T) {
	m, dir, id := testDesktop(t)
	target := t.TempDir()
	must(t, m.addFolder(target, false))
	to := m.cfg.Folders[1].ID
	source := filepath.Join(dir, "notes.txt")
	other := filepath.Join(target, "notes.txt")
	st, err := os.Stat(source)
	must(t, err)
	send := func(destID, path, folder string, delta int64, status int) {
		t.Helper()
		payload, err := json.Marshal(map[string]any{"path": path, "destination": folder, "changed": st.ModTime().UnixMilli() + delta})
		must(t, err)
		w := localRequest(m, http.MethodPost, "library/local/move-between?share="+id+"&to="+destID, string(payload), true, nil)
		if w.Code != status {
			t.Fatalf("move between shares: got %d, want %d: %s", w.Code, status, w.Body.String())
		}
	}
	must(t, m.permission(to, true, true))
	send(to, "notes.txt", "", 0, 403)
	must(t, m.permission(id, true, true))
	must(t, m.permission(to, true, false))
	send(to, "notes.txt", "", 0, 403)
	must(t, m.permission(to, true, true))
	send("missing", "notes.txt", "", 0, 404)
	send(to, "notes.txt", "..", 0, 400)
	send(to, "../notes.txt", "", 0, 400)
	send(to, "notes.txt", "", 1, 409)
	must(t, os.WriteFile(other, []byte("kept"), 0600))
	send(to, "notes.txt", "", 0, 409)
	for path, want := range map[string]string{source: "draft", other: "kept"} {
		b, err := os.ReadFile(path)
		must(t, err)
		if string(b) != want {
			t.Fatalf("unexpected contents in %s", path)
		}
	}
	must(t, os.Mkdir(filepath.Join(target, "归档"), 0700))
	send(to, "notes.txt", "归档", 0, 200)
	if _, err := os.Stat(source); !os.IsNotExist(err) {
		t.Fatal("source still present")
	}
	b, err := os.ReadFile(filepath.Join(target, "归档", "notes.txt"))
	must(t, err)
	if string(b) != "draft" {
		t.Fatal("moved contents changed")
	}
}

func TestMobileCutToOtherShare(t *testing.T) {
	root, server := seed(t)
	other := t.TempDir()
	more, err := openShares([]selection{{other, true}})
	must(t, err)
	defer more.close()
	server.shares[0].Upload = true
	server.shares[0].Edit = true
	server.shares = append(server.shares, more[0])
	const name = "照片 & 文档"
	must(t, os.Mkdir(filepath.Join(other, name), 0700))
	src, err := os.Stat(filepath.Join(root, name))
	must(t, err)
	payload, err := json.Marshal(map[string]any{"path": name, "folder": true, "changed": src.ModTime().UnixMilli(), "destination": name})
	must(t, err)
	url := "/api/move-between?share=" + server.shares[0].ID + "&to=" + server.shares[1].ID
	if w := invoke(server, "POST", url, string(payload), nil); w.Code != 403 {
		t.Fatalf("upload-only target: got %d", w.Code)
	}
	server.shares[1].Edit = true
	if w := invoke(server, "POST", url, string(payload), nil); w.Code != 200 {
		t.Fatalf("mobile move: got %d: %s", w.Code, w.Body.String())
	}
	if _, err := os.Stat(filepath.Join(root, name)); !os.IsNotExist(err) {
		t.Fatal("source still present")
	}
	b, err := os.ReadFile(filepath.Join(other, name, name, "相册 + 1.txt"))
	must(t, err)
	if string(b) != "hello iPhone" {
		t.Fatal("contents changed")
	}
}
