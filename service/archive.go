package main

import (
	"archive/zip"
	"context"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"time"
)

// A streamed ZIP needs neither a server-side staging file nor a phone-sized
// in-memory copy. Stop the HTTP response if a source fails midway, instead
// of handing the client a valid-looking but incomplete archive.
func (s *share) archive(w http.ResponseWriter, r *http.Request) {
	folder, err := s.resolve(r.URL.Query().Get("path"), true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	name := s.Name
	if folder != "." {
		name = filepath.Base(folder)
	}
	sub, err := s.dir.OpenRoot(folder)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer sub.Close()
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name + ".zip"}))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if r.Method == "HEAD" {
		return
	}
	archive := zip.NewWriter(w)
	count := 0
	if err := zipFolder(r.Context(), archive, sub, name+"/", 0, &count); err != nil {
		panic(http.ErrAbortHandler)
	}
	if err := archive.Close(); err != nil {
		panic(http.ErrAbortHandler)
	}
}

func zipFolder(ctx context.Context, z *zip.Writer, root *os.Root, prefix string, depth int, count *int) error {
	if depth > 128 || *count > 100000 {
		return fs.ErrInvalid
	}
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err != nil {
		return err
	}
	if _, err := z.CreateHeader(&zip.FileHeader{Name: prefix, Modified: info.ModTime(), Method: zip.Store}); err != nil {
		return err
	}
	for {
		entries, readErr := dir.ReadDir(128)
		for _, entry := range entries {
			if err := ctx.Err(); err != nil {
				return err
			}
			if !component(entry.Name()) {
				continue
			}
			fi, err := root.Lstat(entry.Name())
			if err != nil {
				return err
			}
			if redirect(fi) {
				continue
			}
			name := path.Join(prefix, entry.Name())
			*count++
			if *count > 100000 || len(name) > 60000 {
				return fs.ErrInvalid
			}
			if fi.IsDir() {
				next, err := root.OpenRoot(entry.Name())
				if err != nil {
					return err
				}
				err = zipFolder(ctx, z, next, name+"/", depth+1, count)
				_ = next.Close()
				if err != nil {
					return err
				}
			} else if fi.Mode().IsRegular() {
				if err := zipFile(z, root, entry.Name(), name, fi.ModTime()); err != nil {
					return err
				}
			}
		}
		if readErr == io.EOF {
			return nil
		}
		if readErr != nil {
			return readErr
		}
	}
}
func zipFile(z *zip.Writer, root *os.Root, file, name string, modified time.Time) error {
	f, err := root.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || !st.ModTime().Equal(modified) {
		return fs.ErrInvalid
	}
	dst, err := z.CreateHeader(&zip.FileHeader{Name: name, Modified: modified, Method: zip.Store})
	if err != nil {
		return err
	}
	_, err = io.CopyN(dst, readSnapshot(f, st), st.Size())
	return err
}
