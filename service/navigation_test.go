package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestResourceHistoryLease(t *testing.T) {
	var s resourceSampler
	first := s.report("1")
	defer func() {
		s.mu.Lock()
		if s.timer != nil {
			s.timer.Stop()
		}
		s.mu.Unlock()
	}()
	if len(first.History) != 1 || first.At != first.History[0].At {
		t.Fatal(first)
	}
	// An active reader requests deltas only. Returning readers hydrate past samples.
	if v := s.report("0"); len(v.History) != 0 || v.At != first.At {
		t.Fatal(v)
	}
	s.mu.Lock()
	s.last.at = s.last.at.Add(-2 * time.Second)
	s.mu.Unlock()
	second := s.report("1")
	if len(second.History) != 2 || second.History[0].At != first.At || len(first.History) != 1 {
		t.Fatal(second)
	}
	s.mu.Lock()
	s.until = time.Time{}
	s.timer.Stop()
	s.mu.Unlock()
	s.tick()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.timer != nil {
		t.Fatal("sampler survived lease")
	}
}

func TestTrashDirectoryPreview(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, m.permission(id, true, true))
	must(t, m.start(t.Context(), defaultPort, false))
	s := m.sharing.remote
	path := filepath.Join(dir, "parent", "gone")
	must(t, os.MkdirAll(filepath.Join(path, "nested"), 0700))
	must(t, os.WriteFile(filepath.Join(path, "nested", "inside.txt"), []byte("preserved"), 0600))
	stat, err := os.Stat(path)
	must(t, err)
	invokeAPI := func(method, op string, code int) []byte {
		t.Helper()
		w := invoke(s, method, "/api/"+op, "{}", nil)
		if w.Code != code {
			t.Fatalf("%s: %d %s", op, w.Code, w.Body)
		}
		return w.Body.Bytes()
	}
	q := "?share=" + id
	var saved struct{ Key, Revision string }
	must(t, json.Unmarshal(invokeAPI("POST", "trash"+q+fmt.Sprintf("&folder=1&path=parent/gone&changed=%d", stat.ModTime().UnixMilli()), http.StatusOK), &saved))
	preview := q + "&parent=parent&backup=" + saved.Key + "&backupRev=" + saved.Revision + "&backupName=gone&path="
	var p struct{ Items []row }
	must(t, json.Unmarshal(invokeAPI("GET", "list"+preview+"gone", 200), &p))
	if len(p.Items) != 1 || !p.Items[0].Folder || p.Items[0].Name != "nested" {
		t.Fatal(p)
	}
	if got := string(invokeAPI("GET", "file"+preview+"gone/nested/inside.txt", 200)); got != "preserved" {
		t.Fatal(got)
	}
	invokeAPI("GET", "file"+preview+"notes.txt", 409)
	invokeAPI("POST", "edit"+preview+"gone/nested/inside.txt", 403)
	invokeAPI("POST", "restore"+q+"&path=parent&key="+saved.Key+"&name=gone&revision="+saved.Revision, 200)
	checkFile(t, filepath.Join(path, "nested", "inside.txt"), "preserved")
	invokeAPI("GET", "list"+preview+"gone", 404)
}

func TestListingWatchStamp(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, m.start(t.Context(), defaultPort, false))
	server := m.sharing.remote
	read := func(op string) string {
		t.Helper()
		w := invoke(server, "GET", "/api/"+op+"?share="+id+"&watch=1&sort=date", "", nil)
		var v struct{ Watch, Stamp string }
		must(t, json.Unmarshal(w.Body.Bytes(), &v))
		if op == "watch" {
			return v.Stamp
		}
		return v.Watch
	}
	for _, name := range []string{"b", "A", "zzz"} {
		must(t, os.WriteFile(filepath.Join(dir, name), []byte(name), 0600))
	}
	before := read("list")
	if before == "" || before != read("watch") {
		t.Fatal("initial stamp differs")
	}
	must(t, os.WriteFile(filepath.Join(dir, "A"), []byte("changed"), 0600))
	if after := read("watch"); after == before || after != read("list") {
		t.Fatal("in-place edit missed")
	}
}
