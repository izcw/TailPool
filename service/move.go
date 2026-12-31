package main

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// Both shares must allow changes. Open both parents through os.Root and
// require an atomic, no-replace rename. Never emulate a move by deleting
// the original after a separate copy.
func (m *manager) moveItem(w http.ResponseWriter, r *http.Request, root, dest share) {
	if !root.Edit || !root.Upload || !dest.Edit || !dest.Upload {
		problem(w, 403, "此共享未开启移动权限。")
		return
	}
	var in struct {
		Name        string `json:"name"`
		Path        string `json:"path"`
		Destination string `json:"destination"`
		Changed     int64  `json:"changed"`
		Folder      bool   `json:"folder"`
	}
	if !bodyJSON(w, r, &in) {
		return
	}
	if in.Path == "" || in.Folder && root.ID == dest.ID && (in.Destination == in.Path || strings.HasPrefix(in.Destination, in.Path+"/")) {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	m.mutations.Lock()
	defer m.mutations.Unlock()
	src, err := root.resolve(in.Path, in.Folder)
	if err != nil {
		fileProblem(w, err)
		return
	}
	newName := filepath.Base(src)
	if strings.HasSuffix(r.URL.Path, "/rename") {
		if !component(in.Name) || r.URL.Query().Get("revision") == "" {
			fileProblem(w, fs.ErrInvalid)
			return
		}
		newName = in.Name
		in.Destination = filepath.ToSlash(filepath.Dir(src))
		if in.Destination == "." {
			in.Destination = ""
		}
	} else if in.Name != "" {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	dst, err := dest.resolve(in.Destination, true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	parent, err := root.dir.Open(filepath.Dir(src))
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer parent.Close()
	target, err := dest.dir.Open(dst)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer target.Close()
	st, err := root.dir.Lstat(src)
	if err != nil || redirect(st) || st.IsDir() != in.Folder || st.ModTime().UnixMilli() != in.Changed || staleRevision(r, root.dir, src, st) {
		problem(w, 409, "项目已改变，请先刷新。")
		return
	}
	if r.Context().Err() != nil {
		return
	}
	if err = renameExclusive(parent, target, filepath.Base(src), newName); errors.Is(err, syscall.EXDEV) {
		problem(w, 409, "无法跨磁盘分区移动，原项目已保留。可用复制粘贴。")
		return
	} else if err != nil {
		fileProblem(w, err)
		return
	}
	result := map[string]any{"ok": true}
	if moved, e := dest.dir.Lstat(filepath.Join(dst, newName)); e == nil && os.SameFile(st, moved) {
		result["revision"] = pathRevision(dest.dir, filepath.Join(dst, newName), itemRevision(moved))
	}
	respond(w, 200, result)
}
