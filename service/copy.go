package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
)

// Copy a single regular file between shares on this device, without routing
// the bytes through the phone. Like a bundle, this job touches multiple roots
// and is cancelled when either share is withdrawn.
func copySharedFile(w http.ResponseWriter, r *http.Request, roots library) {
	var in struct {
		Source  string `json:"source"`
		Path    string `json:"path"`
		Changed int64  `json:"changed"`
		Size    int64  `json:"size"`
	}
	if !bodyJSON(w, r, &in) {
		return
	}
	q := r.URL.Query()
	source, dest := roots.find(in.Source), roots.find(q.Get("share"))
	if source == nil || dest == nil {
		problem(w, 404, "共享目录已变更，请刷新。")
		return
	}
	if !dest.Upload {
		problem(w, 403, "目标目录为只读。")
		return
	}
	name, err := source.resolve(in.Path, false)
	if err != nil {
		fileProblem(w, err)
		return
	}
	folder, err := dest.resolve(q.Get("path"), true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	src, err := source.dir.Open(name)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer src.Close()
	st, err := src.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() != in.Size || st.ModTime().UnixMilli() != in.Changed || staleRevision(r, source.dir, name, st) {
		problem(w, 409, "源文件已变更，请重新复制。")
		return
	}
	if st.Size() > maxUpload {
		problem(w, 413, "单个文件上限为 16 GiB。")
		return
	}
	dir, err := dest.dir.OpenRoot(folder)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer dir.Close()
	if r.Context().Err() != nil {
		return
	}
	if !enoughSpace(w, dir, st.Size()) {
		return
	}
	pending, err := startFile(dir, os.O_WRONLY)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer pending.discard()
	n, err := io.CopyN(downloadWriter{r.Context(), pending.file}, src, st.Size())
	last, e := src.Stat()
	if err != nil || n != st.Size() || e != nil || st.Size() != last.Size() || itemRevision(st) != itemRevision(last) || r.Context().Err() != nil || !stillDestination(dest.dir, folder, dir) {
		problem(w, 409, "复制未完成，请检查源文件和剩余空间。")
		return
	}
	actual, err := pending.publish(r.Context(), filepath.Base(name), true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	respond(w, 201, map[string]any{"name": actual, "size": n})
}
