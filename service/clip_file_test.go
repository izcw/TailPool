package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image/jpeg"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func binaryClip(r *http.Request) {
	r.Header.Set("Content-Type", "application/octet-stream")
}

func TestClipAttachmentLifecycle(t *testing.T) {
	_, s := seed(t)
	s.m.control = randomToken(32)
	s.m.mediaKey = randomToken(32)
	const route = "/api/clip-file?"
	const name = "湖光 & clouds.jpg"
	photo, err := os.ReadFile(filepath.Join("..", "web", "public", "samples", "lake.jpg"))
	must(t, err)
	photo = photoWithTags(photo, binary.BigEndian)
	post := func() string {
		t.Helper()
		w := invoke(s, "POST", route+"name="+url.QueryEscape(name), string(photo), nil, binaryClip)
		var result clipBoard
		if w.Code != 201 || w.Body.Len() > 1024 || strings.Contains(w.Body.String(), "SONY") {
			t.Fatal("invalid upload response", w.Code, w.Body.Len())
		}
		must(t, json.Unmarshal(w.Body.Bytes(), &result))
		if len(result.Items) != 1 || result.Items[0].ID == "" || result.Items[0].Name != name || result.Items[0].Size != int64(len(photo)) {
			t.Fatal("bad attachment metadata")
		}
		return result.Items[0].ID
	}
	id := post()
	query := "id=" + url.QueryEscape(id)
	get := route + query
	if w := invoke(s, "GET", get, "", nil); w.Code != 200 || !bytes.Equal(w.Body.Bytes(), photo) || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
		t.Fatal("changed or cached original", w.Code)
	}
	if w := invoke(s, "HEAD", get, "", nil); w.Code != 200 || w.Body.Len() != 0 || w.Header().Get("Content-Length") != strconv.Itoa(len(photo)) {
		t.Fatal("attachment HEAD", w.Code)
	}
	if w := invoke(s, "GET", get, "", nil, func(r *http.Request) { r.Header.Set("Range", "bytes=128-155") }); w.Code != 206 || !bytes.Equal(w.Body.Bytes(), photo[128:156]) {
		t.Fatal("range", w.Code)
	}
	if w := invoke(s, "GET", get+"&download=1", "", nil); w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatal("missing disposition")
	}
	if w := invoke(s, "GET", get, "", nil, func(r *http.Request) { r.RemoteAddr = "100.77.3.6:1212" }); w.Code != 403 {
		t.Fatal("other owner", w.Code)
	}
	for _, kind := range []string{"thumb", "thumb", "preview"} {
		w := invoke(s, "GET", get+"&"+kind+"=1", "", nil)
		cfg, err := jpeg.DecodeConfig(w.Body)
		must(t, err)
		limit := viewEdge
		if kind == "thumb" {
			limit = thumbEdge
		}
		if w.Code != 200 || max(cfg.Width, cfg.Height) > limit {
			t.Fatal("invalid", kind)
		}
	}
	if w := invoke(s, "GET", get+"&metadata=1", "", nil); w.Code != 200 || !strings.Contains(w.Body.String(), "ILCE-7M4") {
		t.Fatal("missing camera details", w.Code)
	}
	local := "library/local/clip-file?" + query
	if w := localRequest(s.m, "GET", local, "", false, nil); w.Code != 401 {
		t.Fatal("unverified preview", w.Code)
	}
	cookie := &http.Cookie{Name: "pf_local_" + s.m.mediaKey[:10], Value: s.m.mediaKey}
	if w := localRequest(s.m, "GET", local, "", false, cookie); w.Code != 200 || !bytes.Equal(w.Body.Bytes(), photo) {
		t.Fatal("media read", w.Code)
	}
	if w := localRequest(s.m, "GET", local+"&metadata=1", "", false, cookie); w.Code != 401 {
		t.Fatal("media cookie authorized metadata")
	}
	if w := localRequest(s.m, "GET", local+"&metadata=1", "", true, nil); w.Code != 200 {
		t.Fatal("control cannot inspect clip")
	}
	if w := invoke(s, "POST", "/api/clipboard", `{"action":"remove","id":"`+id+`"}`, nil); w.Code != 200 {
		t.Fatal(w.Body)
	}
	for _, suffix := range []string{"", "&thumb=1", "&preview=1", "&metadata=1", "&download=1"} {
		if w := invoke(s, "GET", get+suffix, "", nil); w.Code != 404 {
			t.Fatal("deleted clip available", suffix, w.Code)
		}
	}
	expired := post()
	s.board.Items[0].At = time.Now().Add(-clipLifetime).UnixMilli()
	if w := invoke(s, "GET", route+"id="+expired, "", nil); w.Code != 404 || len(s.board.Items) != 0 {
		t.Fatal("expired attachment still present")
	}
	post()
	s.m.shutdown()
	if len(s.board.Items) != 0 {
		t.Fatal("retained after shutdown")
	}
}

func TestClipAttachmentLimits(t *testing.T) {
	_, s := seed(t)
	const route = "/api/clip-file?name="
	for _, filename := range []string{"", "../bad.bin", `C:\path\test`, ".", "../", "bad\nname"} {
		if w := invoke(s, "POST", route+url.QueryEscape(filename), "bad", nil, binaryClip); w.Code != 400 {
			t.Errorf("invalid name %q, got %d", filename, w.Code)
		}
	}
	if w := invoke(s, "POST", route+"wrong.bin", "bad", nil); w.Code != 400 {
		t.Error("content type", w.Code)
	}
	for _, n := range []int64{-1, clipFileLimit + 1, 10} {
		w := invoke(s, "POST", route+"over.bin", "bad", nil, binaryClip, func(r *http.Request) { r.ContentLength = n })
		if (n == 10 && w.Code != 400) || (n != 10 && w.Code != 413) {
			t.Errorf("length %d code %d", n, w.Code)
		}
	}
	if len(s.board.Items) != 0 {
		t.Fatal("invalid attachment added")
	}
	const html = "<strong>Clipboard data</strong>"
	if w := invoke(s, "POST", route+"index.html", html, nil, binaryClip); w.Code != 201 {
		t.Fatal(w.Code)
	}
	w := invoke(s, "GET", "/api/clip-file?id="+s.board.Items[0].ID, "", nil)
	if w.Code != 200 || w.Body.String() != html || w.Header().Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Fatal("HTML must stay download-only")
	}
	// Reuse one backing slice to exercise the board budget without allocating three files.
	body := make([]byte, clipFileLimit)
	var board clipBoard
	for _, id := range []string{"a", "b", "c"} {
		board.prepend(clip{ID: id, data: body})
	}
	if len(board.Items) != 2 || board.Items[1].ID != "b" || board.snapshot().Items[0].data != nil {
		t.Fatal("board attachment budget")
	}
}
