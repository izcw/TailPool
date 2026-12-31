package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const (
	settingsVersion  = 2
	maxSettingsBytes = 2 << 20
	maxFolders       = 32
)

// Only preferences are stored. Tailscale authenticates each connecting device.
type savedFolder struct {
	Edit bool `json:"edit,omitempty"`
	selection
	ID     string `json:"id"`
	Name   string `json:"name"`
	FileID string `json:"fileID"`
}
type trustedPeer struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	IP   string `json:"ip"`
}
type appearancePrefs struct {
	Theme    string `json:"theme,omitempty"`
	Language string `json:"language,omitempty"`
}

func (a appearancePrefs) valid() bool {
	return (a.Theme == "" || a.Theme == "auto" || a.Theme == "light" || a.Theme == "dark") && (a.Language == "" || a.Language == "auto" || a.Language == "zh" || a.Language == "en")
}

func validWallpaperMode(mode string) bool {
	return mode == "" || mode == "local" || mode == "off"
}

type settings struct {
	Access        map[string]string `json:"access,omitempty"`
	CacheThumbs   bool              `json:"cacheThumbs,omitempty"`
	LegacyStorage json.RawMessage   `json:"storage,omitempty"` // accepted only when reading v0.5.7
	Wallpaper     string            `json:"wallpaper,omitempty"`
	Alias         string            `json:"alias,omitempty"`
	Appearance    appearancePrefs   `json:"appearance,omitzero"`
	Downloads     downloadPrefs     `json:"downloads,omitzero"`
	DeviceOrder   []string          `json:"deviceOrder,omitempty"`
	Links         []serverLink      `json:"links,omitempty"`
	Version       int               `json:"version"`
	Port          int               `json:"port"`
	Running       bool              `json:"running"`
	Owner         uint64            `json:"owner"`
	Host          string            `json:"host"`
	Folders       []savedFolder     `json:"folders"`
	LegacyPeers   []trustedPeer     `json:"peers,omitempty"`
}

func defaults() settings {
	return settings{Version: settingsVersion, Port: defaultPort}
}
func (c settings) clone() settings {
	c.Access = maps.Clone(c.Access)
	c.Folders = slices.Clone(c.Folders)
	c.Links = slices.Clone(c.Links)
	c.DeviceOrder = slices.Clone(c.DeviceOrder)
	return c
}
func (c settings) changedHost(dev device) bool {
	return c.Host != "" && (c.Owner != dev.Owner || c.Host != dev.ID)
}
func (c settings) folder(id string) int {
	return slices.IndexFunc(c.Folders, func(f savedFolder) bool { return f.ID == id })
}
func overlaps(a, b string) bool {
	a = strings.ToLower(filepath.Clean(a)) + string(filepath.Separator)
	b = strings.ToLower(filepath.Clean(b)) + string(filepath.Separator)
	return strings.HasPrefix(a, b) || strings.HasPrefix(b, a)
}
func (c settings) validate(file string) error {
	bad := errors.New("共享设置不完整或版本不兼容，已阻止自动共享。")
	for id, rule := range c.Access {
		if !validNode(id) || !validAccess(rule) {
			return bad
		}
	}
	if !validWallpaperMode(c.Wallpaper) || !validAlias(c.Alias) || !c.Appearance.valid() || !c.Downloads.valid(file) || !validLinks(c.Links) || len(c.DeviceOrder) > 0 && !validDeviceOrder(c.DeviceOrder, c.Links) || c.Version != settingsVersion || c.Port < 1024 || c.Port > 65535 || len(c.Folders) > maxFolders || len(c.LegacyPeers) > 0 ||
		(c.Owner == 0) != (c.Host == "") || (c.Running && c.Host == "") {
		return bad
	}
	for i, f := range c.Folders {
		if (f.Edit && !f.Upload) || f.ID == "" || f.FileID == "" || c.folder(f.ID) != i || f.Name == "" || !filepath.IsAbs(f.Path) || filepath.Clean(f.Path) != f.Path || filepath.Dir(f.Path) == f.Path {
			return bad
		}
		if c.Downloads.Path != "" && overlaps(f.Path, c.Downloads.Path) {
			return errors.New("共享目录和下载目录不能互相包含，请选择独立的文件夹。")
		}
		if file != "" && overlaps(f.Path, filepath.Dir(file)) {
			return errors.New("此目录包含 TailPool 的设置或位于设置目录中，请选择专用的共享文件夹。")
		}
		for _, prev := range c.Folders[:i] {
			if overlaps(prev.Path, f.Path) || prev.FileID == f.FileID || strings.EqualFold(prev.Name, f.Name) {
				return errors.New("共享文件夹不能重复或互相包含。")
			}
		}
	}
	return nil
}

