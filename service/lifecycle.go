package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

const defaultPort = 8787

// One lock serializes changes to the saved preferences, listener, connections
// and folder list. No network transfer or Tailscale query holds this lock.
type manager struct {
	audit            activity
	uploads          partRegistry
	defaultDownloads string
	downloads        []savedDownload
	reveal           func(string) error
	mutations        sync.Mutex
	mu               sync.Mutex
	run              cliFunc
	control          string
	mediaKey         string
	localJobs        map[*transfer]struct{}
	localSlots       chan struct{}
	devices          deviceBook
	wallpaper        wallpaperCache
	resources        resourceSampler
	sharing          *active
	browse           func() (string, error)
	diskRoots        func() []diskRoot
	exit             func()
	picking          atomic.Bool
	notice           string
	file             string
	cfg              settings
	login            func(*bool) (bool, error)
	closed           bool
	// Production binds the exact adapter address. The browser test supplies
	// an isolated loopback-only listener with a synthetic peer address.
	listen func(ip string, port int) (net.Listener, error)
}

func (m *manager) start(ctx context.Context, port int, switchHost bool) error {
	dev, err := status(ctx, m.run)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cfg.Running || m.closed {
		return errors.New("已有共享正在运行或等待连接，请先停止。")
	}
	if m.cfg.changedHost(dev) && !switchHost {
		return errors.New("当前 Tailscale 账号或电脑身份已变更，请刷新并确认是否切换。")
	}
	return m.activateLocked(dev, port)
}

func (m *manager) activateLocked(dev device, port int) error {
	if port < 1024 || port > 65535 {
		return errors.New("端口范围是 1024 到 65535。")
	}
	roots := m.cfg.openSaved()
	if len(roots) == 0 && !m.cfg.firstShareReady() {
		return errors.New("没有可用的共享目录。请检查磁盘和权限，或移除失效的记录后重新选择文件夹。")
	}
	ln, err := m.listen(dev.IP, port)
	if err != nil {
		roots.close()
		return fmt.Errorf("监听 %s:%d 失败，请确认 Tailscale 已连接且端口未占用。可更换端口重试。", dev.IP, port)
	}
	s := m.newShared(dev, roots)
	a := &active{addr: ln.Addr().String(), remote: s}
	a.addressQR()
	if !m.cfg.Running {
		next := m.cfg.clone()
		next.Running, next.Port, next.Owner, next.Host = true, port, dev.Owner, dev.ID
		err = m.saveLocked(next)
	}
	if err != nil {
		_ = ln.Close()
		roots.close()
		return err
	}
	a.web = server(guard(a.addr, false, s))
	m.sharing = a
	m.notice = ""
	go func() {
		if err := a.web.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			m.mu.Lock()
			defer m.mu.Unlock()
			if m.sharing == a {
				m.suspendLocked("网络监听已中断，正在等待重新连接。")
			}
		}
	}()
	return nil
}

// A delayed Tailscale login or a suspended laptop temporarily closes the
// listener. A retry may only revive the original owner and local node.
func (m *manager) check(ctx context.Context) {
	m.mu.Lock()
	if m.closed || !m.cfg.Running {
		m.mu.Unlock()
		return
	}
	a := m.sharing
	m.mu.Unlock()
	dev, err := status(ctx, m.run)
	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() != nil || m.closed || !m.cfg.Running || m.sharing != a {
		return
	}
	if err != nil {
		if m.sharing != nil {
			m.sharing.remote.uploads.park()
		}
		m.suspendLocked("正在等待 Tailscale 恢复连接。")
		return
	}
	if m.cfg.changedHost(dev) {
		m.suspendLocked("Tailscale 身份已变更，未恢复共享。请切回原账号，或先停止共享再确认切换。")
		return
	}
	if a != nil {
		if a.remote.device.sameIdentity(dev) {
			a.remote.board.expire(time.Now())
			m.checkFoldersLocked(a.remote)
			return
		}
		a.remote.uploads.park()
		m.suspendLocked("正在更新访问地址。")
	}
	if err = m.activateLocked(dev, m.cfg.Port); err != nil {
		m.notice = err.Error()
	}
}

