package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"

	qrcode "github.com/skip2/go-qrcode"
)

// Only reuse proof for reads on the *same* HTTP/1 TCP socket for a few
// seconds. Never trust an address across connections, a browser cookie,
// a URL, the web UI or forwarded identity headers. Writes always re-check.
type verifiedKey struct{}
type verifiedSocket struct {
	server   *sharedServer
	addr, id string
	until    time.Time
}
type sharedServer struct {
	uploads               partRegistry
	board                 clipBoard
	m                     *manager
	device                device
	shares                library
	run                   cliFunc
	transfers             map[*transfer]struct{}
	stream, auth          chan struct{}
	clipReads, clipWrites chan struct{}
}

func (m *manager) newShared(dev device, shares library) *sharedServer {
	return &sharedServer{m: m, clipWrites: make(chan struct{}, 2), clipReads: make(chan struct{}, 6), device: dev, shares: shares, run: m.run, stream: make(chan struct{}, 16), auth: make(chan struct{}, 6), transfers: make(map[*transfer]struct{})}
}
func (s *sharedServer) live() bool {
	return s.m.sharing != nil && s.m.sharing.remote == s
}

func (s *sharedServer) authorize(w http.ResponseWriter, r *http.Request) string {
	socket, _ := r.Context().Value(verifiedKey{}).(*verifiedSocket)
	if socket != nil && r.Method != "POST" && socket.server == s && socket.addr == r.RemoteAddr && time.Now().Before(socket.until) {
		return socket.id
	}
	select {
	case s.auth <- struct{}{}:
		defer func() { <-s.auth }()
	case <-r.Context().Done():
		return ""
	case <-time.After(5 * time.Second):
		problem(w, 429, "连接请求较多，请稍后重试。")
		return ""
	}
	if socket != nil {
		*socket = verifiedSocket{}
	}
	current, err := status(r.Context(), s.run)
	if err != nil || !current.sameIdentity(s.device) {
		problem(w, 503, "电脑的 Tailscale 登录状态已改变，请检查共享。")
		return ""
	}
	node, ok := verifyPeer(r.Context(), s.run, s.device.Owner, r.RemoteAddr)
	if !ok {
		problem(w, 403, "无法验证设备身份。请确认两台设备已登录同一个 Tailscale 个人账号。")
		return ""
	}
	if socket != nil {
		*socket = verifiedSocket{s, r.RemoteAddr, node.ID, time.Now().Add(12 * time.Second)}
	}
	return node.ID
}

type socketKey struct{}
type transfer struct {
	share, peer string
	write       bool
	cancel      context.CancelFunc
	conn        net.Conn
}

