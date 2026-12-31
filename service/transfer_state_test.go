package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func transferBody(t *testing.T, items ...transferQuery) string {
	t.Helper()
	b, err := json.Marshal(map[string]any{"items": items})
	must(t, err)
	return string(b)
}
func TestDesktopTransferStates(t *testing.T) {
	m, folder, id := testDesktop(t)
	must(t, m.permission(id, true, true))
	downloads := t.TempDir()
	m.browse = func() (string, error) { return downloads, nil }
	must(t, m.setupDownloads("pick", false))
	local := "library/local/"
	fn := "项目 #1.txt"
	res := localRequest(m, "POST", local+"upload?share="+id+"&name=项目%20%231.txt", "desktop", true, nil)
	var entry struct {
		Identity string
		Changed  int64
	}
	must(t, json.Unmarshal(res.Body.Bytes(), &entry))
	if entry.Identity == "" || entry.Changed == 0 {
		t.Fatal(res.Body)
	}
	saved := localRequest(m, "POST", local+"save?share="+id+"&path=notes.txt", "{}", true, nil)
	var ref struct{ Token string }
	must(t, json.Unmarshal(saved.Body.Bytes(), &ref))
	if ref.Token == "" {
		t.Fatal(saved.Body)
	}
	items := transferBody(t, transferQuery{Share: id, Path: fn, Identity: entry.Identity, Changed: entry.Changed}, transferQuery{Token: ref.Token},
		transferQuery{Share: id, Path: "notes.txt"}, transferQuery{Share: id, Path: "../secret"},
		transferQuery{Share: id, Path: "PF-TRASH/notes.txt"}, transferQuery{Share: "gone", Path: "foo"})
	verify := func(upload, download, source string) {
		t.Helper()
		response := localRequest(m, "POST", local+"transfer-states", items, true, nil)
		var states []string
		must(t, json.Unmarshal(response.Body.Bytes(), &states))
		if !slices.Equal(states, []string{upload, download, source, unavailable, unavailable, unavailable}) {
			t.Fatal(states)
		}
	}
	verify(present, present, present)
	path := filepath.Join(folder, fn)
	copyPath := filepath.Join(downloads, "notes.txt")
	must(t, os.Rename(path, path+".moved"))
	must(t, os.Rename(copyPath, copyPath+".moved"))
	verify(moved, moved, present)
	must(t, os.WriteFile(path, []byte("new"), 0600))
	must(t, os.WriteFile(copyPath, []byte("new"), 0600))
	verify(replaced, replaced, present)
	must(t, os.Remove(path))
	must(t, os.Remove(copyPath))
	must(t, os.Rename(path+".moved", path))
	must(t, os.Rename(copyPath+".moved", copyPath))
	verify(present, present, present)
	must(t, os.Remove(filepath.Join(folder, "notes.txt")))
	verify(present, present, deleted)
	must(t, os.Remove(copyPath))
	res = localRequest(m, "POST", fmt.Sprintf("%strash?share=%s&path=项目%%20%%231.txt&changed=%d", local, id, entry.Changed), "{}", true, nil)
	if res.Code != 200 {
		t.Fatal(res.Body)
	}
	verify(deleted, deleted, deleted)
	must(t, m.remove(id))
	verify(unavailable, deleted, unavailable)
	if w := localRequest(m, "POST", local+"transfer-states", items, false, nil); w.Code != 401 {
		t.Fatal("unverified metadata request")
	}
}
func TestAuthenticatedRemoteTransferStates(t *testing.T) {
	_, s := seed(t)
	id := s.shares[0].ID
	const uri = "/api/transfer-states"
	body := transferBody(t, transferQuery{Share: id, Path: "page.html"}, transferQuery{Share: id, Path: "gone.txt"}, transferQuery{Token: "localonly"}, transferQuery{Share: id, Path: "照片 & 文档", Folder: true})
	if r := invoke(s, "POST", uri, body, nil, func(r *http.Request) { r.RemoteAddr = "100.70.60.50:4000" }); r.Code != 403 {
		t.Fatal(r.Code)
	}
	w := invoke(s, "POST", uri, body, nil)
	if w.Code != 200 || w.Body.String() != `["present","deleted","unavailable","present"]`+"\n" {
		t.Fatal(w.Body)
	}
	if r := invoke(s, "POST", uri, transferBody(t, make([]transferQuery, 101)...), nil); r.Code != 400 {
		t.Fatal("missing limit")
	}
}
