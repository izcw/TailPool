package main

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"
)

type selection struct {
	Path   string `json:"path"`
	Upload bool   `json:"upload"`
}
type shareInfo struct {
	Edit    bool   `json:"edit"`
	ID      string `json:"id"`
	Name    string `json:"name"`
	Upload  bool   `json:"upload"`
	Changed int64  `json:"changed"`
}
type share struct {
	shareInfo
	dir    *os.Root
	source string
	fileID string
}
type library []share

func (l library) close() {
	for _, s := range l {
		_ = s.dir.Close()
	}
}
func (l library) find(id string) *share {
	for i := range l {
		if l[i].ID == id {
			return &l[i]
		}
	}
	return nil
}

func openShares(request []selection) (library, error) {
	if len(request) == 0 || len(request) > maxFolders {
		return nil, errors.New("请选择 1 至 32 个共享文件夹。")
	}
	var out library
	fail := func(e string) (library, error) { out.close(); return nil, errors.New(e) }
	used := make(map[string]bool)
	for _, sel := range request {
		dir := filepath.Clean(sel.Path)
		if !filepath.IsAbs(sel.Path) || filepath.Dir(dir) == dir || !localVolume(dir) {
			return fail("请选择本机磁盘上的具体文件夹，不能选择整个磁盘、网络位置或相对路径。")
		}
		info, err := os.Lstat(dir)
		if err != nil || !info.IsDir() || redirect(info) {
			return fail("文件夹不可用。请选择可读取的本地文件夹，避免快捷方式、联接和云端占位目录。")
		}
		full, err := filepath.EvalSymlinks(dir)
		if err != nil || !localVolume(full) || filepath.Dir(full) == full {
			return fail("无法确定本地文件夹位置。")
		}
		for _, s := range out {
			if overlaps(s.source, full) {
				return fail("共享文件夹不能重复或互相包含。")
			}
		}
		root, err := os.OpenRoot(full)
		if err != nil {
			return fail("没有权限打开所选文件夹。")
		}
		for _, part := range strings.Split(filepath.ToSlash(full), "/") {
			if strings.EqualFold(part, recoveryFolder) {
				_ = root.Close()
				return fail("不能共享恢复目录。")
			}
		}
		base := filepath.Base(dir)
		name := base
		for i := 2; used[strings.ToLower(name)]; i++ {
			name = fmt.Sprintf("%s (%d)", base, i)
		}
		used[strings.ToLower(name)] = true
		out = append(out, share{shareInfo: shareInfo{ID: randomToken(12), Name: name, Upload: sel.Upload, Changed: info.ModTime().UnixMilli()}, dir: root, source: full})
		f, err := root.Open(".")
		if err != nil {
			return fail("没有权限读取目录内容。")
		}
		id, err := directoryID(f)
		if err != nil || id == "" {
			_ = f.Close()
			return fail("无法核实文件夹标识，请选择其他本地文件夹。")
		}
		out[len(out)-1].fileID = id
		_, err = f.ReadDir(1)
		_ = f.Close()
		if err != nil && !errors.Is(err, io.EOF) {
			return fail("没有权限列出目录内容。")
		}
	}
	return out, nil
}

func component(s string) bool {
	if strings.EqualFold(s, recoveryFolder) || s == "" || s == "." || s == ".." || !utf8.ValidString(s) || strings.ContainsAny(s, "\\/:*?\"<>|") ||
		strings.HasSuffix(s, " ") || strings.HasSuffix(s, ".") || len(utf16.Encode([]rune(s))) > 255 {
		return false
	}
	for _, r := range s {
		if r < 32 {
			return false
		}
	}
	stem, _, _ := strings.Cut(s, ".")
	switch strings.ToUpper(strings.TrimRight(stem, " ")) {
	case "CON", "NUL", "PRN", "AUX", "CLOCK$", "CONIN$", "CONOUT$":
		return false
	}
	stem = strings.ToUpper(strings.TrimRight(stem, " "))
	if strings.HasPrefix(stem, "COM") || strings.HasPrefix(stem, "LPT") {
		if utf8.RuneCountInString(stem) == 4 && strings.Contains("0123456789¹²³", stem[3:]) {
			return false
		}
	}
	return true
}

