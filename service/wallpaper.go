package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// A device icon gets one small, re-encoded still. Its source is exclusively
// the OS desktop preference, never a file, URL, or screen selected by a client.
const (
	wallpaperEdge  = 240
	wallpaperLimit = 64 << 10
)

type wallpaperImage struct {
	jpeg []byte
	etag string
}

type wallpaperCache struct {
	mu      sync.Mutex
	source  func(context.Context) string
	checked time.Time
	path    string
	info    os.FileInfo
	image   wallpaperImage
}

func (c *wallpaperCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.path, c.info, c.image, c.checked = "", nil, wallpaperImage{}, time.Time{}
}

func (c *wallpaperCache) current(ctx context.Context) wallpaperImage {
	// Serialize concurrent requests from the sidebar, phone and other clients
	// independently of the file server and settings locks.
	c.mu.Lock()
	defer c.mu.Unlock()
	if ctx.Err() != nil {
		return wallpaperImage{}
	}
	if time.Since(c.checked) < 2*time.Second {
		return c.image
	}
	source := c.source
	if source == nil {
		source = systemWallpaper
	}
	path := source(ctx)
	if ctx.Err() != nil {
		return wallpaperImage{}
	}
	info := wallpaperFile(path)
	if info != nil && path == c.path && c.info != nil && os.SameFile(c.info, info) &&
		info.Size() == c.info.Size() && info.ModTime().Equal(c.info.ModTime()) {
		c.checked = time.Now()
		return c.image
	}
	var img wallpaperImage
	if info != nil {
		img = renderWallpaper(ctx, path, info)
	}
	if ctx.Err() != nil {
		return wallpaperImage{}
	}
	c.path, c.info, c.image, c.checked = path, info, img, time.Now()
	if len(img.jpeg) == 0 {
		// A slideshow can briefly leave an incomplete file at the same path.
		c.path, c.info = "", nil
	}
	return img
}

func wallpaperFile(path string) os.FileInfo {
	if !filepath.IsAbs(path) || !localVolume(path) {
		return nil
	}
	info, err := os.Lstat(path)
	if err != nil || redirect(info) || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxImageBytes {
		return nil
	}
	return info
}

func renderWallpaper(ctx context.Context, path string, info os.FileInfo) wallpaperImage {
	file, err := os.Open(path)
	if err != nil {
		return wallpaperImage{}
	}
	defer file.Close()
	if opened, err := file.Stat(); err != nil || !os.SameFile(info, opened) {
		return wallpaperImage{}
	}
	// Windows' TranscodedWallpaper has no extension. macOS can use a static
	// HEIF frame or a moving wallpaper with an extractable still.
	var header [512]byte
	n, _ := file.ReadAt(header[:], 0)
	name := path
	switch http.DetectContentType(header[:n]) {
	case "image/jpeg":
		name = "wall.jpg"
	case "image/png":
		name = "wall.png"
	case "image/bmp":
		name = "wall.bmp"
	case "image/webp":
		name = "wall.webp"
	}
	edge := wallpaperEdge
	switch strings.ToLower(filepath.Ext(name)) {
	case ".mov", ".mp4", ".m4v":
		edge = thumbEdge // only the first decodable keyframe
	case ".jpg", ".jpeg", ".jpe", ".bmp", ".gif", ".png", ".webp", ".heic", ".heif", ".hif", ".avif", ".tif", ".tiff":
	default:
		return wallpaperImage{}
	}
	data := makePicture(ctx, file, name, info.Size(), edge, nil)
	if len(data) == 0 || len(data) > wallpaperLimit {
		return wallpaperImage{}
	}
	if after := wallpaperFile(path); after == nil || !os.SameFile(info, after) || info.Size() != after.Size() || !info.ModTime().Equal(after.ModTime()) {
		return wallpaperImage{}
	}
	return wallpaperThumb(data)
}

func wallpaperThumb(data []byte) wallpaperImage {
	digest := sha256.Sum256(data)
	return wallpaperImage{data, `"` + hex.EncodeToString(digest[:]) + `"`}
}

func (m *manager) serveWallpaper(w http.ResponseWriter, r *http.Request, remote *sharedServer) {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Header.Get("X-PrivateFiles") != "1" {
		problem(w, http.StatusForbidden, "请在 TailPool 中打开")
		return
	}
	peer := r.URL.Query().Get("peer")
	permitted := func() bool {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.closed || remote != nil && !remote.live() {
			return false
		}
		return peer != "" || m.cfg.Wallpaper != "off" && (remote == nil || m.cfg.Wallpaper != "local")
	}
	if !permitted() {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	var img wallpaperImage
	if peer == "" {
		img = m.wallpaper.current(ctx)
	} else if validNode(peer) {
		img = m.peerWallpaper(ctx, remote, peer, r.Header.Get("If-None-Match"))
	}
	if !permitted() || img.etag == "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("ETag", img.etag)
	if r.Header.Get("If-None-Match") == img.etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	servePicture(w, r, img.jpeg)
}

// The browser supplies a node ID only. Never forward request bodies, arbitrary
// paths, credentials, ports or an incoming peer parameter to another device.
func (m *manager) peerWallpaper(ctx context.Context, remote *sharedServer, id, known string) wallpaperImage {
	peer, client, err := m.resolveTarget(ctx, id, remote, remote != nil)
	if err != nil {
		return wallpaperImage{}
	}
	req, err := http.NewRequestWithContext(ctx, "GET", peerOrigin(peer)+"/api/wallpaper", nil)
	if err != nil {
		return wallpaperImage{}
	}
	req.Header.Set("X-PrivateFiles", "1")
	if len(known) == 66 && known[0] == '"' && known[65] == '"' {
		if _, err := hex.DecodeString(known[1:65]); err == nil {
			req.Header.Set("If-None-Match", known)
		}
	}
	res, err := client.Do(req)
	if err != nil {
		return wallpaperImage{}
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotModified && req.Header.Get("If-None-Match") != "" && res.Header.Get("ETag") == known {
		return wallpaperImage{etag: known}
	}
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "image/jpeg" || res.ContentLength > wallpaperLimit {
		return wallpaperImage{}
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, wallpaperLimit+1))
	if err != nil || len(data) > wallpaperLimit {
		return wallpaperImage{}
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || max(cfg.Width, cfg.Height) > thumbEdge {
		return wallpaperImage{}
	}
	return wallpaperThumb(data)
}
