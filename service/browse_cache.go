package main

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Detect edits in small directories, including in-place file updates that
// don't change the parent timestamp. Bound the cost on very large shares.
func (s share) watch(w http.ResponseWriter, r *http.Request) {
	path, err := s.resolve(r.URL.Query().Get("path"), true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	d, err := s.dir.Open(path)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer d.Close()
	st, err := d.Stat()
	if err != nil {
		fileProblem(w, err)
		return
	}
	items, err := d.ReadDir(257)
	if err != nil && err != io.EOF {
		fileProblem(w, err)
		return
	}
	var rows []row
	if len(items) <= 256 {
		for _, entry := range items {
			if !component(entry.Name()) {
				continue
			}
			if info, e := entry.Info(); e == nil && !redirect(info) {
				rows = append(rows, row{Name: entry.Name(), Revision: itemRevision(info)})
			}
		}
	}
	stamp := itemRevision(st)
	respond(w, 200, map[string]string{"parent": stamp, "stamp": watchStamp(stamp, rows)})
}

// Reuse metadata already read for the listing. The watch and the initial
// listing must produce the same stamp regardless of display sort order.
func watchStamp(parent string, rows []row) string {
	h := sha256.New()
	fmt.Fprint(h, parent)
	if len(rows) <= 256 {
		sorted := slices.Clone(rows)
		slices.SortFunc(sorted, func(a, b row) int { return strings.Compare(a.Name, b.Name) })
		for _, item := range sorted {
			fmt.Fprintf(h, "%q/%s", item.Name, item.Revision)
		}
	}
	return fmt.Sprintf("%x", h.Sum(nil)[:16])
}

type previewDir struct{}

func previewPath(file string) string {
	if file == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(file), "thumbs-v1")
}

var cacheDisk struct {
	sync.Mutex
	writes int
}

func thumbPath(dir string, key thumbKey) string {
	if dir == "" || key.identity == "" {
		return ""
	}
	return filepath.Join(dir, versionForID(fmt.Sprintf("%q", key))+".jpg")
}
func readThumb(file string) []byte {
	if file == "" {
		return nil
	}
	f, err := os.Open(file)
	if err != nil {
		return nil
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.Size() > 256<<10 || time.Since(st.ModTime()) > 7*24*time.Hour {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, 256<<10))
	if err != nil || len(data) < 3 || data[0] != 255 || data[1] != 216 {
		return nil
	}
	return data
}
func saveThumb(file string, data []byte) {
	if file == "" || len(data) == 0 || len(data) > 256<<10 {
		return
	}
	cacheDisk.Lock()
	defer cacheDisk.Unlock()
	dir := filepath.Dir(file)
	if os.MkdirAll(dir, 0700) != nil {
		return
	}
	f, err := os.CreateTemp(dir, ".thumb-*")
	if err != nil {
		return
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if f.Close() != nil || err != nil || os.Rename(f.Name(), file) != nil {
		return
	}
	cacheDisk.writes++
	if cacheDisk.writes%64 != 1 {
		return
	}
	pruneThumbs(dir, 128<<20)
}
func pruneThumbs(dir string, limit int64) {
	if dir == "" {
		return
	}
	items, _ := os.ReadDir(dir)
	var files []os.FileInfo
	for _, d := range items {
		if !strings.HasSuffix(d.Name(), ".jpg") || len(d.Name()) != 36 {
			continue
		}
		if st, err := d.Info(); err == nil && st.Mode().IsRegular() {
			files = append(files, st)
		}
	}
	slices.SortFunc(files, func(a, b os.FileInfo) int { return b.ModTime().Compare(a.ModTime()) })
	var used int64
	for _, f := range files {
		used += f.Size()
		if used > limit || time.Since(f.ModTime()) > 7*24*time.Hour {
			os.Remove(filepath.Join(dir, f.Name()))
		}
	}
}