// When a directory is detached, revoke it without serving a replacement
// or a renamed directory from the previously opened handle.
func (m *manager) checkFoldersLocked(s *sharedServer) {
	for i := len(s.shares) - 1; i >= 0; i-- {
		root := &s.shares[i]
		changed, ok := folderStamp(root.source, root.fileID)
		if ok {
			root.Changed = changed
			continue
		}
		s.interrupt(root.ID, "", false)
		_ = root.dir.Close()
		s.shares = slices.Delete(s.shares, i, i+1)
	}
	if len(s.shares) == 0 && !m.cfg.firstShareReady() {
		m.suspendLocked("原共享目录已不可用，正在等待恢复。")
	}
}
func (m *manager) maintain(ctx context.Context) {
	m.check(ctx)
	tidy := func() { m.mu.Lock(); cfg := m.cfg.clone(); m.mu.Unlock(); cleanupParts(m.file, cfg, "", "") }
	tidy()
	hourly := time.NewTicker(time.Hour)
	defer hourly.Stop()
	ticker := time.NewTicker(12 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-hourly.C:
			tidy()
		case <-ticker.C:
			m.check(ctx)
		}
	}
}
func (m *manager) suspendLocked(notice string) {
	if m.sharing != nil {
		m.sharing.close()
		m.sharing = nil
	}
	m.notice = notice
}

// Exiting the app preserves the last explicit Start/Stop choice. Stopping
// from either the tray or the panel also cancels all pending retries.
func (m *manager) shutdown() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.closed = true
	interrupt(m.localJobs, "", "", false)
	m.uploads.park()
	if m.sharing != nil {
		m.sharing.remote.uploads.park()
	}
	m.suspendLocked("")
}
func (m *manager) stop() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.suspendLocked("")
	if !m.cfg.Running {
		return nil
	}
	next := m.cfg.clone()
	next.Running = false
	if err := m.saveLocked(next); err != nil {
		m.cfg.Running = false
		m.notice = "本次共享已停止，但未能保存。请先解决磁盘写入问题，避免重启后再次共享。"
		return errors.New(m.notice)
	}
	return nil
}
func (m *manager) remove(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	next := m.cfg.clone()
	i := next.folder(id)
	if i < 0 {
		return errors.New("找不到这条共享记录，请刷新。")
	}
	previous := m.cfg.clone()
	next.Folders = slices.Delete(next.Folders, i, i+1)
	a := m.sharing
	if len(next.Folders) == 0 || (a != nil && len(a.remote.shares) == 1 && a.remote.shares[0].ID == id) {
		next.Running = false
	}
	if err := m.saveLocked(next); err != nil {
		m.cfg.Running = false
		m.suspendLocked("无法保存解除操作，已临时停止所有共享。请修复磁盘写入问题并重试。")
		return errors.New(m.notice)
	}
	interrupt(m.localJobs, id, "local", false)
	m.uploads.revoke(id, "")
	defer cleanupParts(m.file, previous, id, "")
	if !next.Running {
		m.suspendLocked("")
		return nil
	}
	if a != nil {
		s := a.remote
		if root := s.shares.find(id); root != nil {
			s.interrupt(id, "", false)
			_ = root.dir.Close()
			s.shares = slices.DeleteFunc(s.shares, func(v share) bool { return v.ID == id })
		}
	}
	return nil
}
func (m *manager) permission(id string, upload, edit bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	i := m.cfg.folder(id)
	if i < 0 {
		return errors.New("找不到这条共享记录，请刷新。")
	}
	return m.updateShareLocked(i, m.cfg.Folders[i].Name, upload, edit)
}

// Persist the label and access together before updating open handles. The
// root, stable id, recovery directory and existing links are unchanged.
func (m *manager) updateShareLocked(i int, name string, upload, edit bool) error {
	next := m.cfg.clone()
	id := next.Folders[i].ID
	next.Folders[i].Name = name
	upload = upload || edit
	downgrade := (next.Folders[i].Upload && !upload) || (next.Folders[i].Edit && !edit)
	next.Folders[i].Upload = upload
	next.Folders[i].Edit = edit
	if err := m.saveLocked(next); err != nil {
		return err
	}
	if downgrade {
		interrupt(m.localJobs, id, "local", true)
		m.uploads.revoke(id, "")
		defer cleanupParts(m.file, next, id, "")
	}
	if a := m.sharing; a != nil {
		if root := a.remote.shares.find(id); root != nil {
			root.Name = name
			root.Upload = upload
			root.Edit = edit
			if downgrade {
				a.remote.interrupt(id, "", true)
			}
		}
	}
	return nil
}
