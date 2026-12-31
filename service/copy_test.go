package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestCopyDoesNotReplaceOrMove(t *testing.T) {
	m, dir, id := testDesktop(t)
	target := t.TempDir()
	must(t, m.addFolder(target, false))
	dest := m.cfg.Folders[1].ID
	st, err := os.Stat(filepath.Join(dir, "notes.txt"))
	must(t, err)
	send := func(source, path, share, folder string, version int64, status int) {
		t.Helper()
		payload, err := json.Marshal(map[string]any{"source": source, "path": path, "size": st.Size(), "changed": st.ModTime().UnixMilli() + version})
		must(t, err)
		w := localRequest(m, http.MethodPost, "library/local/copy?share="+share+"&path="+folder, string(payload), true, nil)
		if w.Code != status {
			t.Fatalf("copy %q -> %q, got %d: %s", path, folder, w.Code, w.Body.String())
		}
	}
	send(id, "notes.txt", dest, "", 0, 403)
	must(t, m.permission(dest, true, false))
	send("missing", "notes.txt", dest, "", 0, 404)
	send(id, "notes.txt", dest, "", 1, 409)
	send(id, "../notes.txt", dest, "", 0, 400)
	send(id, "notes.txt", dest, "..", 0, 400)
	send(id, "notes.txt", dest, "PF-TRASH", 0, 400)
	if os.Symlink(t.TempDir(), filepath.Join(target, "alias")) == nil {
		if _, err := os.Lstat(filepath.Join(target, "alias")); err == nil {
			send(id, "notes.txt", dest, "alias", 0, 403)
		}
	}
	must(t, os.WriteFile(filepath.Join(target, "notes.txt"), []byte("original"), 0600))
	send(id, "notes.txt", dest, "", 0, 201)
	send(id, "notes.txt", dest, "", 0, 201)
	must(t, m.permission(id, true, false))
	send(id, "notes.txt", id, "", 0, 201)
	for path, want := range map[string]string{
		filepath.Join(dir, "notes.txt"): "draft", filepath.Join(target, "notes.txt"): "original",
		filepath.Join(dir, "notes (2).txt"): "draft", filepath.Join(target, "notes (2).txt"): "draft", filepath.Join(target, "notes (3).txt"): "draft",
	} {
		b, err := os.ReadFile(path)
		must(t, err)
		if string(b) != want {
			t.Fatalf("copy %s: %q", path, b)
		}
	}
}
