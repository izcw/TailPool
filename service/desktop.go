package main

import (
	"context"
	"net"
	"net/http"
	"strings"
	"time"
)

// Only the loopback control server can mint a read cookie. This is separate
// from the controller secret. A cookie alone never grants control, writes or
// metadata access. It lets <img>, <video> and native downloads use byte ranges.
func (m *manager) mediaCookie(w http.ResponseWriter) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.mediaKey == "" {
		m.mediaKey = randomToken(32)
	}
	http.SetCookie(w, &http.Cookie{Name: "pf_local_" + m.mediaKey[:10], Value: m.mediaKey, Path: "/api/library/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
}

func (m *manager) desktopFiles(w http.ResponseWriter, r *http.Request) {
	target, op, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, "/api/library/"), "/")
	if !ok || target == "" || strings.Contains(op, "/") {
		problem(w, 404, "没有此操作。")
		return
	}
	read := r.Method == "GET" || r.Method == "HEAD"
	preview := read && target == "local" && op == "saved-thumbnail" && r.URL.Query().Get("thumb") == "1" && r.URL.Query().Get("preview") == ""
	clipMedia := op == "clip-file" && r.URL.Query().Get("metadata") != "1" && (r.URL.Query().Get("motion") != "1" || r.URL.Query().Get("mode") == "video")
	m.mu.Lock()
	authorized := equals(r.Header.Get("X-PrivateFiles-Control"), m.control)
	if !authorized && read && (op == "file" || op == "motion" && r.URL.Query().Get("mode") == "video" || op == "archive" || op == "bundle" || clipMedia || preview) && m.mediaKey != "" {
		c, err := r.Cookie("pf_local_" + m.mediaKey[:10])
		authorized = err == nil && equals(m.mediaKey, c.Value)
	}
	if !authorized || m.closed {
		m.mu.Unlock()
		problem(w, 401, "请重新打开 TailPool。")
		return
	}
	if target == "local" && op == "edit-share" {
		m.mu.Unlock()
		m.editShare(w, r, nil, "")
		return
	}
	if target == "local" && op == "share-folder" {
		m.mu.Unlock()
		m.shareFolder(w, r, nil)
		return
	}
	if target == "local" && op == "devices" && read {
		m.mu.Unlock()
		m.showDevices(w, r, nil)
		return
	}
	if target == "local" && op == "resources" {
		m.mu.Unlock()
		if !read {
			problem(w, 405, "请求方式无效。")
			return
		}
		respond(w, 200, m.resources.report(r.URL.Query().Get("history")))
		return
	}
	if target == "local" && (op == "clipboard" || op == "clip-file") {
		a := m.sharing
		m.mu.Unlock()
		if a == nil {
			problem(w, 409, "请先开启共享。")
			return
		}
		if op == "clip-file" {
			a.remote.clipFile(w, r, "local")
		} else {
			a.remote.clipboard(w, r)
		}
		return
	}
	if m.localJobs == nil {
		m.localJobs = make(map[*transfer]struct{})
		m.localSlots = make(chan struct{}, 16)
	}
	id := r.URL.Query().Get("share")
	var saved settings
	if target == "local" {
		if op == "destination" || op == "sent-states" || preview || op == "transfer-states" && r.Method == "POST" {
			id = ""
		} else if (op == "recent" || op == "bundle") && read || (op == "copy" || op == "move-between") && r.Method == "POST" {
			saved = m.cfg.clone()
			id = ""
		} else {
			index := m.cfg.folder(id)
			if index < 0 {
				m.mu.Unlock()
				problem(w, 404, "文件夹已移除，请刷新。")
				return
			}
			saved.Folders = []savedFolder{m.cfg.Folders[index]}
		}
	}
	ctx, cancel := context.WithCancel(r.Context())
	conn, _ := ctx.Value(socketKey{}).(net.Conn)
	t := &transfer{id, target, !read, cancel, conn}
	m.localJobs[t] = struct{}{}
	slots := m.localSlots
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		delete(m.localJobs, t)
		m.mu.Unlock()
		cancel()
	}()
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-ctx.Done():
		return
	case <-time.After(4 * time.Second):
		problem(w, 503, "文件请求较多，请稍后重试。")
		return
	}
	if ctx.Err() != nil {
		return
	}
	r = r.WithContext(ctx)
	if preview {
		m.downloadedThumbnail(w, r)
		return
	}
	if op == "save" && r.Method == "POST" {
		m.saveDownload(w, r, target, saved)
		return
	}
	if target != "local" {
		m.linkedFiles(w, r, target, op)
		return
	}
	if op == "destination" || op == "sent-states" {
		m.destination(w, r, nil, op)
		return
	}
	if op == "transfer-states" && r.Method == "POST" {
		m.transferStates(w, r, nil, true)
		return
	}
	roots := saved.openSaved()
	defer roots.close()
	if ctx.Err() != nil {
		return
	}
	var root share
	if op != "recent" && op != "bundle" && op != "copy" && op != "move-between" {
		if len(roots) != 1 {
			problem(w, 409, "文件夹不可用，或已被同名目录替换。请检查原磁盘。")
			return
		}
		root = roots[0]
	}
	w, record := m.observe(w, r, "local", op)
	defer record()
	if op == "upload-part" {
		m.uploads.handle(w, r, root, "local", checkpointDir(m.file), "desktop")
		return
	}
	m.serveFiles(w, r, op, root, roots, nil)
}

func requestSocket(ctx context.Context, c net.Conn) context.Context {
	ctx = context.WithValue(ctx, verifiedKey{}, &verifiedSocket{})
	return context.WithValue(ctx, socketKey{}, c)
}
func interrupt(jobs map[*transfer]struct{}, folder, peer string, writeOnly bool) {
	for t := range jobs {
		if (folder == "" || t.share == folder || t.share == "") && (peer == "" || t.peer == peer) && (!writeOnly || t.write) {
			t.cancel()
			if t.conn != nil {
				_ = t.conn.Close()
			}
		}
	}
}
