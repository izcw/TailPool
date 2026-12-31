package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func (c settings) insideShare(path string) bool {
	for _, f := range c.Folders {
		if within(path, f.Path) {
			return true
		}
	}
	return false
}

// Only a deliberate start can serve a new, empty library. Disconnected
// disks with saved shares still suspend the listener.
func (c settings) firstShareReady() bool { return len(c.Folders) == 0 }

type shareChoice struct {
	Storage   string `json:"storage"`
	Path      string `json:"path"`
	Version   string `json:"version"`
	NewFolder string `json:"newFolder"`
	// Only the local control API can use the native directory chooser.
	Local string `json:"local"`
}

var errStorage = errors.New("磁盘或文件夹不可用，请返回并重新选择。")
var errNewFolder = errors.New("无法新建文件夹，请检查名称、写入权限或是否已存在同名项目。")

func directoryVersion(dir *os.Root) string {
	f, err := dir.Open(".")
	if err != nil {
		return ""
	}
	defer f.Close()
	id, err := directoryID(f)
	if err != nil || id == "" {
		return ""
	}
	return versionForID(id)
}
func versionForID(id string) string {
	hash := sha256.Sum256([]byte(id))
	return hex.EncodeToString(hash[:16])
}

func (m *manager) shareFolder(w http.ResponseWriter, r *http.Request, s *sharedServer) {
	if r.Method == "POST" {
		var input shareChoice
		if !bodyJSON(w, r, &input) {
			return
		}
		result, err := m.createShare(input, s)
		if err != nil {
			problem(w, 409, err.Error())
			return
		}
		respond(w, 201, result)
		return
	}
	if r.Method != "GET" {
		problem(w, 405, "请求方式无效。")
		return
	}
	m.mu.Lock()
	access := m.diskAccessLocked()
	active := !m.closed && (s == nil || s.live())
	m.mu.Unlock()
	if !active {
		problem(w, 409, "共享已停止。")
		return
	}
	q := r.URL.Query()
	drives := m.drives()
	if !q.Has("storage") {
		drives = slices.DeleteFunc(drives, func(d diskRoot) bool { return access.excluded(d.path) })
		respond(w, 200, fields{"locations": drives})
		return
	}
	dir, path, err := access.storageDir(shareChoice{Storage: q.Get("storage"), Path: q.Get("path")}, false, drives)
	if err != nil {
		problem(w, 409, err.Error())
		return
	}
	defer dir.Close()
	version := directoryVersion(dir)
	f, err := dir.Open(".")
	if err != nil || version == "" {
		if f != nil {
			_ = f.Close()
		}
		problem(w, 409, errStorage.Error())
		return
	}
	defer f.Close()
	// Bound the work and response size even for very large collections.
	dirs := make([]string, 0)
	for count := 0; ; {
		batch, e := f.ReadDir(128)
		for _, d := range batch {
			count++
			full := filepath.Join(path, d.Name())
			if !d.IsDir() || !diskComponent(d.Name()) || access.excluded(full) {
				continue
			}
			info, err := d.Info()
			if err == nil && !redirect(info) && !privateDirectory(full, info) {
				dirs = append(dirs, d.Name())
			}
		}
		if e == io.EOF {
			break
		}
		if e != nil || r.Context().Err() != nil {
			problem(w, 409, errStorage.Error())
			return
		}
		if count >= 100000 || len(dirs) > 4096 {
			problem(w, 409, "此目录项目过多，请返回上一级选择其他文件夹。")
			return
		}
	}
	slices.Sort(dirs)
	respond(w, 200, fields{"folders": dirs, "version": version, "canShare": q.Get("path") != "" && access.canShare(path)})
}

func (m *manager) createShare(input shareChoice, s *sharedServer) (shareInfo, error) {
	var drives []diskRoot
	if input.Local == "" {
		drives = m.drives()
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || (s != nil && !s.live()) {
		return shareInfo{}, errors.New("共享已停止。")
	}
	if len(m.cfg.Folders) >= maxFolders {
		return shareInfo{}, errors.New("最多可以共享 32 个文件夹。")
	}
	if input.Local == "" && input.Path == "" && input.NewFolder == "" {
		return shareInfo{}, errors.New("请选择子文件夹或新建文件夹。")
	}
	access := m.diskAccessLocked()
	dir, path, err := access.storageDir(input, s == nil, drives)
	if err != nil {
		return shareInfo{}, err
	}
	defer dir.Close()
	version := directoryVersion(dir)
	if version == "" || (input.Local == "" && version != input.Version) {
		return shareInfo{}, errStorage
	}
	name := input.NewFolder
	if name == "" && !access.canShare(path) {
		return shareInfo{}, errChooseSubfolder
	}
	if name != "" {
		if !diskComponent(name) || privateDirectory(name, nil) || strings.TrimSpace(name) != name {
			return shareInfo{}, errNewFolder
		}
		path = filepath.Join(path, name)
		if !access.canShare(path) {
			return shareInfo{}, errStorage
		}
		if err = dir.Mkdir(name, 0700); err != nil {
			return shareInfo{}, errNewFolder
		}
		var newDir *os.Root
		newDir, err = dir.OpenRoot(name)
		if err != nil {
			return shareInfo{}, errStorage
		}
		version = directoryVersion(newDir)
		defer newDir.Close()
		// Never remove a populated directory or a replacement on a failed save.
		defer func() {
			if err == nil || version == "" {
				return
			}
			if child, e := dir.OpenRoot(name); e == nil {
				unchanged := directoryVersion(child) == version
				_ = child.Close()
				if unchanged {
					_ = dir.Remove(name)
				}
			}
		}()
	}
	roots, err := openShares([]selection{{Path: path, Upload: name != ""}})
	if err != nil {
		return shareInfo{}, err
	}
	d := roots[0]
	if versionForID(d.fileID) != version || !strings.EqualFold(d.source, path) {
		roots.close()
		err = errStorage
		return shareInfo{}, err
	}
	d.Edit = name != ""
	err = m.publishLocked(d)
	if err != nil {
		return shareInfo{}, err
	}
	d.Name = m.cfg.Folders[len(m.cfg.Folders)-1].Name
	return d.shareInfo, nil
}