func readSettings(file string) (settings, error) {
	f, err := os.Open(file)
	if os.IsNotExist(err) {
		return defaults(), nil
	}
	if err != nil {
		return settings{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxSettingsBytes {
		return settings{}, errors.New("设置文件无法读取。")
	}
	d := json.NewDecoder(io.LimitReader(f, maxSettingsBytes+1))
	d.DisallowUnknownFields()
	var cfg settings
	if d.Decode(&cfg) != nil || d.Decode(new(any)) != io.EOF {
		return settings{}, errors.New("设置文件格式异常。")
	}
	// Never widen a v0.3 allowlist to every personal device at login.
	// Keep the selected folders, their IDs, permissions and port. The
	// owner enables sharing under the new access policy once, locally.
	if cfg.Version == 1 {
		cfg.Version = settingsVersion
		cfg.Running = false
		cfg.LegacyPeers = nil
	}
	cfg.LegacyStorage = nil
	return cfg, cfg.validate(file)
}

// Write through a temporary file on the same volume. Publish the in-memory
// change only after the on-disk replacement succeeds.
func writeSettings(file string, cfg settings) error {
	return writePrivate(file, cfg)
}
func writePrivate(file string, cfg any) error {
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil || len(b) > maxSettingsBytes {
		return errors.New("设置过大。")
	}
	dir := filepath.Dir(file)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".settings-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.Write(b); err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp.Name(), file)
}

func (m *manager) saveLocked(next settings) error {
	if err := next.validate(m.file); err != nil {
		return err
	}
	if m.file != "" {
		if err := writeSettings(m.file, next); err != nil {
			return errors.New("无法保存设置，请检查本地磁盘空间和当前用户的写入权限。")
		}
	}
	m.cfg = next
	return nil
}

// Preserve a stable opaque URL even when a process exits or a duplicate
// basename is added later. A new share after removal receives a new ID.
func (m *manager) addFolder(path string, shareNow bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cfg.Running && !shareNow {
		return errors.New("共享已开启，请确认是否立即共享此文件夹。")
	}
	if len(m.cfg.Folders) >= maxFolders {
		return errors.New("最多可以共享 32 个文件夹。")
	}
	roots, err := openShares([]selection{{Path: path}})
	if err != nil {
		return err
	}
	return m.publishLocked(roots[0])
}

// Takes ownership of the checked directory handle, including on failure.
func (m *manager) publishLocked(s share) error {
	next := m.cfg.clone()
	base := s.Name
	for i := 2; slices.ContainsFunc(next.Folders, func(f savedFolder) bool { return strings.EqualFold(f.Name, s.Name) }); i++ {
		s.Name = fmt.Sprintf("%s (%d)", base, i)
	}
	next.Folders = append(next.Folders, savedFolder{Edit: s.Edit, selection: selection{Path: s.source, Upload: s.Upload}, ID: s.ID, Name: s.Name, FileID: s.fileID})
	if err := m.saveLocked(next); err != nil {
		_ = s.dir.Close()
		return err
	}
	if m.sharing != nil {
		remote := m.sharing.remote
		remote.shares = append(remote.shares, s)
	} else {
		_ = s.dir.Close()
	}
	return nil
}

// Re-open by canonical path AND directory identity. A replacement directory
// or a different disk mounted under the same drive letter stays private.
func (c settings) openSaved() library {
	roots := make(library, 0, len(c.Folders))
	for _, f := range c.Folders {
		l, err := openShares([]selection{f.selection})
		if err != nil {
			continue
		}
		s := l[0]
		if !strings.EqualFold(s.source, f.Path) || s.fileID != f.FileID {
			l.close()
			continue
		}
		s.ID, s.Name, s.Edit = f.ID, f.Name, f.Edit
		roots = append(roots, s)
	}
	return roots
}

// Handle identity is the same check used on startup. An unplugged disk or
// a newly created folder with the old name must not look like the saved one.
func folderStamp(path, id string) (int64, bool) {
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || redirect(info) {
		return 0, false
	}
	f, err := os.Open(path)
	if err != nil {
		return 0, false
	}
	defer f.Close()
	current, err := directoryID(f)
	if err != nil || current != id {
		return 0, false
	}
	return info.ModTime().UnixMilli(), true
}
