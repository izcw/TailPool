package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
)

type folderView struct {
	Edit      bool  `json:"edit"`
	Changed   int64 `json:"changed"`
	Available bool  `json:"available"`
	selection
	ID     string `json:"id"`
	Name   string `json:"name"`
	Shared bool   `json:"shared"`
}

func (m *manager) state(ctx context.Context) map[string]any {
	return m.readState(ctx, false)
}

// On initial load, make the local library available independently of the
// Tailscale CLI. The sharing toggle stays disabled until the full check.
func (m *manager) readState(ctx context.Context, initial bool) map[string]any {
	m.mu.Lock()
	a := m.sharing
	m.mu.Unlock()
	var dev device
	var err error
	if a == nil && !initial {
		dev, err = status(ctx, m.run)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	a = m.sharing
	hostname, _ := os.Hostname()
	downloadPath := m.cfg.Downloads.Path
	if downloadPath == "" && !m.cfg.Downloads.Browser {
		downloadPath = m.defaultDownloads
	}
	v := map[string]any{"platform": localMachine(), "hostname": hostname,
		"active": a != nil, "pending": a == nil && m.cfg.Running, "notice": m.notice,
		"wallpaper": m.cfg.Wallpaper, "alias": m.cfg.Alias, "port": m.cfg.Port, "appearance": m.cfg.Appearance, "downloadPath": downloadPath, "defaultDownloadPath": m.defaultDownloads, "byServer": !m.cfg.Downloads.Flat,
	}
	if m.login != nil {
		on, loginErr := m.login(nil)
		v["autostart"] = on
		if loginErr != nil {
			v["loginError"] = loginErr.Error()
		}
	}
	dirs := make([]folderView, 0, len(m.cfg.Folders))
	for _, f := range m.cfg.Folders {
		d := folderView{Edit: f.Edit, selection: f.selection, ID: f.ID, Name: f.Name, Shared: a != nil && a.remote.shares.find(f.ID) != nil}
		d.Changed, d.Available = folderStamp(f.Path, f.FileID)
		if a != nil && !d.Shared {
			d.Available = false
		}
		dirs = append(dirs, d)
	}
	v["shares"] = dirs
	v["firstShareReady"] = m.cfg.firstShareReady()
	if a != nil {
		host := a.remote.device
		host.Alias = m.cfg.Alias
		v["device"] = host
		v["url"] = a.url()
		v["qr"] = a.qr
	} else if initial {
		v["probing"] = true
	} else if err != nil {
		v["offline"] = err.Error()
		if issue, ok := err.(*tailscaleIssue); ok {
			v["tailscaleIssue"] = issue.code
		}
	} else if dev.ID != "" {
		dev.Alias = m.cfg.Alias
		v["device"] = dev
		v["identityChanged"] = m.cfg.changedHost(dev)
	}
	return v
}

func (m *manager) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	if !strings.HasPrefix(path, "/api/") {
		if path == "/" || path == "/index.html" {
			http.Redirect(w, r, "/manage", http.StatusFound)
			return
		}
		web(w, r)
		return
	}
	if strings.HasPrefix(path, "/api/library/") {
		m.desktopFiles(w, r)
		return
	}
	if !equals(r.Header.Get("X-PrivateFiles-Control"), m.control) {
		problem(w, 401, "请从这台电脑重新打开 TailPool。")
		return
	}
	if path == "/api/manage/security" {
		m.security(w, r)
		return
	}
	if path == "/api/manage/updates" && r.Method == "GET" {
		checkUpdate(w, r)
		return
	}
	if path == "/api/manage/wallpaper" && r.Method == "GET" {
		m.serveWallpaper(w, r, nil)
		return
	}
	if path == "/api/manage/devices" && r.Method == "GET" {
		m.showDevices(w, r, nil)
		return
	}
	if path == "/api/manage/state" && r.Method == "GET" {
		// A manual refresh rechecks an open or suspended listener immediately.
		// A manual Stop still takes precedence over any restored identity.
		if r.URL.Query().Get("check") == "1" {
			m.check(r.Context())
		}
		m.mediaCookie(w)
		respond(w, 200, m.readState(r.Context(), r.URL.Query().Get("initial") == "1" && r.URL.Query().Get("check") != "1"))
		return
	}
	if r.Method != "POST" {
		problem(w, 405, "请求方式无效")
		return
	}
	var err error
	switch path {
	case "/api/manage/reveal":
		var request struct {
			Token string `json:"token"`
		}
		if !bodyJSON(w, r, &request) {
			return
		}
		if err = m.revealDownload(request.Token); err != nil {
			problem(w, 409, err.Error())
			return
		}
		respond(w, 200, map[string]bool{"ok": true})
		return
	case "/api/manage/order":
		var body struct {
			IDs []string `json:"ids"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		if err = m.orderDevices(body.IDs); err != nil {
			problem(w, 409, err.Error())
			return
		}
		respond(w, 200, fields{"ok": true})
		return
	case "/api/manage/alias":
		var body struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		err = m.renameDevice(body.ID, body.Name)
	case "/api/manage/wallpaper":
		var body struct {
			Mode *string `json:"mode"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		if body.Mode == nil || !validWallpaperMode(*body.Mode) {
			problem(w, 400, "壁纸选项无效。")
			return
		}
		m.mu.Lock()
		next := m.cfg.clone()
		next.Wallpaper = *body.Mode
		err = m.saveLocked(next)
		m.mu.Unlock()
		if err == nil && *body.Mode == "off" {
			m.wallpaper.clear()
		}
	case "/api/manage/appearance":
		var body appearancePrefs
		if !bodyJSON(w, r, &body) {
			return
		}
		m.mu.Lock()
		next := m.cfg.clone()
		next.Appearance = body
		err = m.saveLocked(next)
		m.mu.Unlock()
	case "/api/manage/downloads":
		var data struct {
			Action   string `json:"action"`
			ByServer bool   `json:"byServer"`
		}
		if !bodyJSON(w, r, &data) {
			return
		}
		err = m.setupDownloads(data.Action, data.ByServer)
	case "/api/manage/link", "/api/manage/unlink":
		var body linkRequest
		if !bodyJSON(w, r, &body) {
			return
		}
		err = m.changeLink(r.Context(), body, path == "/api/manage/unlink")
	case "/api/manage/browse":
		if !m.picking.CompareAndSwap(false, true) {
			problem(w, 409, "文件夹选择窗口已打开。")
			return
		}
		defer m.picking.Store(false)
		dir, e := m.browse()
		if e != nil {
			problem(w, 409, "无法打开系统选择器。请返回本机，点「新建共享文件夹」从磁盘中选择。")
			return
		}
		respond(w, 200, map[string]string{"path": dir})
		return
	case "/api/manage/add":
		var body struct {
			Path     string `json:"path"`
			ShareNow bool   `json:"shareNow"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		err = m.addFolder(body.Path, body.ShareNow)
	case "/api/manage/permission":
		var body struct {
			ID     string `json:"id"`
			Upload bool   `json:"upload"`
			Edit   bool   `json:"edit"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		err = m.permission(body.ID, body.Upload, body.Edit)
	case "/api/manage/remove":
		var body struct {
			ID string `json:"id"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		err = m.remove(body.ID)
	case "/api/manage/autostart":
		var body struct {
			Enabled *bool `json:"enabled"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		if body.Enabled == nil {
			err = errors.New("缺少开关状态。")
		} else if m.login == nil {
			err = errors.New("无法更改启动设置。")
		} else {
			m.mu.Lock()
			_, err = m.login(body.Enabled)
			m.mu.Unlock()
		}
	case "/api/manage/start":
		var body struct {
			Port   int  `json:"port"`
			Switch bool `json:"switch"`
		}
		if !bodyJSON(w, r, &body) {
			return
		}
		err = m.start(r.Context(), body.Port, body.Switch)
	case "/api/manage/stop":
		err = m.stop()
	case "/api/manage/exit":
		m.shutdown()
		respond(w, 200, map[string]bool{"ok": true})
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		m.exit()
		return
	default:
		problem(w, 404, "未找到此操作")
		return
	}
	if err != nil {
		problem(w, 409, err.Error())
		return
	}
	respond(w, 200, m.state(r.Context()))
}