// Paths on the wire always use "/" and are decoded exactly once by net/url.
// Dot components, alternate data streams, DOS devices and reparse points are
// refused. All I/O is relative to os.Root, including in the event of a rename.
func (s *share) resolve(rel string, wantDir bool) (string, error) {
	if rel == "" && wantDir {
		return ".", nil
	}
	if rel == "" || len(rel) > 16384 || !fs.ValidPath(rel) {
		return "", fs.ErrInvalid
	}
	current := "."
	for part := range strings.SplitSeq(rel, "/") {
		if !component(part) {
			return "", fs.ErrInvalid
		}
		current = filepath.Join(current, part)
		info, err := s.dir.Lstat(current)
		if err != nil {
			return "", err
		}
		if redirect(info) || !(info.IsDir() || info.Mode().IsRegular()) {
			return "", fs.ErrPermission
		}
		if !info.IsDir() && (wantDir || filepath.ToSlash(current) != rel) {
			return "", fs.ErrInvalid
		}
		if info.IsDir() && !wantDir && filepath.ToSlash(current) == rel {
			return "", fs.ErrInvalid
		}
	}
	return current, nil
}
func fileProblem(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		problem(w, 404, "项目已移动或不存在，请刷新。")
	case errors.Is(err, fs.ErrInvalid):
		problem(w, 400, "路径或文件名无效。")
	case errors.Is(err, fs.ErrExist):
		respond(w, 409, map[string]string{"code": "exists", "error": "已有同名项目，请换一个名称。"})
	case errors.Is(err, fs.ErrPermission):
		problem(w, 403, "此项目不可访问，请检查共享权限。")
	default:
		problem(w, 409, "文件被占用或不可访问，请在电脑上检查后重试。")
	}
}

type row struct {
	Live    bool   `json:"live,omitempty"`
	Name    string `json:"name"`
	Folder  bool   `json:"folder"`
	Changed int64  `json:"changed"`
	Size    int64  `json:"size"`
}

