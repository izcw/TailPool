package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// One reserved 8.3-compatible name on all systems. Never returned by
// list/search, accepted as a path component, or included in a ZIP.
const recoveryFolder = "PF-TRASH"
const textLimit = 4 << 20

func textFile(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".txt", ".md", ".markdown", ".json", ".xml", ".css", ".html", ".log", ".csv", ".yml", ".yaml", ".swift", ".js", ".ts", ".sh", ".py", ".go", ".ini":
		return true
	}
	return false
}
func tag(info fs.FileInfo) string {
	return fmt.Sprintf(`"%x-%x"`, info.ModTime().UnixNano(), info.Size())
}

func backupFolder(parent *os.Root, action string) (string, error) {
	if err := parent.Mkdir(recoveryFolder, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
		return "", err
	}
	info, err := parent.Lstat(recoveryFolder)
	if err != nil || redirect(info) || !info.IsDir() {
		return "", fs.ErrPermission
	}
	dir := filepath.Join(recoveryFolder, time.Now().Format("20060102-150405")+"-"+action+"-"+randomToken(8))
	if err = parent.Mkdir(dir, 0700); err != nil {
		return "", err
	}
	return dir, nil
}
func writeExclusive(parent *os.Root, name string, data []byte, mode fs.FileMode) error {
	f, err := parent.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode.Perm())
	if err != nil {
		return err
	}
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	return err
}

func (s *share) modify(w http.ResponseWriter, r *http.Request, edit bool, body []byte) {
	if !s.Edit {
		problem(w, 403, "此目录未开启编辑和删除权限。")
		return
	}
	q := r.URL.Query()
	path := q.Get("path")
	if path == "" {
		problem(w, 403, "不能修改共享根目录。")
		return
	}
	name, err := s.resolve(path, !edit && q.Get("folder") == "1")
	if err != nil {
		fileProblem(w, err)
		return
	}
	parent, err := s.dir.OpenRoot(filepath.Dir(name))
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer parent.Close()
	base := filepath.Base(name)
	st, err := parent.Lstat(base)
	if err != nil || redirect(st) {
		fileProblem(w, fs.ErrPermission)
		return
	}
	if !edit {
		modified, e := strconv.ParseInt(q.Get("changed"), 10, 64)
		if e != nil || st.ModTime().UnixMilli() != modified || staleRevision(r, parent, base, st) {
			problem(w, 409, "项目已改变，请先刷新。")
			return
		}
		if r.Context().Err() != nil {
			return
		}
		dir, e := backupFolder(parent, "removed")
		if e == nil && r.Context().Err() == nil {
			now, statErr := parent.Lstat(base)
			if statErr != nil || redirect(now) || !os.SameFile(st, now) || itemRevision(st) != itemRevision(now) {
				problem(w, 409, "项目已改变，请先刷新。")
				return
			}
			e = parent.Rename(base, filepath.Join(dir, base))
		}
		if e != nil {
			fileProblem(w, e)
			return
		}
		if r.Context().Err() == nil {
			result := map[string]any{"ok": true}
			if gone, err := parent.Lstat(filepath.Join(dir, base)); err == nil && os.SameFile(st, gone) {
				result["key"] = filepath.Base(dir)
				result["revision"] = pathRevision(parent, filepath.Join(dir, base), itemRevision(gone))
			}
			respond(w, 200, result)
		}
		return
	}
	if !st.Mode().IsRegular() || !textFile(base) || st.Size() > textLimit {
		problem(w, 415, "仅支持 4 MiB 以内的 UTF-8 文本。")
		return
	}
	if r.Header.Get("If-Match") == "" {
		problem(w, 409, "文件已被其他设备修改，请重新打开。")
		return
	}
	f, e := parent.Open(base)
	if e != nil {
		fileProblem(w, e)
		return
	}
	old, err := io.ReadAll(io.LimitReader(f, textLimit+1))
	_ = f.Close()
	if err != nil || int64(len(old)) != st.Size() {
		problem(w, 409, "文件发生变化，请刷新。")
		return
	}
	if r.Header.Get("If-Match") != editTag(st, old) {
		problem(w, 409, "文件已被其他设备修改，请重新打开。")
		return
	}
	if !utf8.Valid(old) || bytes.IndexByte(old, 0) >= 0 {
		problem(w, 415, "无法安全编辑此文件的编码。")
		return
	}
	if !enoughSpace(w, parent, int64(len(body)+len(old))) {
		return
	}
	dir, err := backupFolder(parent, "previous")
	if err != nil {
		fileProblem(w, err)
		return
	}
	if err = writeExclusive(parent, filepath.Join(dir, base), old, 0600); err != nil {
		fileProblem(w, err)
		return
	}
	tmp := filepath.Join(dir, ".save-"+randomToken(12))
	if err = writeExclusive(parent, tmp, body, st.Mode()); err != nil {
		fileProblem(w, err)
		return
	}
	defer parent.Remove(tmp)
	now, e := parent.Lstat(base)
	if e != nil || !os.SameFile(st, now) || itemRevision(st) != itemRevision(now) || redirect(now) {
		problem(w, 409, "文件发生变化，请刷新。")
		return
	}
	if r.Context().Err() != nil {
		return
	}
	if err = parent.Rename(tmp, base); err != nil {
		fileProblem(w, err)
		return
	}
	result := map[string]any{"ok": true, "size": len(body)}
	if current, statErr := parent.Lstat(base); statErr == nil && current.Mode().IsRegular() {
		result["changed"] = current.ModTime().UnixMilli()
		result["revision"] = pathRevision(parent, base, itemRevision(current))
	}
	respond(w, 200, result)
}
func (m *manager) changeFile(w http.ResponseWriter, r *http.Request, root share, edit bool) {
	if !root.Edit {
		problem(w, 403, "此目录未开启编辑和删除权限。")
		return
	}
	var body []byte
	if edit {
		var err error
		body, err = io.ReadAll(http.MaxBytesReader(w, r.Body, textLimit))
		if err != nil || (r.ContentLength >= 0 && int64(len(body)) != r.ContentLength) || !utf8.Valid(body) || bytes.IndexByte(body, 0) >= 0 {
			problem(w, 400, "请保存 4 MiB 以内的 UTF-8 文本。")
			return
		}
	}
	m.mutations.Lock()
	defer m.mutations.Unlock()
	if r.Context().Err() == nil {
		root.modify(w, r, edit, body)
	}
}
