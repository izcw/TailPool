package main

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// A remote request cannot choose a save location. Only the authenticated
// loopback UI can invoke the native folder chooser and start a local save.
type downloadPrefs struct {
	Path    string `json:"path,omitempty"`
	FileID  string `json:"fileID,omitempty"`
	Flat    bool   `json:"flat,omitempty"`
	Browser bool   `json:"browser,omitempty"`
}

func (d downloadPrefs) valid(file string) bool {
	if d.Path == "" {
		return d.FileID == ""
	}
	return !d.Browser && filepath.IsAbs(d.Path) && filepath.Clean(d.Path) == d.Path && filepath.Dir(d.Path) != d.Path && d.FileID != "" && (file == "" || !overlaps(d.Path, filepath.Dir(file)))
}
func (m *manager) setupDownloads(action string, byServer bool) error {
	var picked downloadPrefs
	switch action {
	case "pick":
		if !m.picking.CompareAndSwap(false, true) {
			return errors.New("文件夹选择窗口已打开。")
		}
		defer m.picking.Store(false)
		path, err := m.browse()
		if err != nil {
			return errors.New("本机目录选择器不可用。")
		}
		if path == "" {
			return nil
		}
		roots, err := openShares([]selection{{Path: path}})
		if err != nil {
			return err
		}
		picked = downloadPrefs{Path: roots[0].source, FileID: roots[0].fileID, Flat: !byServer}
		roots.close()
		if !picked.valid(m.file) {
			return errors.New("请选择一个独立的本地下载目录。")
		}
	case "clear":
		picked = downloadPrefs{Browser: true, Flat: !byServer}
	case "default":
		if m.defaultDownloads == "" {
			return errors.New("系统下载目录不可用，请选择本机文件夹。")
		}
		picked.Flat = !byServer
	case "group":
	default:
		return errors.New("无效的下载设置。")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	next := m.cfg.clone()
	if action == "group" {
		next.Downloads.Flat = !byServer
	} else {
		next.Downloads = picked
	}
	return m.saveLocked(next)
}

// Default downloads are enabled only by a desktop launcher. Resolve and
// pin the directory on the first save, never when rendering settings. Check
// every new component relative to an open root before creating files in it.
func (m *manager) downloadDestination() (downloadPrefs, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d := m.cfg.Downloads
	if d.Path != "" {
		return d, nil
	}
	if d.Browser || m.defaultDownloads == "" {
		return d, errors.New("请先选择下载目录。")
	}
	unavailable := errors.New("系统下载目录不可用，请在设置中选择独立的本机文件夹。")
	dest := filepath.Clean(m.defaultDownloads)
	if !filepath.IsAbs(dest) || filepath.Base(dest) != "TailPool" {
		return d, unavailable
	}
	parent := filepath.Dir(dest)
	base := parent
	if _, err := os.Lstat(parent); errors.Is(err, fs.ErrNotExist) {
		base = filepath.Dir(parent)
	}
	if !localVolume(base) {
		return d, unavailable
	}
	st, err := os.Lstat(base)
	if err != nil || !st.IsDir() || redirect(st) {
		return d, unavailable
	}
	canonical, err := filepath.EvalSymlinks(base)
	if err != nil || !localVolume(canonical) {
		return d, unavailable
	}
	rel, err := filepath.Rel(base, dest)
	if err != nil || !filepath.IsLocal(rel) {
		return d, unavailable
	}
	resolved := filepath.Join(canonical, rel)
	if m.file != "" && overlaps(resolved, filepath.Dir(m.file)) {
		return d, unavailable
	}
	for _, share := range m.cfg.Folders {
		if overlaps(resolved, share.Path) {
			return d, errors.New("系统下载目录与共享文件夹重叠，请在设置中选择独立的下载目录。")
		}
	}
	root, err := os.OpenRoot(canonical)
	if err != nil {
		return d, unavailable
	}
	for _, name := range strings.Split(rel, string(filepath.Separator)) {
		if err = root.Mkdir(name, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
			root.Close()
			return d, unavailable
		}
		info, e := root.Lstat(name)
		if e != nil || !info.IsDir() || redirect(info) {
			root.Close()
			return d, unavailable
		}
		child, e := root.OpenRoot(name)
		root.Close()
		if e != nil {
			return d, unavailable
		}
		root = child
	}
	defer root.Close()
	f, err := root.Open(".")
	if err != nil {
		return d, unavailable
	}
	defer f.Close()
	id, err := directoryID(f)
	if err != nil || id == "" || !localVolume(resolved) {
		return d, unavailable
	}
	d.Path, d.FileID = resolved, id
	next := m.cfg.clone()
	next.Downloads = d
	return d, m.saveLocked(next)
}

func (d downloadPrefs) open(server string, create bool) (*os.Root, error) {
	if d.Path == "" {
		return nil, fs.ErrInvalid
	}
	roots, err := openShares([]selection{{Path: d.Path}})
	if err != nil {
		return nil, err
	}
	folder := roots[0]
	if folder.fileID != d.FileID || folder.source != d.Path {
		roots.close()
		return nil, fs.ErrPermission
	}
	if d.Flat {
		return folder.dir, nil
	}
	defer roots.close()
	if !component(server) || strings.HasPrefix(server, ".") {
		return nil, fs.ErrInvalid
	}
	if create {
		if err = folder.dir.Mkdir(server, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
	}
	st, err := folder.dir.Lstat(server)
	if err != nil || !st.IsDir() || redirect(st) {
		return nil, fs.ErrPermission
	}
	return folder.dir.OpenRoot(server)
}

type downloadSource struct {
	server, name string
	close        func()
	copy         func(io.Writer) error
}

func (m *manager) openDownload(r *http.Request, target string, saved settings) (downloadSource, error) {
	ctx := r.Context()
	q := r.URL.Query()
	rel := q.Get("path")
	folder := q.Get("folder") == "1"
	if rel == "" && !folder || rel != "" && !fs.ValidPath(rel) {
		return downloadSource{}, fs.ErrInvalid
	}
	var src downloadSource
	if target == "local" {
		roots := saved.openSaved()
		if len(roots) != 1 {
			return downloadSource{}, fs.ErrNotExist
		}
		source := roots[0]
		name, err := source.resolve(rel, folder)
		if err != nil {
			roots.close()
			return downloadSource{}, err
		}
		src.server, _ = os.Hostname()
		if dev, e := status(ctx, m.run); e == nil {
			src.server = dev.Name
		}
		if !component(src.server) || strings.HasPrefix(src.server, ".") {
			src.server = "TailPool"
		}
		src.name = path.Base(rel)
		if rel == "" {
			src.name = source.Name
		}
		src.close = roots.close
		if folder {
			prefix := src.name
			src.name += ".zip"
			src.copy = func(dst io.Writer) error {
				dir, e := source.dir.OpenRoot(name)
				if e != nil {
					return e
				}
				defer dir.Close()
				a := zip.NewWriter(dst)
				count := 0
				if e = zipFolder(ctx, a, dir, prefix+"/", 0, &count); e != nil {
					return e
				}
				return a.Close()
			}
		} else {
			src.copy = func(dst io.Writer) error {
				f, e := source.dir.Open(name)
				if e != nil {
					return e
				}
				defer f.Close()
				st, e := f.Stat()
				if e != nil || !st.Mode().IsRegular() {
					return fs.ErrInvalid
				}
				n, e := io.Copy(dst, f)
				if e == nil && n != st.Size() {
					return io.ErrUnexpectedEOF
				}
				return e
			}
		}
		return src, nil
	}
	peer, client, err := m.linkedTarget(ctx, target)
	if err != nil {
		return src, err
	}
	src.server = peer.Name
	if !component(src.server) || strings.HasPrefix(src.server, ".") {
		src.server = peer.Address
	}
	op := "file"
	if folder {
		op = "archive"
	}
	query := url.Values{"path": {rel}, "share": {q.Get("share")}, "download": {"1"}}
	req, err := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("http://%s:%d/api/%s?%s", peer.Address, peer.Port, op, query.Encode()), nil)
	if err != nil {
		return src, err
	}
	req.Header.Set("X-PrivateFiles", "1")
	response, err := client.Do(req)
	if err != nil {
		return src, err
	}
	disposition, params, err := mime.ParseMediaType(response.Header.Get("Content-Disposition"))
	src.name = params["filename"]
	expected := path.Base(rel)
	if folder {
		expected += ".zip"
	}
	if response.StatusCode != 200 || err != nil || disposition != "attachment" || !component(src.name) ||
		(rel != "" && src.name != expected) || (folder && !strings.HasSuffix(src.name, ".zip")) {
		response.Body.Close()
		return src, fs.ErrInvalid
	}
	src.close = func() { _ = response.Body.Close() }
	src.copy = func(dst io.Writer) error { _, e := io.Copy(dst, response.Body); return e }
	return src, nil
}

type downloadWriter struct {
	ctx  context.Context
	file *os.File
}

func (d downloadWriter) Write(b []byte) (int, error) {
	if err := d.ctx.Err(); err != nil {
		return 0, err
	}
	return d.file.Write(b)
}
func freshFile(dest *os.Root, original string) (*os.File, string, error) {
	var err error
	// Claim a fresh name before writing. A name collision must never
	// truncate a local file, even between two simultaneous requests.
	var f *os.File
	name := original
	for n := 1; n <= 1000; n++ {
		if n > 1 {
			suffix := filepath.Ext(original)
			if suffix == original {
				suffix = ""
			}
			name = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(original, suffix), n, suffix)
			if !component(name) {
				err = fs.ErrInvalid
				break
			}
		}
		f, err = dest.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if !errors.Is(err, fs.ErrExist) {
			break
		}
	}

	return f, name, err
}