func (s *share) list(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	rel := q.Get("path")
	name, err := s.resolve(rel, true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	dir, err := s.dir.Open(name)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer dir.Close()
	query := strings.ToLower(q.Get("q"))
	start, _ := strconv.Atoi(q.Get("offset"))
	order := q.Get("sort")
	compare := func(a, b row) int {
		if a.Folder != b.Folder {
			if a.Folder {
				return -1
			}
			return 1
		}
		if (order == "date" || order == "default") && a.Changed != b.Changed {
			if a.Changed > b.Changed {
				return -1
			}
			return 1
		}
		if order == "size" && a.Size != b.Size {
			if a.Size > b.Size {
				return -1
			}
			return 1
		}
		c := strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
		if c != 0 {
			return c
		}
		return strings.Compare(a.Name, b.Name)
	}
	// Folder artwork needs only the first three direct files in the same
	// order as the full listing. Never walk subdirectories or open a file.
	peek := q.Get("peek") == "1"
	rows := make([]row, 0, 128)
	for {
		batch, err := dir.ReadDir(512)
		if ctxErr := r.Context().Err(); ctxErr != nil {
			return
		}
		for _, e := range batch {
			if (peek && e.IsDir()) || !component(e.Name()) || !strings.Contains(strings.ToLower(e.Name()), query) {
				continue
			}
			info, err := e.Info()
			if err != nil || redirect(info) || (!info.Mode().IsRegular() && !info.IsDir()) {
				continue
			}
			if len(rows) >= 100000 {
				problem(w, 413, "目录太大，请按名称搜索。")
				return
			}
			item := row{Name: e.Name(), Folder: info.IsDir(), Changed: info.ModTime().UnixMilli(), Size: info.Size()}
			if peek {
				if !item.Folder {
					if i, _ := slices.BinarySearchFunc(rows, item, compare); i < 3 {
						rows = slices.Insert(rows, i, item)
						rows = rows[:min(len(rows), 3)]
					}
				}
				continue
			}
			rows = append(rows, item)
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			fileProblem(w, err)
			return
		}
	}
	if peek {
		respond(w, 200, map[string]any{"items": rows})
		return
	}
	slices.SortFunc(rows, compare)
	const pageSize = 200
	if search := q.Get("locate"); search != "" {
		if pos := slices.IndexFunc(rows, func(e row) bool { return e.Name == search }); pos >= 0 {
			start = (pos / pageSize) * pageSize
		}
	}
	start = max(0, min(len(rows), start))
	end := min(len(rows), start+pageSize)
	markLivePhotos(rows, rows[start:end])
	respond(w, 200, map[string]any{"items": rows[start:end], "total": len(rows), "offset": end, "start": start})
}

var media = map[string]string{
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".bmp": "image/bmp",
	".webp": "image/webp", ".avif": "image/avif", ".heic": "image/heic", ".heif": "image/heif", ".hif": "image/heif", ".jpe": "image/jpeg",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
	".avi": "video/x-msvideo", ".mkv": "video/x-matroska", ".3gp": "video/3gpp", ".3g2": "video/3gpp2", ".ogv": "video/ogg",
	".mpg": "video/mpeg", ".mpeg": "video/mpeg", ".m2v": "video/mpeg", ".m2ts": "video/mp2t", ".mts": "video/mp2t", ".f4v": "video/mp4",
	".wmv": "video/x-ms-wmv", ".flv": "video/x-flv", ".vob": "video/mpeg",
	".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg",
	".opus": "audio/ogg", ".oga": "audio/ogg", ".weba": "audio/webm", ".aif": "audio/aiff", ".aiff": "audio/aiff",
	".ac3": "audio/ac3", ".mka": "audio/x-matroska", ".wma": "audio/x-ms-wma", ".amr": "audio/amr", ".alac": "audio/mp4",
}

func (s *share) file(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	name, err := s.resolve(q.Get("path"), false)
	if err != nil {
		fileProblem(w, err)
		return
	}
	f, err := s.dir.Open(name)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		fileProblem(w, fs.ErrPermission)
		return
	}
	// This also protects silent video previews of past transfers.
	if v := q.Get("recorded"); v != "" && v != strconv.FormatInt(info.ModTime().UnixMilli(), 10) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if q.Get("thumb") == "1" || q.Get("preview") == "1" {
		thumbnail(w, r, f, info, thumbKey{share: s.ID, path: name, version: tag(info)})
		return
	}
	typ := media[strings.ToLower(filepath.Ext(name))]
	// Loopback can use a ready viewing copy without waiting for a new
	// decode. A cache miss streams the original to the native JPEG decoder.
	if typ == "image/jpeg" && q.Get("fit") == "1" && q.Get("download") != "1" {
		if id, err := directoryID(f); err == nil && id != "" {
			if b := views.lookup(thumbKey{share: s.ID, path: name, identity: id, version: tag(info)}); b != nil {
				servePicture(w, r, b)
				return
			}
		}
	}
	disposition := "inline"
	if typ == "" || q.Get("download") == "1" {
		typ = "application/octet-stream"
		disposition = "attachment"
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Type", typ)
	h.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": filepath.Base(name)}))
	h.Set("ETag", tag(info))
	// ServeContent streams files and implements HTTP byte ranges for iOS media.
	http.ServeContent(w, r, filepath.Base(name), info.ModTime(), f)
}

const maxUpload int64 = 16 << 30

func (s *share) create(w http.ResponseWriter, r *http.Request, op string) {
	if !s.Upload {
		problem(w, 403, "该共享文件夹为只读。")
		return
	}
	q := r.URL.Query()
	name := q.Get("name")
	if !component(name) {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	dir, err := s.resolve(q.Get("path"), true)
	if err != nil {
		fileProblem(w, err)
		return
	}
	root, err := s.dir.OpenRoot(dir)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer root.Close()
	if r.Context().Err() != nil {
		return
	}
	var fileID string
	if op == "folder" {
		if err := root.Mkdir(name, 0750); err != nil {
			fileProblem(w, err)
			return
		}
	} else {
		if r.ContentLength > maxUpload {
			problem(w, 413, "单次上传上限为 16 GiB。")
			return
		}
		if r.ContentLength < 0 {
			problem(w, 411, "需要文件长度。")
			return
		}
		mode := os.O_WRONLY
		var spec liveUpload
		if op == "upload-live" {
			var ok bool
			spec, ok = liveUploadSpec(r)
			if !ok {
				problem(w, 400, "实况照片的文件名或长度无效。")
				return
			}
			mode = os.O_RDWR
		}
		// Exclusive creation never truncates existing data, including concurrent
		// writes, Windows case variants and short-name aliases.
		file, err := root.OpenFile(name, os.O_CREATE|mode|os.O_EXCL, 0600)
		if err != nil {
			fileProblem(w, err)
			return
		}
		original, _ := file.Stat()
		var n int64
		src := http.MaxBytesReader(w, r.Body, r.ContentLength)
		if op == "upload-live" {
			n, err = spec.write(r.Context(), file, src)
		} else {
			n, err = io.Copy(file, src)
		}
		if err == nil {
			err = file.Sync()
		}
		fileID, _ = directoryID(file)
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		if err != nil || n != r.ContentLength {
			if current, statErr := root.Lstat(name); statErr == nil && original != nil && os.SameFile(original, current) {
				_ = root.Remove(name)
			}
			if errors.Is(err, errLiveUpload) {
				problem(w, 400, "实况照片的图片或动态片段无效。")
				return
			}
			problem(w, 409, "未完整上传，请检查连接和剩余磁盘空间。")
			return
		}
	}
	var changed, size int64
	if st, e := root.Lstat(name); e == nil {
		changed = st.ModTime().UnixMilli()
		if st.Mode().IsRegular() {
			size = st.Size()
		}
	}
	respond(w, 201, map[string]any{"name": path.Base(name), "ok": true, "at": time.Now().UnixMilli(), "changed": changed, "size": size, "identity": transferIdentity(s.ID, fileID)})
}
