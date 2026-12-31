package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func localRequest(m *manager, method, route, body string, admin bool, c *http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://127.0.0.1:8781/api/"+route, strings.NewReader(body))
	r.RemoteAddr = "127.0.0.1:8905"
	r.Header.Set("X-PrivateFiles", "1")
	if method == "POST" {
		r.Header.Set("Content-Type", "application/json")
	}
	if admin {
		r.Header.Set("X-PrivateFiles-Control", m.control)
	}
	if c != nil {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	guard("127.0.0.1:8781", true, m).ServeHTTP(w, r)
	return w
}
func testDesktop(t *testing.T) (*manager, string, string) {
	t.Helper()
	m := restored(t, filepath.Join(t.TempDir(), "settings.json"))
	dir := t.TempDir()
	must(t, os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("draft"), 0600))
	must(t, m.addFolder(dir, false))
	return m, dir, m.cfg.Folders[0].ID
}
func TestLocalBeforeSharingAndReadCookie(t *testing.T) {
	m, _, id := testDesktop(t)
	m.run = func(context.Context, ...string) ([]byte, error) { return nil, errNoCLI }
	route := "library/local/"
	param := "?share=" + id
	for _, op := range []string{"list", "file", "recent", "archive", "device"} {
		if w := localRequest(m, "GET", route+op+param, "", false, nil); w.Code != 401 {
			t.Fatal(op, w.Code)
		}
	}
	settings := localRequest(m, "GET", "manage/state", "", true, nil)
	if !strings.Contains(settings.Body.String(), id) || !strings.Contains(settings.Body.String(), "offline") || len(settings.Result().Cookies()) != 1 {
		t.Fatal(settings.Body.String())
	}
	c := settings.Result().Cookies()[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
		t.Fatal("unsafe local cookie")
	}
	if w := localRequest(m, "GET", route+"list"+param, "", true, nil); w.Code != 200 || !strings.Contains(w.Body.String(), "notes.txt") {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := localRequest(m, "GET", route+"file"+param+"&path=notes.txt", "", false, c); w.Code != 200 || w.Body.String() != "draft" {
		t.Fatal(w.Code)
	}
	for _, op := range []string{"manage/state", route + "list", route + "recent"} {
		if w := localRequest(m, "GET", op+param, "", false, c); w.Code != 401 {
			t.Fatal(op, w.Code)
		}
	}
	for _, op := range []string{"manage/stop", route + "folder", route + "trash", route + "save"} {
		if w := localRequest(m, "POST", op+param, "{}", false, c); w.Code != 401 {
			t.Fatal(op, w.Code)
		}
	}
	must(t, m.remove(id))
	if w := localRequest(m, "GET", route+"file"+param+"&path=notes.txt", "", false, c); w.Code != 404 {
		t.Fatal("revoked media available")
	}
}
func TestPermissionEditsRecoveryAndStaleWrites(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, m.start(t.Context(), defaultPort, false))
	s := m.sharing.remote
	param := "?share=" + url.QueryEscape(id) + "&path=notes.txt"
	get := func() *httptest.ResponseRecorder { return invoke(s, "GET", "/api/file"+param, "", nil) }
	tag := get().Header().Get("ETag")
	if tag == "" {
		t.Fatal("missing ETag")
	}
	edit := func(text string) *httptest.ResponseRecorder {
		return invoke(s, "POST", "/api/edit"+param, text, nil, func(r *http.Request) { r.Header.Set("If-Match", tag) })
	}
	if w := edit("new"); w.Code != 403 {
		t.Fatal("read only", w.Code)
	}
	must(t, m.permission(id, true, false))
	if w := edit("new"); w.Code != 403 {
		t.Fatal("upload only", w.Code)
	}
	if w := control(t, m, "permission", map[string]any{"id": id, "edit": true, "upload": true}); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	written := edit("changed ✓")
	var saved struct {
		Size    int
		Changed int64
	}
	onDisk, statErr := os.Stat(filepath.Join(dir, "notes.txt"))
	if written.Code != 200 || json.Unmarshal(written.Body.Bytes(), &saved) != nil || statErr != nil ||
		saved.Size != len("changed ✓") || saved.Changed != onDisk.ModTime().UnixMilli() {
		t.Fatal(written.Code, written.Body.String(), statErr)
	}
	if w := edit("second"); w.Code != 409 {
		t.Fatal("accepted stale edit", w.Code)
	}
	if get().Body.String() != "changed ✓" {
		t.Fatal("wrong contents")
	}
	tag = get().Header().Get("ETag")
	if w := edit("bad\x00bytes"); w.Code != 400 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "POST", "/api/trash"+param+"&changed=1", "{}", nil); w.Code != 409 {
		t.Fatal("stale delete", w.Code)
	}
	info, e := os.Stat(filepath.Join(dir, "notes.txt"))
	must(t, e)
	changed, _ := json.Marshal(info.ModTime().UnixMilli())
	if w := invoke(s, "POST", "/api/trash"+param+"&changed="+string(changed), "{}", nil); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if get().Code != 404 {
		t.Fatal("removed file still visible")
	}
	dirs, e := os.ReadDir(filepath.Join(dir, recoveryFolder))
	must(t, e)
	var recovered []string
	for _, d := range dirs {
		b, e := os.ReadFile(filepath.Join(dir, recoveryFolder, d.Name(), "notes.txt"))
		must(t, e)
		recovered = append(recovered, string(b))
	}
	if !slices.Contains(recovered, "draft") || !slices.Contains(recovered, "changed ✓") {
		t.Fatal("missing backups", recovered)
	}
	for _, op := range []string{"recent", "list", "archive"} {
		w := invoke(s, "GET", "/api/"+op+"?share="+id, "", nil)
		if w.Code != 200 || bytes.Contains(w.Body.Bytes(), []byte(recoveryFolder)) || bytes.Contains(w.Body.Bytes(), []byte("notes.txt")) {
			t.Fatal("recovery leak", op, w.Code)
		}
	}
	for _, name := range []string{"pf-trash", "PF-TRASH", "Pf-Trash"} {
		if w := invoke(s, "GET", "/api/list?share="+id+"&path="+name, "", nil); w.Code == 200 {
			t.Fatal("recovery directory accessible")
		}
	}
	if w := invoke(s, "POST", "/api/trash?share="+id+"&folder=1", "{}", nil); w.Code != 403 {
		t.Fatal("deleted share root")
	}
	must(t, m.permission(id, false, false))
	if w := edit("wrong"); w.Code != 403 {
		t.Fatal("downgrade ignored", w.Code)
	}
}
func TestLocalDownloadPreferences(t *testing.T) {
	m, dir, id := testDesktop(t)
	out := t.TempDir()
	m.browse = func() (string, error) { return dir, nil }
	if m.setupDownloads("pick", true) == nil {
		t.Fatal("allowed download into share")
	}
	m.browse = func() (string, error) { return out, nil }
	must(t, m.setupDownloads("pick", true))
	m = restored(t, m.file)
	route := "library/local/save?share=" + id
	for _, name := range []string{"notes.txt", "notes (2).txt"} {
		if w := localRequest(m, "POST", route+"&path=notes.txt", "{}", true, nil); w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		b, e := os.ReadFile(filepath.Join(out, "Studio", name))
		must(t, e)
		if string(b) != "draft" {
			t.Fatal("wrong saved content")
		}
	}
	must(t, m.setupDownloads("group", false))
	if w := localRequest(m, "POST", route+"&folder=1", "{}", true, nil); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	archive, e := zip.OpenReader(filepath.Join(out, m.cfg.Folders[0].Name+".zip"))
	must(t, e)
	if len(archive.File) != 2 {
		t.Fatal(len(archive.File))
	}
	must(t, archive.Close())
	if w := localRequest(m, "POST", route+"&path=../foo", "{}", true, nil); w.Code < 400 {
		t.Fatal(w.Code)
	}
	must(t, m.setupDownloads("clear", false))
	if w := localRequest(m, "POST", route+"&path=notes.txt", "{}", true, nil); w.Code != 409 {
		t.Fatal(w.Code)
	}
}