// Only terminate the revoked folder's or device's HTTP/1 transfers. Closing
// its connection also unblocks stalled request bodies and large downloads.
func (s *sharedServer) interrupt(folder, peer string, writeOnly bool) {
	interrupt(s.transfers, folder, peer, writeOnly)
	s.uploads.revoke(folder, peer)
}
func (s *sharedServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/manage" {
		http.NotFound(w, r)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		web(w, r)
		return
	}
	peer := s.authorize(w, r)
	if peer == "" {
		return
	}
	s.m.mu.Lock()
	if !s.live() {
		s.m.mu.Unlock()
		problem(w, 503, "共享已停止。")
		return
	}
	read := r.Method == "GET" || r.Method == "HEAD"
	rule := s.m.cfg.Access[peer]
	op := strings.TrimPrefix(r.URL.Path, "/api/")
	var record func()
	w, record = s.m.observe(w, r, peer, op)
	defer record()
	if !permitted(rule, op, read) || (rule != "" && r.URL.Query().Has("backup")) {
		s.m.mu.Unlock()
		problem(w, 403, "本设备没有此操作的权限。")
		return
	}
	switch {
	case r.URL.Path == "/api/edit-share":
		s.m.mu.Unlock()
		s.m.editShare(w, r, s, peer)
		return
	case r.URL.Path == "/api/share-folder":
		s.m.mu.Unlock()
		s.m.shareFolder(w, r, s)
		return
	case r.URL.Path == "/api/resources" && read:
		s.m.mu.Unlock()
		respond(w, 200, s.m.resources.report(r.URL.Query().Get("history")))
		return
	case r.URL.Path == "/api/wallpaper" && read:
		s.m.mu.Unlock()
		s.m.serveWallpaper(w, r, s)
		return
	case r.URL.Path == "/api/device" && read:
		roots := make([]shareInfo, 0, len(s.shares))
		for _, share := range s.shares {
			info := share.shareInfo
			if rule != "" {
				info.Edit = false
				info.Upload = info.Upload && rule == "upload"
			}
			roots = append(roots, info)
		}
		host := s.device
		host.Alias = s.m.cfg.Alias
		first := rule == "" && len(roots) == 0 && s.m.cfg.firstShareReady()
		s.m.mu.Unlock()
		respond(w, 200, map[string]any{"device": host, "shares": roots, "restricted": rule != "", "editShare": rule == "", "liveUpload": true, "partUpload": true, "recovery": true, "firstShareReady": first})
		return
	case r.URL.Path == "/api/clip-file":
		s.m.mu.Unlock()
		s.clipFile(w, r, peer)
		return
	case r.URL.Path == "/api/clipboard":
		s.m.mu.Unlock()
		s.clipboard(w, r)
		return
	case r.URL.Path == "/api/availability" && read:
		s.m.mu.Unlock()
		s.m.availability(w, r, s)
		return
	case r.URL.Path == "/api/devices" && read:
		s.m.mu.Unlock()
		s.m.showDevices(w, r, s)
		return
	}

	var roots library
	var share share
	if op == "destination" || op == "sent-states" {
		// These operations do not read a source share.
	} else if (op == "recent" || op == "bundle") && read || (op == "transfer-states" || op == "copy" || op == "move-between") && r.Method == "POST" {
		roots = slices.Clone(s.shares)
	} else {
		root := s.shares.find(r.URL.Query().Get("share"))
		if root == nil {
			s.m.mu.Unlock()
			problem(w, 404, "该共享已关闭或发生变化，请刷新。")
			return
		}
		share = *root
	}
	ctx, cancel := context.WithCancel(r.Context())
	conn, _ := ctx.Value(socketKey{}).(net.Conn)
	t := &transfer{share.ID, peer, !read, cancel, conn}
	s.transfers[t] = struct{}{}
	s.m.mu.Unlock()
	defer func() {
		s.m.mu.Lock()
		delete(s.transfers, t)
		s.m.mu.Unlock()
		cancel()
	}()
	r = r.WithContext(ctx)
	select {
	case s.stream <- struct{}{}:
		defer func() { <-s.stream }()
	case <-ctx.Done():
		return
	case <-time.After(3 * time.Second):
		problem(w, 503, "文件请求较多，请稍后重试。")
		return
	}
	if ctx.Err() != nil {
		return
	}
	if op == "transfer-states" && r.Method == "POST" {
		s.m.transferStates(w, r, roots, false)
		return
	}
	if op == "destination" || op == "sent-states" {
		s.m.destination(w, r, s, op)
		return
	}
	if op == "upload-part" {
		s.uploads.handle(w, r, share, peer, checkpointDir(s.m.file), fmt.Sprint(s.device.Owner, "/", s.device.ID))
		return
	}
	s.m.serveFiles(w, r, op, share, roots, s)
}

type active struct {
	web      *http.Server
	remote   *sharedServer
	addr, qr string
}

func (a *active) url() string { return fmt.Sprintf("http://%s/", a.addr) }

// Optional convenience only. The QR contains just the clean home URL.
func (a *active) addressQR() {
	png, err := qrcode.Encode(a.url(), qrcode.Medium, 360)
	if err == nil {
		a.qr = "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
	}
}
func (a *active) close() {
	_ = a.web.Close()
	a.remote.interrupt("", "", false)
	a.remote.shares.close()
	a.remote.board = clipBoard{}
}
