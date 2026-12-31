package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestV060Recovery(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, m.permission(id, true, true))
	must(t, m.start(t.Context(), defaultPort, false))
	s := m.sharing.remote
	q := "?share=" + id
	data := filepath.Join(dir, "notes.txt")
	run := func(method, path, body string, code int, tag string) string {
		t.Helper()
		w := invoke(s, method, "/api/"+path, body, nil, func(r *http.Request) {
			if tag != "" {
				r.Header.Set("If-Match", tag)
			}
		})
		if w.Code != code {
			t.Fatalf("%s %d %s", path, w.Code, w.Body)
		}
		return w.Body.String()
	}
	tag := invoke(s, "GET", "/api/file"+q+"&path=notes.txt", "", nil).Header().Get("ETag")
	run("POST", "edit"+q+"&path=notes.txt", "new", 200, tag)
	var list struct{ Items []backupEntry }
	must(t, json.Unmarshal([]byte(run("GET", "recovery"+q+"&name=notes.txt", "", 200, "")), &list))
	if len(list.Items) != 1 || !list.Items[0].Previous {
		t.Fatal(list)
	}
	entry := list.Items[0]
	values := q + "&key=" + entry.Key + "&revision=" + entry.Revision + "&name=notes.txt"
	var diff struct{ Current, Before, Tag string }
	must(t, json.Unmarshal([]byte(run("GET", "version"+values, "", 200, "")), &diff))
	if diff.Before != "draft" || diff.Current != "new" || diff.Tag == "" {
		t.Fatal(diff)
	}
	run("POST", "restore"+values+"&rollback=1", "{}", 409, tag)
	checkFile(t, data, "new")
	run("POST", "restore"+values+"&rollback=1", "{}", 200, diff.Tag)
	checkFile(t, data, "draft")
	must(t, json.Unmarshal([]byte(run("GET", "recovery"+q, "", 200, "")), &list))
	if len(list.Items) != 2 {
		t.Fatal("rollback lost the current version", list)
	}
	var page struct{ Items []row }
	must(t, json.Unmarshal([]byte(run("GET", "list"+q, "", 200, "")), &page))
	item := page.Items[0]
	var saved struct{ Revision, Key string }
	request := fmt.Sprintf(`{"path":"notes.txt","name":"new.txt","changed":%d}`, item.Changed)
	run("POST", "rename"+q+"&revision=stale", request, 409, "")
	must(t, json.Unmarshal([]byte(run("POST", "rename"+q+"&revision="+item.Revision, request, 200, "")), &saved))
	must(t, json.Unmarshal([]byte(run("POST", "trash"+q+fmt.Sprintf("&revision=%s&changed=%d&path=new.txt", saved.Revision, item.Changed), "{}", 200, "")), &saved))
	target := filepath.Join(dir, "new.txt")
	must(t, os.WriteFile(target, []byte("other device"), 0600))
	values = q + "&key=" + saved.Key + "&revision=" + saved.Revision + "&name=new.txt"
	preview := q + "&backup=" + saved.Key + "&backupRev=" + saved.Revision + "&backupName=new.txt&path=new.txt"
	if got := run("GET", "file"+preview, "", 200, ""); got != "draft" {
		t.Fatal("wrong data", got)
	}
	w := invoke(s, "GET", "/api/file"+preview, "", nil, func(r *http.Request) { r.Header.Set("Range", "bytes=1-2") })
	if w.Code != 206 || w.Body.String() != "ra" {
		t.Fatal(w.Code, w.Body)
	}
	run("POST", "trash"+preview, "{}", 403, "")
	run("GET", "file"+q+"&backup="+saved.Key+"&backupRev=old&backupName=new.txt&path=new.txt", "", 409, "")
	run("POST", "restore"+values, "{}", 409, "")
	run("POST", "restore"+values+"&as=copy.txt", "{}", 200, "")
	run("GET", "file"+preview, "", 404, "")
	checkFile(t, target, "other device")
	checkFile(t, filepath.Join(dir, "copy.txt"), "draft")
	run("POST", "restore"+values, "{}", 404, "")
	if len(m.events(nil, false)) < 5 {
		t.Fatal("missing operation log")
	}
}
func TestV060Restart(t *testing.T) {
	for _, swap := range []bool{false, true} {
		t.Run(fmt.Sprint(swap), func(t *testing.T) {
			m, dir, id := testDesktop(t)
			must(t, m.permission(id, true, true))
			route := "library/local/upload-part?share=" + id + "&total=4&name=restart.bin&id=" + strings.Repeat("f", 32)
			post := func(step, body string) *httptest.ResponseRecorder {
				return localRequest(m, "POST", route+"&step="+step, body, true, nil)
			}
			hash := digestString("data")
			if w := post("part&offset=0&digest="+hash, "data"); w.Code != 200 {
				t.Fatal(w.Code, w.Body)
			}
			m.shutdown()
			files, _ := os.ReadDir(dir)
			var path string
			for _, f := range files {
				if stagingName(f.Name()) {
					path = filepath.Join(dir, f.Name())
				}
			}
			if path == "" {
				t.Fatal("checkpoint missing")
			}
			m = restored(t, m.file)
			if swap {
				must(t, os.WriteFile(path, []byte("diff"), 0600))
				if w := post("check", ""); w.Code != 409 {
					t.Fatal(w.Code, w.Body)
				}
				checkFile(t, path, "diff")
				return
			}
			if w := post("check", ""); w.Code != 200 || !strings.Contains(w.Body.String(), hash) {
				t.Fatal(w.Code, w.Body)
			}
			if w := post("commit&digest="+digestString(hash), ""); w.Code != 201 {
				t.Fatal(w.Code, w.Body)
			}
			checkFile(t, filepath.Join(dir, "restart.bin"), "data")
			manifests, _ := os.ReadDir(checkpointDir(m.file))
			if len(manifests) != 0 {
				t.Fatal("stale checkpoint")
			}
		})
	}
}
func TestV060DeviceRules(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, m.permission(id, true, true))
	must(t, m.start(t.Context(), defaultPort, false))
	server := m.sharing.remote
	set := func(v string) {
		w := localRequest(m, "POST", "manage/security", `{"action":"access","id":"nPhone","rule":"`+v+`"}`, true, nil)
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
	}
	check := func(method, op string, status int) {
		w := invoke(server, method, "/api/"+op, "{}", nil)
		if w.Code != status {
			t.Fatal(op, w.Code, w.Body)
		}
	}
	set("read")
	check("GET", "device", 200)
	check("GET", "list?share="+id, 200)
	check("GET", "share-folder", 403)
	check("GET", "recovery?share="+id, 403)
	check("GET", "file?share="+id+"&backup=1&path=notes.txt", 403)
	check("POST", "transfer?share="+id, 403)
	check("POST", "upload?share="+id+"&name=test.txt", 403)
	set("upload")
	check("POST", "upload?share="+id+"&name=test.txt", 201)
	check("POST", "trash?share="+id+"&path=test.txt", 403)
	checkFile(t, filepath.Join(dir, "test.txt"), "{}")
	set("off")
	check("GET", "device", 403)
	cfg, err := readSettings(m.file)
	must(t, err)
	if cfg.Access["nPhone"] != "off" {
		t.Fatal("rule not saved")
	}
	set("")
	check("GET", "device", 200)
	if localRequest(m, "GET", "manage/security", "", false, nil).Code != 401 {
		t.Fatal("non-admin read activity")
	}
}
func TestV060Folder(t *testing.T) {
	m, _, _ := testDesktop(t)
	m.run = previewCLI
	dest, peer, transport := demoReceiver(t)
	_, _, err := m.roster(t.Context(), true)
	must(t, err)
	m.devices.clients = map[string]*http.Client{"nMac@100.92.16.20:8787": {Transport: transport}}
	route := "library/local/destination?target=nMac&share=" + peer.shares[0].ID + "&path=" + url.QueryEscape("归档")
	for _, code := range []int{201, 409} {
		w := localRequest(m, "POST", route, `{"name":"项目"}`, true, nil)
		if w.Code != code {
			t.Fatal(code, w.Code, w.Body)
		}
	}
	if st, e := os.Stat(filepath.Join(dest, "归档", "项目")); e != nil || !st.IsDir() {
		t.Fatal(e)
	}
	if w := localRequest(m, "POST", route, `{"name":"../x"}`, true, nil); w.Code != 400 {
		t.Fatal(w.Code, w.Body)
	}
}
func TestV060Cache(t *testing.T) {
	d := t.TempDir()
	key := thumbKey{"share", "name", "id", "version"}
	file := thumbPath(d, key)
	saveThumb(file, []byte{255, 216, 0})
	if len(readThumb(file)) != 3 {
		t.Fatal("disk miss")
	}
	key.version = "other"
	if readThumb(thumbPath(d, key)) != nil {
		t.Fatal("stale cache hit")
	}
	old := time.Now().Add(-8 * 24 * time.Hour)
	must(t, os.Chtimes(file, old, old))
	if readThumb(file) != nil {
		t.Fatal("expired")
	}
	pruneThumbs(d, 0)
	if _, e := os.Stat(file); !os.IsNotExist(e) {
		t.Fatal(e)
	}
}
func TestV060Expired(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, m.permission(id, true, true))
	route := "library/local/upload-part?share=" + id + "&total=4&name=pending.bin&id=" + strings.Repeat("a", 32)
	w := localRequest(m, "POST", route+"&step=part&offset=0&digest="+digestString("data"), "data", true, nil)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	m.shutdown()
	storage := checkpointDir(m.file)
	files, e := os.ReadDir(storage)
	must(t, e)
	if len(files) != 1 {
		t.Fatal("missing metadata")
	}
	path := filepath.Join(storage, files[0].Name())
	data, e := os.ReadFile(path)
	must(t, e)
	var c checkpoint
	must(t, json.Unmarshal(data, &c))
	cleanupParts(m.file, m.cfg, "", "")
	checkFile(t, filepath.Join(dir, c.Name), "data")
	c.At = time.Now().Add(-25 * time.Hour)
	must(t, writePrivate(path, c))
	unrelated := filepath.Join(dir, stagePrefix+randomToken(16)+stageSuffix)
	must(t, os.WriteFile(unrelated, []byte("external"), 0600))
	cleanupParts(m.file, m.cfg, "", "")
	checkFile(t, unrelated, "external")
	if _, e = os.Stat(filepath.Join(dir, c.Name)); !os.IsNotExist(e) {
		t.Fatal("partial retained", e)
	}
	if _, e = os.Stat(path); !os.IsNotExist(e) {
		t.Fatal("metadata retained", e)
	}
}
func TestV060Pages(t *testing.T) {
	dir, s := seed(t)
	for i := 0; i < 420; i++ {
		must(t, os.WriteFile(filepath.Join(dir, fmt.Sprintf("batch-%03d", i)), []byte("old"), 0600))
	}
	path := "/api/list?share=" + s.shares[0].ID + "&q=batch&sort=name"
	var p struct {
		Items    []row
		Snapshot string
	}
	load := func(q string) {
		w := invoke(s, "GET", path+q, "", nil)
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
		must(t, json.Unmarshal(w.Body.Bytes(), &p))
	}
	load("")
	token := p.Snapshot
	if token == "" || len(p.Items) != 200 {
		t.Fatal("no snapshot")
	}
	load("&snapshot=" + token + "&offset=200")
	if p.Snapshot != token || len(p.Items) != 200 || p.Items[0].Name != "batch-200" {
		t.Fatal("paging")
	}
	must(t, os.WriteFile(filepath.Join(dir, "batch-200"), []byte("replaced"), 0600))
	load("&snapshot=" + token + "&offset=200")
	if p.Snapshot == token || p.Items[0].Size != 8 {
		t.Fatal("stale row")
	}
}
