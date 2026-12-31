package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// This client is used only by the computer running the loopback app. A
// phone connecting to a file server never gets this API. Destinations come
// exclusively from a saved node and the current same-owner Tailscale roster.
func (m *manager) linkedTarget(ctx context.Context, id string) (linkedDevice, *http.Client, error) {
	return m.resolveTarget(ctx, id, nil, false)
}

// The destination must be on this account's current tailnet. Only an
// explicitly saved link can override the fixed TailPool port. A device
// discovered for a transfer is not added to the desktop's saved links.
func (m *manager) resolveTarget(ctx context.Context, id string, remote *sharedServer, discovered bool) (linkedDevice, *http.Client, error) {
	host, nodes, err := m.roster(ctx, false)
	if err != nil {
		return linkedDevice{}, nil, err
	}
	m.mu.Lock()
	if remote != nil && (!remote.live() || !remote.device.sameIdentity(host)) {
		m.mu.Unlock()
		return linkedDevice{}, nil, errOffline
	}
	var link serverLink
	for _, v := range m.cfg.Links {
		if v.ID == id && v.Host == host.ID && v.Owner == host.Owner {
			link = v
			break
		}
	}
	m.mu.Unlock()
	if link.ID == "" && discovered {
		link.ID, link.Port = id, defaultPort
	}
	if link.ID == "" {
		return linkedDevice{}, nil, errors.New("此设备没有保存在当前账号中。")
	}
	for _, node := range nodes {
		if node.ID != link.ID {
			continue
		}
		if !node.Online {
			break
		}
		node.Port = link.Port
		book := &m.devices
		book.mu.Lock()
		defer book.mu.Unlock()
		if !host.sameIdentity(book.host) {
			return linkedDevice{}, nil, errOffline
		}
		if book.clients == nil {
			book.clients = make(map[string]*http.Client)
		}
		key := id + "@" + node.Address + ":" + strconv.Itoa(link.Port)
		client := book.clients[key]
		if client == nil {

			dialer := &net.Dialer{Timeout: 6 * time.Second, LocalAddr: &net.TCPAddr{IP: net.ParseIP(host.IP)}}
			client = &http.Client{
				Transport:     &http.Transport{DialContext: dialer.DialContext, DisableCompression: true, ResponseHeaderTimeout: 25 * time.Second, IdleConnTimeout: 45 * time.Second, MaxIdleConnsPerHost: 6},
				CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			}
			book.clients[key] = client
		}
		return node, client, nil
	}
	return linkedDevice{}, nil, errors.New("设备暂时离线，请检查对方的 Tailscale 连接。")
}

func peerOrigin(peer linkedDevice) string {
	return "http://" + net.JoinHostPort(peer.Address, strconv.Itoa(peer.Port))
}

func (m *manager) linkedFiles(w http.ResponseWriter, r *http.Request, target, op string) {
	read := r.Method == "GET" || r.Method == "HEAD"
	switch op {
	case "clipboard", "clip-file", "share-folder", "destination": // authenticated reads and explicit writes
	case "watch", "recovery", "version", "device", "devices", "resources", "list", "recent", "file", "motion", "archive", "bundle", "metadata":
		if !read {
			problem(w, 405, "请求方式无效。")
			return
		}
	case "edit-share", "restore", "rename", "transfer", "move", "move-between", "copy", "sent-states", "upload", "upload-part", "upload-live", "folder", "edit", "trash", "transfer-states":
		if r.Method != "POST" {
			problem(w, 405, "请求方式无效。")
			return
		}
	default:
		problem(w, 404, "没有此操作。")
		return
	}
	peer, client, err := m.linkedTarget(r.Context(), target)
	if err != nil {
		problem(w, 503, err.Error())
		return
	}
	origin := peerOrigin(peer)
	req, err := http.NewRequestWithContext(r.Context(), r.Method, origin+"/api/"+op, r.Body)
	if err != nil {
		problem(w, 400, "参数无效。")
		return
	}
	req.URL.RawQuery = r.URL.Query().Encode()
	req.ContentLength = r.ContentLength
	req.Header.Set("X-PrivateFiles", "1")
	if !read {
		req.Header.Set("Origin", origin)
		if op == "edit" {
			req.Header.Set("Content-Type", "text/plain; charset=utf-8")
		} else if op == "upload" || op == "upload-part" || op == "upload-live" || op == "clip-file" {
			req.Header.Set("Content-Type", "application/octet-stream")
		} else {
			req.Header.Set("Content-Type", "application/json")
		}
	}
	for _, k := range []string{"Range", "If-Match", "If-Range", "If-None-Match", "If-Modified-Since"} {
		if value := r.Header.Get(k); value != "" {
			req.Header.Set(k, value)
		}
	}
	if op == "transfer" && r.Header.Get("Accept") == transferStream {
		req.Header.Set("Accept", transferStream)
	}
	resp, err := client.Do(req)
	if err != nil {
		problem(w, 503, "无法连接这台电脑，请确认 TailPool 已开启共享且端口正确。")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 && resp.StatusCode != 304 {
		problem(w, 502, "设备返回了不受支持的跳转。")
		return
	}
	h := w.Header()
	// Never forward Set-Cookie, arbitrary HTML, scriptable SVG or redirects
	// into the privileged local origin. JSON is data and media is sandboxed.
	h.Set("Content-Type", "application/json; charset=utf-8")
	clipMedia := op == "clip-file" && read && r.URL.Query().Get("metadata") != "1" && (r.URL.Query().Get("motion") != "1" || r.URL.Query().Get("mode") != "")
	if (op == "archive" || op == "motion" && r.URL.Query().Get("mode") != "" || op == "bundle" || op == "file" || clipMedia) && resp.StatusCode < 400 {
		h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
		typ := resp.Header.Get("Content-Type")
		inline := false
		for _, v := range media {
			if v == typ {
				inline = true
				break
			}
		}
		attachment := "attachment"
		if inline {
			h.Set("Content-Type", typ)
			attachment = "inline"
		} else {
			h.Set("Content-Type", "application/octet-stream")
		}
		if value := resp.Header.Get("Content-Disposition"); strings.HasPrefix(value, "attachment;") || inline && strings.HasPrefix(value, "inline;") {
			attachment = value
		}
		h.Set("Content-Disposition", attachment)
	}
	for _, k := range []string{"Content-Length", "Accept-Ranges", "Content-Range", "ETag", "Last-Modified", "Retry-After"} {
		if value := resp.Header.Get(k); value != "" {
			h.Set(k, value)
		}
	}
	var out io.Writer = w
	if op == "transfer" && resp.Header.Get("Content-Type") == transferStream {
		h.Set("Content-Type", transferStream)
		out = flushWriter{w}
	}
	w.WriteHeader(resp.StatusCode)
	if _, err = io.Copy(out, resp.Body); err != nil {
		panic(http.ErrAbortHandler)
	}
}
