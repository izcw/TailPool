package main

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

func enoughSpace(w http.ResponseWriter, root *os.Root, bytes int64) bool {
	if n, e := freeSpace(root); e == nil && n < bytes {
		problem(w, 507, "目标磁盘空间不足，未覆盖任何文件。")
		return false
	}
	return true
}

var backupID = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}-(removed|previous)-[a-zA-Z0-9_-]{11}$`)

type backupEntry struct {
	Key      string `json:"key"`
	Parent   string `json:"parent"`
	Name     string `json:"name"`
	Revision string `json:"revision"`
	Folder   bool   `json:"folder"`
	Previous bool   `json:"previous"`
	Size     int64  `json:"size"`
	At       int64  `json:"at"`
	Changed  int64  `json:"changed"`
}

func openRealDir(root *os.Root, name string) (*os.Root, error) {
	info, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if redirect(info) || !info.IsDir() {
		return nil, fs.ErrPermission
	}
	d, err := root.OpenRoot(name)
	if err == nil {
		st, e := d.Stat(".")
		if e != nil || !os.SameFile(st, info) {
			d.Close()
			return nil, fs.ErrPermission
		}
	}
	return d, err
}

func backupAt(root *os.Root, parent, key string) (backupEntry, *os.Root, error) {
	var b backupEntry
	if !backupID.MatchString(key) {
		return b, nil, fs.ErrInvalid
	}
	at, err := time.ParseInLocation("20060102-150405", key[:15], time.Local)
	if err != nil {
		return b, nil, fs.ErrInvalid
	}
	d, err := openRealDir(root, key)
	if err != nil {
		return b, nil, err
	}
	f, err := d.Open(".")
	if err != nil {
		d.Close()
		return b, nil, err
	}
	entries, _ := f.ReadDir(2)
	f.Close()
	if len(entries) != 1 || !component(entries[0].Name()) {
		d.Close()
		return b, nil, fs.ErrInvalid
	}
	name := entries[0].Name()
	st, err := d.Lstat(name)
	if err != nil || redirect(st) || (!st.Mode().IsRegular() && !st.IsDir()) {
		d.Close()
		return b, nil, fs.ErrPermission
	}
	b = backupEntry{key, parent, name, pathRevision(d, name, itemRevision(st)), st.IsDir(), strings.HasPrefix(key[16:], "previous-"), st.Size(), at.UnixMilli(), st.ModTime().UnixMilli()}
	return b, d, nil
}

// Scope ordinary file readers to a single checked snapshot. Never resolve
// preview paths against the live folder, even if a name has been reused.
func (s *share) openBackup(w http.ResponseWriter, r *http.Request) bool {
	q := r.URL.Query()
	path, err := s.resolve(q.Get("parent"), true)
	if err != nil {
		fileProblem(w, err)
		return false
	}
	parent, err := openRealDir(s.dir, path)
	if err != nil {
		fileProblem(w, err)
		return false
	}
	defer parent.Close()
	bin, err := openRealDir(parent, recoveryFolder)
	if err != nil {
		fileProblem(w, err)
		return false
	}
	defer bin.Close()
	b, snapshot, err := backupAt(bin, path, q.Get("backup"))
	if err != nil {
		fileProblem(w, err)
		return false
	}
	rel := q.Get("path")
	if b.Revision == "unavailable" || b.Revision != q.Get("backupRev") || b.Name != q.Get("backupName") ||
		(rel != b.Name && !(b.Folder && strings.HasPrefix(rel, b.Name+"/"))) {
		snapshot.Close()
		problem(w, 409, "回收站内容已变化，请刷新。")
		return false
	}
	s.dir = snapshot
	s.ID = transferIdentity(s.ID, path+"/"+b.Key+"/"+b.Revision)
	s.Edit, s.Upload = false, false
	return true
}

func recoveryPage(ctx context.Context, root *os.Root, from, filter string, deep bool) ([]backupEntry, bool) {
	out := []backupEntry{}
	queue := []string{from}
	budget := 24000
	until := time.Now().Add(3 * time.Second)
	limited := false
	for len(queue) > 0 && ctx.Err() == nil {
		path := queue[0]
		queue = queue[1:]
		if budget <= 0 || len(out) >= 1000 || time.Now().After(until) {
			limited = true
			break
		}
		d, err := openRealDir(root, path)
		if err != nil {
			limited = true
			continue
		}
		trash, e := openRealDir(d, recoveryFolder)
		if e == nil {
			f, e := trash.Open(".")
			if e == nil {
				entries, _ := f.ReadDir(2001)
				f.Close()
				if len(entries) > 2000 {
					limited = true
				}
				for _, item := range entries {
					if ctx.Err() != nil || len(out) >= 1000 || time.Now().After(until) {
						limited = true
						break
					}
					b, dir, e := backupAt(trash, filepath.ToSlash(path), item.Name())
					if e != nil {
						continue
					}
					dir.Close()
					if b.Parent == "." {
						b.Parent = ""
					}
					if filter == "" || filter == b.Name {
						out = append(out, b)
					}
				}
			}
			trash.Close()
		}
		if deep {
			f, e := d.Open(".")
			if e == nil {
				entries, _ := f.ReadDir(budget)
				f.Close()
				budget -= len(entries) + 1
				if budget <= 0 {
					limited = true
				}
				for _, de := range entries {
					if de.IsDir() && component(de.Name()) {
						st, err := d.Lstat(de.Name())
						if err == nil && !redirect(st) {
							queue = append(queue, filepath.Join(path, de.Name()))
						}
					}
				}
			}
		}
		d.Close()
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At > out[j].At })
	return out, limited
}

func readVersion(root *os.Root, name string) (string, string, error) {
	st, e := root.Lstat(name)
	if e != nil {
		return "", "", e
	}
	if !st.Mode().IsRegular() || redirect(st) || st.Size() > textLimit || !textFile(name) {
		return "", "", fs.ErrPermission
	}
	f, e := root.Open(name)
	if e != nil {
		return "", "", e
	}
	defer f.Close()
	b, e := io.ReadAll(io.LimitReader(f, textLimit+1))
	after, err := f.Stat()
	if err != nil || e != nil || !os.SameFile(st, after) || itemRevision(st) != itemRevision(after) || int64(len(b)) != st.Size() || !utf8.Valid(b) || strings.IndexByte(string(b), 0) >= 0 {
		return "", "", fs.ErrInvalid
	}
	return string(b), editTag(st, b), nil
}

func (m *manager) recovery(w http.ResponseWriter, r *http.Request, s share, op string) {
	if !s.Edit || !s.Upload {
		problem(w, 403, "需要读写权限才能访问回收站。")
		return
	}
	q := r.URL.Query()
	path, err := s.resolve(q.Get("path"), true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	if op == "recovery" {
		rows, limited := recoveryPage(r.Context(), s.dir, path, q.Get("name"), q.Get("deep") == "1")
		respond(w, 200, map[string]any{"items": rows, "limited": limited})
		return
	}
	m.mutations.Lock()
	defer m.mutations.Unlock()
	parent, e := openRealDir(s.dir, path)
	if e != nil {
		fileProblem(w, e)
		return
	}
	defer parent.Close()
	bin, e := openRealDir(parent, recoveryFolder)
	if e != nil {
		fileProblem(w, e)
		return
	}
	defer bin.Close()
	b, snapshot, e := backupAt(bin, path, q.Get("key"))
	if e != nil {
		fileProblem(w, e)
		return
	}
	defer snapshot.Close()
	if b.Revision == "unavailable" || b.Revision != q.Get("revision") || b.Name != q.Get("name") {
		problem(w, 409, "备份已变化，请刷新。")
		return
	}
	if op == "version" || q.Get("rollback") == "1" {
		if !b.Previous || b.Folder {
			fileProblem(w, fs.ErrInvalid)
			return
		}
		old, _, err := readVersion(snapshot, b.Name)
		if err != nil {
			fileProblem(w, err)
			return
		}
		current, tag, err := readVersion(parent, b.Name)
		if err != nil {
			fileProblem(w, err)
			return
		}
		if op == "version" {
			respond(w, 200, map[string]string{"before": old, "current": current, "tag": tag})
			return
		}
		if tag != r.Header.Get("If-Match") {
			problem(w, 409, "当前文件已变化，请重新比较。")
			return
		}
		sub := r.Clone(r.Context())
		q.Set("path", filepath.ToSlash(filepath.Join(path, b.Name)))
		sub.URL.RawQuery = q.Encode()
		s.modify(w, sub, true, []byte(old))
		return
	}
	target := b.Name
	if as := q.Get("as"); as != "" {
		if !component(as) {
			fileProblem(w, fs.ErrInvalid)
			return
		}
		target = as
	}
	src, e := snapshot.Open(".")
	if e != nil {
		fileProblem(w, e)
		return
	}
	defer src.Close()
	dst, e := parent.Open(".")
	if e != nil {
		fileProblem(w, e)
		return
	}
	defer dst.Close()
	if r.Context().Err() != nil {
		return
	}
	if !stillDestination(s.dir, path, parent) {
		fileProblem(w, fs.ErrPermission)
		return
	}
	if e = renameExclusive(src, dst, b.Name, target); e != nil {
		if errors.Is(e, fs.ErrExist) {
			problem(w, 409, "已有同名项目，请选择其他名称。")
		} else {
			fileProblem(w, e)
		}
		return
	}
	_ = bin.Remove(b.Key)
	respond(w, 200, map[string]any{"ok": true, "name": target})
}
