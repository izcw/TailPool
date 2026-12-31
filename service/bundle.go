package main

import (
	"archive/zip"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"strings"
)

// A selection is one streaming ZIP, including for remote browsers with no
// file-system picker. Each entry is a type plus a verified share ID and path.
// A shared prefix shortens requests for many items in the same directory.
type bundleEntry struct {
	root       *share
	file, name string
	folder     bool
}

func bundleEntries(roots library, raw string) ([]bundleEntry, error) {
	if len(raw) > 19<<10 {
		return nil, fs.ErrInvalid
	}
	q, err := url.ParseQuery(raw)
	if err != nil || len(q["entry"]) == 0 || len(q["entry"]) > 1000 || len(q["prefix"]) > 1 {
		return nil, fs.ErrInvalid
	}
	prefix := q.Get("prefix")
	if prefix != "" && !strings.HasSuffix(prefix, "/") {
		return nil, fs.ErrInvalid
	}
	selected := make(map[string]bool)
	var entries []bundleEntry
	for _, v := range q["entry"] {
		if len(v) < 2 || v[0] != 'f' && v[0] != 'd' {
			return nil, fs.ErrInvalid
		}
		id, rel, ok := strings.Cut(prefix+v[1:], "/")
		root := roots.find(id)
		if !ok || root == nil || !component(root.Name) {
			return nil, fs.ErrInvalid
		}
		folder := v[0] == 'd'
		file, err := root.resolve(rel, folder)
		if err != nil {
			return nil, err
		}
		name := path.Join(root.Name, rel)
		if !fs.ValidPath(name) || selected[name] {
			return nil, fs.ErrInvalid
		}
		selected[name] = true
		entries = append(entries, bundleEntry{root, file, name, folder})
	}
	// A selected folder already includes its descendants. Preserve relative
	// paths when items belong to different shares or subdirectories.
	out := entries[:0]
	for _, entry := range entries {
		parent := path.Dir(entry.name)
		for parent != "." && !selected[parent] {
			parent = path.Dir(parent)
		}
		if parent == "." {
			out = append(out, entry)
		}
	}
	parent := path.Dir(out[0].name)
	for _, entry := range out[1:] {
		if parent != path.Dir(entry.name) {
			parent = "."
			break
		}
	}
	if parent != "." {
		for i := range out {
			out[i].name = path.Base(out[i].name)
		}
	}
	return out, nil
}

func bundle(w http.ResponseWriter, r *http.Request, roots library) {
	entries, err := bundleEntries(roots, r.URL.RawQuery)
	if err != nil {
		fileProblem(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="TailPool.zip"`)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if r.Method == "HEAD" {
		return
	}
	z := zip.NewWriter(w)
	count := len(entries)
	for _, entry := range entries {
		if r.Context().Err() != nil {
			return
		}
		if entry.folder {
			sub, e := entry.root.dir.OpenRoot(entry.file)
			if e != nil {
				panic(http.ErrAbortHandler)
			}
			err = zipFolder(r.Context(), z, sub, entry.name+"/", 0, &count)
			_ = sub.Close()
		} else {
			st, e := entry.root.dir.Lstat(entry.file)
			if e != nil || !st.Mode().IsRegular() || redirect(st) {
				panic(http.ErrAbortHandler)
			}
			err = zipFile(z, entry.root.dir, entry.file, entry.name, st.ModTime())
		}
		if err != nil {
			panic(http.ErrAbortHandler)
		}
	}
	if z.Close() != nil {
		panic(http.ErrAbortHandler)
	}
}
