package main

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestViewCache(t *testing.T) {
	dir, s := seed(t)
	const name = "camera.jpg"
	route := "/api/file?share=" + url.QueryEscape(s.shares[0].ID) + "&path=" + name
	path := filepath.Join(dir, name)
	stamp := time.Unix(1800000000, 0)
	write := func(value byte) {
		img := image.NewGray(image.Rect(0, 0, 2180, 1180))
		for i := range img.Pix {
			img.Pix[i] = value
		}
		var buf bytes.Buffer
		must(t, jpeg.Encode(&buf, img, nil))
		// Exercise the size threshold with a deterministic, compressible file.
		data := make([]byte, (2<<20)+256)
		copy(data, buf.Bytes())
		must(t, os.WriteFile(path, data, 0600))
		must(t, os.Chtimes(path, stamp, stamp))
	}
	width := func(suffix string) int {
		t.Helper()
		w := invoke(s, "GET", route+suffix, "", nil)
		cfg, err := jpeg.DecodeConfig(w.Body)
		must(t, err)
		return cfg.Width
	}
	write(30)
	if width("&fit=1") != 2180 {
		t.Fatal("cold fit request did not stream original")
	}
	checkPicture(t, s, name, false)
	if width("&fit=1") != viewEdge || width("&fit=1&download=1") != 2180 {
		t.Fatal("display copy used for download or not reused")
	}
	first := checkPicture(t, s, name, true)
	// Same path, length and mtime with a new file ID.
	must(t, os.Rename(path, path+".prior"))
	write(200)
	if width("&fit=1") != 2180 {
		t.Fatal("fit copy survived file replacement")
	}
	thumbnailSlot <- struct{}{}
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	w := invoke(s, "GET", route+"&preview=1", "", nil, func(r *http.Request) { *r = *r.WithContext(ctx) })
	<-thumbnailSlot
	if w.Code != 200 || bytes.Equal(first, w.Body.Bytes()) || ctx.Err() != nil {
		t.Fatal("preview stale or queued behind other thumbnails", w.Code)
	}
	if width("&thumb=1") != thumbEdge {
		t.Fatal("preview did not provide a thumbnail")
	}
	stamp = stamp.Add(time.Minute)
	write(88)
	if width("&fit=1") != 2180 || bytes.Equal(checkPicture(t, s, name, true), w.Body.Bytes()) {
		t.Fatal("stale copy after editing in place")
	}
	if w := invoke(s, "GET", route+"&preview=1", "", nil, func(r *http.Request) { r.RemoteAddr = "100.77.3.6:1212" }); w.Code != 403 {
		t.Fatal("cached image bypassed authorization")
	}
	must(t, os.Remove(path))
	if w := invoke(s, "GET", route+"&preview=1", "", nil); w.Code != 404 {
		t.Fatal("deleted file remained available", w.Code)
	}
}
func TestAliasSettings(t *testing.T) {
	m, _, id := testDesktop(t)
	m.run = previewCLI
	must(t, m.changeLink(t.Context(), linkRequest{ID: "nNas", Port: defaultPort}, false))
	before := m.cfg.Links[0]
	must(t, m.renameDevice("host", "  摄影工作站  "))
	must(t, m.renameDevice("nNas", "照片归档"))
	must(t, m.changeLink(t.Context(), linkRequest{ID: "nNas", Port: 9090}, false))
	cfg, err := readSettings(m.file)
	must(t, err)
	if cfg.Alias != "摄影工作站" || len(cfg.Links) != 1 || cfg.Links[0].Alias != "照片归档" || cfg.Folders[0].ID != id {
		t.Fatal("name or folder lost on restart")
	}
	after := cfg.Links[0]
	after.Alias = ""
	after.Port = defaultPort
	if after != before {
		t.Fatal("display alias changed Tailscale identity or address")
	}
	w := localRequest(m, "GET", "manage/devices?refresh=1", "", true, nil)
	var list struct {
		Saved []linkedDevice `json:"saved"`
	}
	must(t, json.Unmarshal(w.Body.Bytes(), &list))
	if w.Code != 200 || len(list.Saved) != 1 || list.Saved[0].Online || list.Saved[0].Alias != "照片归档" || list.Saved[0].Name != "Home NAS" {
		t.Fatal("offline label missing", w.Body.String())
	}
	if m.renameDevice("missing", "new") == nil {
		t.Fatal("unknown peer accepted")
	}
	for _, bad := range []string{"a\nb", strings.Repeat("木", 41), "a\u202eb", "a\u2066b"} {
		if m.renameDevice("host", bad) == nil {
			t.Fatal("invalid label saved")
		}
	}
	if w := localRequest(m, "POST", "manage/alias", `{"id":"host","name":"wrong"}`, false, nil); w.Code != 401 {
		t.Fatal("alias changed without control", w.Code)
	}
	must(t, m.renameDevice("host", ""))
	must(t, m.renameDevice("nNas", ""))
	cfg, err = readSettings(m.file)
	must(t, err)
	if cfg.Links[0].Alias != "" || cfg.Alias != "" || cfg.Links[0].Port != 9090 {
		t.Fatal("reset failed")
	}
}
