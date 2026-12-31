package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"image/jpeg"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func wallpaperSample(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "web", "public", "samples", name+".jpg"))
	must(t, err)
	return data
}

func TestWallpaperChanges(t *testing.T) {
	ctx := t.Context()
	root := t.TempDir()
	path := filepath.Join(root, "壁纸缓存", "TranscodedWallpaper")
	must(t, os.MkdirAll(filepath.Dir(path), 0700))
	raw := photoWithTags(wallpaperSample(t, "lake"), binary.LittleEndian)
	must(t, os.WriteFile(path, raw, 0600))
	var reads atomic.Int32
	cache := wallpaperCache{source: func(context.Context) string { reads.Add(1); return path }}
	var first [8]wallpaperImage
	var wg sync.WaitGroup
	for i := range first {
		wg.Add(1)
		go func() { defer wg.Done(); first[i] = cache.current(ctx) }()
	}
	wg.Wait()
	img := first[0]
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(img.jpeg))
	must(t, err)
	if cfg.Width != wallpaperEdge || cfg.Height != 160 || img.etag == "" || len(img.jpeg) > wallpaperLimit || bytes.Contains(img.jpeg, []byte("Exif")) || reads.Load() != 1 {
		t.Fatal("expected a single bounded JPEG with metadata removed", cfg, img.etag, len(img.jpeg), reads.Load())
	}
	for _, v := range first {
		if v.etag != img.etag || !bytes.Equal(v.jpeg, img.jpeg) {
			t.Fatal("concurrent icon changed")
		}
	}
	// Revalidate on the next poll, without adding sleeps to the test.
	checked := func() wallpaperImage { cache.checked = time.Time{}; return cache.current(ctx) }
	if checked().etag != img.etag || reads.Load() != 2 {
		t.Fatal("unstable image tag")
	}
	// Windows can overwrite its extensionless cache in place at the same length.
	replacement := wallpaperSample(t, "sunset")
	replacement = append(replacement, make([]byte, len(raw)-len(replacement))...)
	must(t, os.WriteFile(path, replacement, 0600))
	stamp := time.Now().Add(10 * time.Second)
	must(t, os.Chtimes(path, stamp, stamp))
	second := checked()
	if second.etag == "" || second.etag == img.etag {
		t.Fatal("wallpaper change at the same path missed")
	}
	// Both a replacement on disk and a change of source path must invalidate it.
	temp := filepath.Join(root, "new.jpg")
	must(t, os.WriteFile(temp, raw, 0600))
	must(t, os.Chtimes(temp, stamp, stamp))
	must(t, os.Rename(temp, path))
	if checked().etag != img.etag {
		t.Fatal("same timestamp replacement was not detected")
	}
	path = filepath.Join(root, "另一张图.jpg")
	if checked().etag != "" {
		t.Fatal("missing wallpaper leaked the previous picture")
	}
	must(t, os.WriteFile(path, []byte("not a photo"), 0600))
	if checked().etag != "" {
		t.Fatal("bad picture")
	}
	must(t, os.WriteFile(path, wallpaperSample(t, "forest"), 0600))
	if next := checked(); next.etag == "" || next.etag == img.etag {
		t.Fatal("recovery after unavailable wallpaper failed")
	}
	path = ""
	if checked().etag != "" {
		t.Fatal("stale wallpaper after choosing a solid colour")
	}
}

func iconRequest(r *http.Request) { r.Header.Set("X-PrivateFiles", "1") }

