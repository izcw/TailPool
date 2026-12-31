package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestEditShare(t *testing.T) {
	m, dir, id := testDesktop(t)
	other := filepath.Join(t.TempDir(), "Other")
	must(t, os.Mkdir(other, 0700))
	must(t, m.addFolder(other, false))
	must(t, m.start(t.Context(), defaultPort, false))
	s := m.sharing.remote
	before := m.cfg.Folders[0]
	op := "edit-share?share=" + id
	send := func(local bool, want int, patch shareChange) {
		t.Helper()
		data, err := json.Marshal(patch)
		must(t, err)
		if local {
			w := localRequest(m, "POST", "library/local/"+op, string(data), true, nil)
			if w.Code != want {
				t.Fatal(w.Code, w.Body)
			}
		} else {
			w := invoke(s, "POST", "/api/"+op, string(data), nil)
			if w.Code != want {
				t.Fatal(w.Code, w.Body)
			}
		}
	}
	if w := localRequest(m, "POST", "library/local/"+op, "{}", false, nil); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "POST", "/api/"+op, `{"path":"/tmp","name":"改路径"}`, nil); w.Code != 400 {
		t.Fatal(w.Code)
	}
	patch := shareChange{Name: "项目", Role: "edit", PreviousName: before.Name, PreviousRole: "read"}
	send(false, 403, patch)
	patch.Role = "read"
	for _, name := range []string{"", "..", "a/b", "a\\b", "\u202eabc", "PF-TRASH"} {
		bad := patch
		bad.Name = name
		send(false, 400, bad)
	}
	duplicate := patch
	duplicate.Name = "OTHER"
	send(false, 409, duplicate)
	send(false, 200, patch)
	send(true, 409, patch)
	if folder := s.shares.find(id); folder.Name != "项目" || folder.Upload || folder.Edit || folder.source != dir {
		t.Fatalf("unexpected live share %#v", folder)
	}
	patch = shareChange{Name: "设计", Role: "edit", PreviousName: "项目", PreviousRole: "read"}
	send(true, 200, patch)
	send(false, 409, shareChange{Name: "过期", Role: "read", PreviousName: "设计", PreviousRole: "read"})
	if folder := s.shares.find(id); folder.Name != "设计" || !folder.Upload || !folder.Edit {
		t.Fatal("access not updated")
	}
	patch = shareChange{Name: "归档", Role: "read", PreviousName: "设计", PreviousRole: "edit"}
	send(false, 200, patch)
	if s.shares.find(id).Edit || s.shares.find(id).Upload {
		t.Fatal("access not reduced")
	}
	cfg, err := readSettings(m.file)
	must(t, err)
	saved := cfg.Folders[0]
	if saved.ID != id || saved.Path != dir || saved.FileID != before.FileID || saved.Name != "归档" || saved.Upload || saved.Edit {
		t.Fatalf("changed share identity %#v", saved)
	}
	checkFile(t, filepath.Join(dir, "notes.txt"), "draft")
	w := localRequest(m, "POST", "manage/security", `{"action":"access","id":"nPhone","rule":"upload"}`, true, nil)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	send(false, 403, shareChange{Name: "已受限", Role: "read", PreviousName: "归档", PreviousRole: "read"})
	if m.cfg.Folders[0].Name != "归档" {
		t.Fatal("restricted peer edited share")
	}
}