type testTransport func(r *http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestRosterAndPrivatePeerTransport(t *testing.T) {
	m, _, _ := testDesktop(t)
	m.run = previewCLI
	b, err := previewCLI(t.Context(), "status", "--json")
	must(t, err)
	for _, other := range []string{`"UserID":42`, `"UserID":123456789000001,"Tags":["tag:server"]`} {
		test := strings.Replace(string(b), `"HostName":"MacBook Pro","UserID":123456789000001`, `"HostName":"MacBook Pro",`+other, 1)
		_, nodes, err := networkDevices([]byte(test))
		must(t, err)
		if len(nodes) != 4 || slices.ContainsFunc(nodes, func(p linkedDevice) bool { return p.ID == "nMac" || p.ID == "nPhone" }) {
			t.Fatal("nonpersonal devices leaked", nodes)
		}
	}
	if err = m.changeLink(t.Context(), linkRequest{"http://another.invalid", 8787}, false); err == nil {
		t.Fatal("arbitrary target accepted")
	}
	if err = m.changeLink(t.Context(), linkRequest{"nMac", 80}, false); err == nil {
		t.Fatal("unrestricted port")
	}
	must(t, m.changeLink(t.Context(), linkRequest{"nMac", 8787}, false))
	d, client, err := m.linkedTarget(t.Context(), "nMac")
	must(t, err)
	if d.Address != "100.92.16.20" || d.Machine != "mac" {
		t.Fatal(d)
	}
	client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "100.92.16.20:8787" || r.Header.Get("Cookie") != "" || r.Header.Get("X-PrivateFiles-Control") != "" {
			t.Fatal("forwarding", r.URL, r.Header)
		}
		h := http.Header{"Set-Cookie": {"malicious=1"}, "Content-Type": {"text/html"}, "Location": {"https://example.com/"}}
		return &http.Response{Request: r, StatusCode: 200, Header: h, Body: io.NopCloser(strings.NewReader("<html>"))}, nil
	})
	w := localRequest(m, "GET", "library/nMac/file?share=test&path=a", "", true, &http.Cookie{Name: "pf", Value: "local"})
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/octet-stream" || w.Header().Get("Location") != "" || w.Header().Get("Set-Cookie") != "" {
		t.Fatal(w.Code, w.Header())
	}
	if w = localRequest(m, "GET", "library/nMac/manage/state", "", true, nil); w.Code != 404 {
		t.Fatal("remote admin proxy")
	}
	must(t, m.changeLink(t.Context(), linkRequest{ID: "nMac"}, true))
	if _, _, err = m.linkedTarget(t.Context(), "nMac"); err == nil {
		t.Fatal("unlinked peer reachable")
	}
}