func TestWallpaperScopeAndPreference(t *testing.T) {
	_, s := seed(t)
	m := s.m
	m.file = filepath.Join(t.TempDir(), "settings.json")
	m.control = randomToken(32)
	path := filepath.Join(t.TempDir(), "私人名字.jpg")
	must(t, os.WriteFile(path, wallpaperSample(t, "lake"), 0600))
	calls := 0
	m.wallpaper.source = func(ctx context.Context) string { calls++; return path }
	local := func() []byte { return localRequest(m, "GET", "manage/wallpaper", "", true, nil).Body.Bytes() }
	network := func() []byte { return invoke(s, "GET", "/api/wallpaper", "", nil, iconRequest).Body.Bytes() }
	if localRequest(m, "GET", "manage/wallpaper", "", false, nil).Code != 401 ||
		invoke(s, "GET", "/api/wallpaper", "", nil).Code != 403 ||
		invoke(s, "GET", "/api/wallpaper", "", nil, iconRequest, func(r *http.Request) { r.RemoteAddr = "100.88.99.22:9999" }).Code != 403 ||
		invoke(s, "GET", "/api/wallpaper", "", nil, iconRequest, func(r *http.Request) { r.Header.Set("Origin", "https://example.invalid") }).Code != 403 ||
		calls != 0 {
		t.Fatal("wallpaper probed without authorization")
	}
	a := local()
	w := invoke(s, "GET", "/api/wallpaper?path="+url.QueryEscape(filepath.Join(t.TempDir(), "unknown.png")), "", nil, iconRequest)
	etag := w.Header().Get("ETag")
	if len(a) == 0 || w.Code != 200 || !bytes.Equal(a, w.Body.Bytes()) || etag == "" ||
		w.Header().Get("Cache-Control") != "private, no-store" || w.Header().Get("Content-Type") != "image/jpeg" ||
		strings.Contains(w.Header().Get("Content-Disposition"), "私人名字") {
		t.Fatal(w.Code, w.Header())
	}
	w = invoke(s, "GET", "/api/wallpaper", "", nil, iconRequest, func(r *http.Request) { r.Header.Set("If-None-Match", etag) })
	if w.Code != 304 || w.Body.Len() != 0 {
		t.Fatal("retransmitted unchanged wallpaper")
	}
	if w := control(t, m, "wallpaper", map[string]string{"mode": "local"}); w.Code != 200 || strings.Contains(w.Body.String(), "私人名字") {
		t.Fatal(w.Code, w.Body.String())
	}
	if len(network()) != 0 || !bytes.Equal(a, local()) {
		t.Fatal("local-only option ignored")
	}
	if w := control(t, m, "wallpaper", map[string]string{"mode": "off"}); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	before := calls
	if len(network()) != 0 || len(local()) != 0 || calls != before || m.wallpaper.image.etag != "" {
		t.Fatal("disabled wallpaper was read or retained")
	}
	conf, err := readSettings(m.file)
	must(t, err)
	data, err := os.ReadFile(m.file)
	must(t, err)
	if conf.Wallpaper != "off" || bytes.Contains(data, []byte("私人名字")) {
		t.Fatal("bad persisted configuration")
	}
	if w := control(t, m, "wallpaper", map[string]string{"mode": "custom"}); w.Code != 400 {
		t.Fatal(w.Code)
	}
	if w := control(t, m, "wallpaper", map[string]string{}); w.Code != 400 {
		t.Fatal(w.Code)
	}
	if w := control(t, m, "wallpaper", map[string]string{"mode": ""}); w.Code != 200 || !bytes.Equal(network(), a) {
		t.Fatal("could not re-enable")
	}
	m.sharing = nil
	if w := invoke(s, "GET", "/api/wallpaper", "", nil, iconRequest); w.Code != 503 {
		t.Fatal("disabled share still active")
	}
}

func TestWallpaperPeer(t *testing.T) {
	m, _, _ := testDesktop(t)
	m.run = previewCLI
	must(t, m.changeLink(t.Context(), linkRequest{"nMac", 8888}, false))
	_, client, err := m.linkedTarget(t.Context(), "nMac")
	must(t, err)
	expected := "http://100.92.16.20:8888/api/wallpaper"
	valid := wallpaperSample(t, "sunset")
	small := makePicture(t.Context(), bytes.NewReader(valid), "mac.jpg", int64(len(valid)), wallpaperEdge, nil)
	var calls int
	install := func(data []byte, content string, status int) {
		client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.URL.String() != expected || r.Method != "GET" || r.Body != nil || r.Header.Get("X-PrivateFiles") != "1" || r.Header.Get("Cookie") != "" || r.Header.Get("X-PrivateFiles-Control") != "" {
				t.Fatal("unexpected wallpaper request", r.URL, r.Header)
			}
			return &http.Response{Request: r, StatusCode: status, Body: io.NopCloser(bytes.NewReader(data)), Header: http.Header{"Content-Type": {content}, "Set-Cookie": {"bad=1"}, "Location": {"http://example.invalid/"}}}, nil
		})
	}
	install(small, "image/jpeg", 200)
	ask := func(target string) []byte {
		w := localRequest(m, "GET", "manage/wallpaper?peer="+url.QueryEscape(target)+"&url=https://example.invalid&port=8080", "", true, &http.Cookie{Name: "secret", Value: "x"})
		if w.Header().Get("Set-Cookie") != "" || w.Header().Get("Location") != "" {
			t.Fatal("forwarded peer headers")
		}
		return w.Body.Bytes()
	}
	if !bytes.Equal(ask("nMac"), small) || calls != 1 {
		t.Fatal("no thumbnail")
	}
	for _, id := range []string{"nPhone", "nDesk", "nLinux", "../nMac", "100.92.16.20:8787", "http://example.invalid"} {
		if len(ask(id)) != 0 || calls != 1 {
			t.Fatal("accessed invalid or unlinked peer", id)
		}
	}
	for _, v := range []struct {
		data []byte
		ct   string
		code int
	}{
		{[]byte("<html>"), "text/html", 200}, {small, "image/svg+xml", 200}, {small, "image/jpeg", 302}, {[]byte("x"), "image/jpeg", 200}, {valid, "image/jpeg", 200},
	} {
		install(v.data, v.ct, v.code)
		if len(ask("nMac")) != 0 {
			t.Fatal("invalid image accepted")
		}
	}
}
