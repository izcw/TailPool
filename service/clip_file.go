package main

import (
	"bytes"
	"context"
	"io"
	"mime"
	"net"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Clipboard data is confined to the active sharing session. No file paths,
// external URLs, settings, system clipboard or disk writes are involved.
func (s *sharedServer) clipFile(w http.ResponseWriter, r *http.Request, peer string) {
	write := r.Method == http.MethodPost
	slots := s.clipReads
	if write {
		slots = s.clipWrites
	}
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	default:
		problem(w, 429, "剪贴板正在传输，请稍后重试。")
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	conn, _ := ctx.Value(socketKey{}).(net.Conn)
	job := &transfer{"@clipboard", peer, write, cancel, conn}
	s.m.mu.Lock()
	if !s.live() {
		s.m.mu.Unlock()
		problem(w, 409, "共享已停止。")
		return
	}
	s.transfers[job] = struct{}{}
	s.m.mu.Unlock()
	defer func() {
		s.m.mu.Lock()
		delete(s.transfers, job)
		s.m.mu.Unlock()
	}()
	r = r.WithContext(ctx)
	if write {
		s.putClip(w, r)
		return
	}
	q := r.URL.Query()
	id := q.Get("id")
	s.m.mu.Lock()
	b := &s.board
	b.expire(time.Now())
	var c clip
	if index := slices.IndexFunc(b.Items, func(x clip) bool { return x.ID == id && x.Name != "" }); index >= 0 {
		c = b.Items[index]
	}
	s.m.mu.Unlock()
	if c.ID == "" || ctx.Err() != nil {
		problem(w, 404, "附件已删除或过期。")
		return
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Cache-Control", "private, no-store")
	if q.Get("metadata") == "1" {
		out := collectMetadata(ctx, bytes.NewReader(c.data), c.Name, c.Size, c.At)
		if out == nil {
			problem(w, 503, "暂时无法读取文件信息。")
			return
		}
		s.m.mu.Lock()
		b.expire(time.Now())
		present := s.live() && slices.ContainsFunc(b.Items, func(x clip) bool { return x.ID == id })
		s.m.mu.Unlock()
		if !present || ctx.Err() != nil {
			problem(w, 404, "附件已删除或过期。")
			return
		}
		respond(w, 200, out)
		return
	}
	if q.Get("motion") == "1" {
		if livePackage(c.Name) {
			select {
			case livePackageSlots <- struct{}{}:
				defer func() { <-livePackageSlots }()
			case <-ctx.Done():
				return
			}
		}
		data := embeddedSection(ctx, bytes.NewReader(c.data), c.Size, c.Name)
		s.m.mu.Lock()
		b.expire(time.Now())
		present := s.live() && slices.ContainsFunc(b.Items, func(x clip) bool { return x.ID == id })
		s.m.mu.Unlock()
		if !present || ctx.Err() != nil {
			problem(w, 404, "附件已删除或过期。")
			return
		}
		serveMotion(w, r, data, c.ID, true)
		return
	}
	if q.Get("thumb") == "1" || q.Get("preview") == "1" {
		view := q.Get("preview") == "1"
		var data []byte
		if !view {
			data = c.cover
		}
		if data == nil {
			data = clipPicture(ctx, c, view)
			if len(data) == 0 {
				w.WriteHeader(204)
				return
			}
			s.m.mu.Lock()
			b.expire(time.Now())
			index := slices.IndexFunc(b.Items, func(x clip) bool { return x.ID == id })
			if index < 0 || !s.live() || ctx.Err() != nil {
				s.m.mu.Unlock()
				w.WriteHeader(404)
				return
			}
			if !view {
				b.Items[index].cover = data
			}
			s.m.mu.Unlock()
		}
		h.Set("Content-Type", "image/jpeg")
		h.Set("Content-Length", strconv.Itoa(len(data)))
		if r.Method != "HEAD" {
			_, _ = w.Write(data)
		}
		return
	}
	typ := media[strings.ToLower(filepath.Ext(c.Name))]
	disposition := "inline"
	if typ == "" || q.Get("download") == "1" {
		typ = "application/octet-stream"
		disposition = "attachment"
	}
	h.Set("Content-Type", typ)
	h.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": c.Name}))
	http.ServeContent(w, r, c.Name, time.UnixMilli(c.At), bytes.NewReader(c.data))
}

func clipPicture(ctx context.Context, c clip, view bool) []byte {
	edge, slot := thumbEdge, thumbnailSlot
	if view {
		edge, slot = viewEdge, previewSlot
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	select {
	case slot <- struct{}{}:
		defer func() { <-slot }()
	case <-ctx.Done():
		return nil
	}
	return makePicture(ctx, bytes.NewReader(c.data), c.Name, c.Size, edge, nil)
}

func (s *sharedServer) putClip(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if ct != "application/octet-stream" || !component(name) {
		problem(w, 400, "附件名称或格式无效。")
		return
	}
	if r.ContentLength < 0 || r.ContentLength > clipFileLimit {
		problem(w, 413, "单个剪贴附件最大 64 MB。")
		return
	}
	data := make([]byte, int(r.ContentLength))
	if _, err := io.ReadFull(r.Body, data); err != nil || r.Context().Err() != nil {
		problem(w, 400, "接收附件失败。")
		return
	}
	s.m.mu.Lock()
	if !s.live() || r.Context().Err() != nil {
		s.m.mu.Unlock()
		problem(w, 409, "共享已停止。")
		return
	}
	now := time.Now()
	b := &s.board
	b.expire(now)
	b.prepend(clip{ID: randomToken(16), Name: name, At: now.UnixMilli(), Size: r.ContentLength, data: data})
	b.Rev = randomToken(10)
	out := b.snapshot()
	s.m.mu.Unlock()
	respond(w, 201, out)
}