func TestOnlyRevealCompletedLocalDownloads(t *testing.T) {
	m, _, id := testDesktop(t)
	path := t.TempDir()
	m.browse = func() (string, error) { return path, nil }
	must(t, m.setupDownloads("pick", true))
	var showed string
	m.reveal = func(name string) error { showed = name; return nil }
	save := func() string {
		w := localRequest(m, "POST", "library/local/save?share="+id+"&path=notes.txt", "{}", true, nil)
		var ref struct{ Token string }
		must(t, json.Unmarshal(w.Body.Bytes(), &ref))
		if w.Code != 200 || ref.Token == "" || strings.Contains(w.Body.String(), path) {
			t.Fatal(w.Body)
		}
		return `{"token":"` + ref.Token + `"}`
	}
	first, second := save(), save()
	must(t, m.setupDownloads("group", false))
	for _, body := range []string{`{"path":"a.exe"}`, `{"token":"../item"}`} {
		if w := localRequest(m, "POST", "manage/reveal", body, true, nil); w.Code < 400 {
			t.Fatal("arbitrary reveal")
		}
	}
	if w := localRequest(m, "POST", "manage/reveal", first, false, nil); w.Code != 401 {
		t.Fatal("no control")
	}
	if w := localRequest(m, "POST", "manage/reveal", second, true, nil); w.Code != 200 || showed != filepath.Join(path, "Studio", "notes (2).txt") {
		t.Fatal(w.Code, showed, w.Body)
	}
	original := filepath.Join(path, "Studio", "notes.txt")
	must(t, os.Rename(original, original+".old"))
	must(t, os.WriteFile(original, []byte("replacement"), 0600))
	showed = ""
	if w := localRequest(m, "POST", "manage/reveal", first, true, nil); w.Code != 409 || showed != "" {
		t.Fatal("revealed a replacement")
	}
	must(t, m.setupDownloads("clear", true))
	if w := localRequest(m, "POST", "manage/reveal", second, true, nil); w.Code != 409 || showed != "" {
		t.Fatal("location removed")
	}
}

func TestSavedPreviewUsesOnlyVerifiedCopy(t *testing.T) {
	m, dir, id := testDesktop(t)
	folder := t.TempDir()
	data, e := os.ReadFile("../web/public/samples/lake.jpg")
	must(t, e)
	source := filepath.Join(dir, "sea.jpg")
	must(t, os.WriteFile(source, data, 0600))
	m.browse = func() (string, error) { return folder, nil }
	must(t, m.setupDownloads("pick", false))
	w := localRequest(m, "POST", "library/local/save?share="+id+"&path=sea.jpg", "{}", true, nil)
	var ref struct{ Token string }
	must(t, json.Unmarshal(w.Body.Bytes(), &ref))
	if w.Code != 200 || ref.Token == "" {
		t.Fatal(w.Body)
	}
	w = localRequest(m, "GET", "library/local/file?share="+id+"&path=sea.jpg&recorded=1&thumb=1", "", true, nil)
	if w.Code != 204 {
		t.Fatal("stale preview", w.Code)
	}
	must(t, os.Remove(source))
	req := "library/local/saved-thumbnail?token=" + ref.Token + "&thumb=1"
	if w = localRequest(m, "GET", req, "", false, nil); w.Code != 401 {
		t.Fatal("unauthenticated preview")
	}
	cookie := localRequest(m, "GET", "manage/state", "", true, nil).Result().Cookies()[0]
	if w = localRequest(m, "GET", req+"&preview=1", "", false, cookie); w.Code == 200 {
		t.Fatal("large local read")
	}
	if w = localRequest(m, "GET", req, "", false, cookie); w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" || w.Body.Len() >= len(data) {
		t.Fatal("preview", w.Code, w.Body.Len())
	}
	saved := filepath.Join(folder, "sea.jpg")
	must(t, os.Rename(saved, saved+".old"))
	must(t, os.WriteFile(saved, data, 0600))
	if w = localRequest(m, "GET", req, "", false, cookie); w.Code != 204 {
		t.Fatal("replaced saved file")
	}
}