func (m *manager) saveDownload(w http.ResponseWriter, r *http.Request, target string, saved settings) {
	src, err := m.openDownload(r, target, saved)
	if err != nil {
		problem(w, 409, "无法读取源文件，请检查共享。")
		return
	}
	defer src.close()
	if !component(src.name) {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	d, err := m.downloadDestination()
	if err != nil {
		problem(w, 409, err.Error())
		return
	}
	dest, err := d.open(src.server, true)
	if err != nil {
		problem(w, 409, "下载目录已变化或不可用，请重新选择。")
		return
	}
	defer dest.Close()
	f, name, err := freshFile(dest, src.name)
	if err != nil {
		fileProblem(w, err)
		return
	}
	original, _ := f.Stat()
	err = src.copy(downloadWriter{r.Context(), f})
	if err == nil {
		err = f.Sync()
	}
	fileID, _ := directoryID(f)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil || r.Context().Err() != nil {
		if st, e := dest.Lstat(name); e == nil && original != nil && os.SameFile(original, st) {
			_ = dest.Remove(name)
		}
		problem(w, 409, "下载中断，请检查磁盘空间和连接。")
		return
	}
	server := src.server
	if d.Flat {
		server = ""
	}
	ref := savedDownload{token: randomToken(18), folder: d, server: server, name: name, fileID: fileID}
	m.mu.Lock()
	m.downloads = append([]savedDownload{ref}, m.downloads[:min(99, len(m.downloads))]...)
	m.mu.Unlock()
	respond(w, 200, map[string]string{"name": name, "token": ref.token, "subfolder": server})
}

// A browser may only reveal a download saved by this instance. The endpoint
// accepts an opaque token, never a path, URL or OS command from the client.
type savedDownload struct {
	folder                      downloadPrefs
	token, server, name, fileID string
}

func (m *manager) openSavedDownload(token string) (*os.File, string, error) {
	budget := 0
	return m.verifyDownload(token, &budget)
}
func (m *manager) verifyDownload(token string, budget *int) (*os.File, string, error) {
	var ref savedDownload
	m.mu.Lock()
	d := m.cfg.Downloads
	for _, entry := range m.downloads {
		if entry.token == token {
			ref = entry
			break
		}
	}
	m.mu.Unlock()
	missing := errors.New("本机文件已移动，或下载目录已变化。")
	if token == "" || ref.fileID == "" || ref.folder.FileID != d.FileID || ref.folder.Path != d.Path || !component(ref.name) {
		return nil, "", missing
	}
	dir, err := ref.folder.open(ref.server, false)
	if err != nil {
		return nil, "", missing
	}
	defer dir.Close()
	st, err := dir.Lstat(ref.name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, "", missingEntry(dir, "", ref.fileID, budget)
	}
	if err != nil || !st.Mode().IsRegular() || redirect(st) {
		return nil, "", missing
	}
	f, err := dir.Open(ref.name)
	if err != nil {
		return nil, "", missing
	}
	id, err := directoryID(f)
	if err != nil {
		_ = f.Close()
		return nil, "", missing
	}
	if id != ref.fileID {
		_ = f.Close()
		return nil, "", errReplaced
	}
	return f, filepath.Join(d.Path, ref.server, ref.name), nil
}

// Only a small, freshly validated preview of the actual downloaded copy.
// Do not contact the source device or expose a local file-reading endpoint.
func (m *manager) downloadedThumbnail(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")
	f, path, err := m.openSavedDownload(token)
	if err != nil {
		w.WriteHeader(204)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		w.WriteHeader(204)
		return
	}
	thumbnail(w, r, f, info, thumbKey{share: "download:" + token, path: filepath.Base(path), version: tag(info)})
}

func (m *manager) revealDownload(token string) error {
	f, file, err := m.openSavedDownload(token)
	if err != nil {
		return err
	}
	defer f.Close()
	reveal := m.reveal
	if reveal == nil {
		reveal = revealFile
	}
	if reveal(file) != nil {
		return errors.New("无法打开系统文件管理器。")
	}
	return nil
}
