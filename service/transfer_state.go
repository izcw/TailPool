package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
)

type transferQuery struct {
	Share    string `json:"share,omitempty"`
	Path     string `json:"path,omitempty"`
	Folder   bool   `json:"folder,omitempty"`
	Token    string `json:"token,omitempty"`
	Changed  int64  `json:"changed,omitempty"`
	Size     *int64 `json:"size,omitempty"`
	Identity string `json:"identity,omitempty"`
}

const (
	present     = "present"
	deleted     = "deleted"
	moved       = "moved"
	replaced    = "replaced"
	changedFile = "changed"
	unavailable = "unavailable"
)

var (
	errDeleted  = errors.New("文件已从原位置删除。")
	errMoved    = errors.New("文件已改名或移动。")
	errReplaced = errors.New("原位置已有其他文件。")
)

// Return an opaque, per-share comparison value instead of exposing a
// volume serial number or inode in a transfer response.
func transferIdentity(share, id string) string {
	if id == "" || share == "" {
		return id
	}
	sum := sha256.Sum256([]byte(share + "\x00" + id))
	return hex.EncodeToString(sum[:16])
}

// A missing entry is conclusive only after the original folder is verified.
// Look for renames within the same folder without following links, descending
// into subdirectories or inspecting the reserved recovery directory.
func missingEntry(dir *os.Root, share, identity string, budget *int) error {
	if identity == "" || *budget <= 0 {
		return errDeleted
	}
	file, err := dir.Open(".")
	if err != nil {
		return fs.ErrPermission
	}
	defer file.Close()
	entries, _ := file.ReadDir(min(*budget, 256))
	*budget -= len(entries)
	for _, e := range entries {
		if !component(e.Name()) || e.IsDir() {
			continue
		}
		st, err := e.Info()
		if err != nil || !st.Mode().IsRegular() || redirect(st) {
			continue
		}
		f, err := dir.Open(e.Name())
		if err != nil {
			continue
		}
		current, err := directoryID(f)
		_ = f.Close()
		if err == nil && identity == transferIdentity(share, current) {
			return errMoved
		}
	}
	return errDeleted
}

func fileState(err error) string {
	switch {
	case err == nil:
		return present
	case errors.Is(err, errDeleted):
		return deleted
	case errors.Is(err, errMoved):
		return moved
	case errors.Is(err, errReplaced):
		return replaced
	default:
		return unavailable
	}
}
func (s *share) transferState(q transferQuery, budget *int) string {
	if q.Path == "" && q.Folder {
		return present
	}
	if !fs.ValidPath(q.Path) || len(q.Path) > 16384 || !component(path.Base(q.Path)) {
		return unavailable
	}
	parent := path.Dir(q.Path)
	if parent == "." {
		parent = ""
	}
	resolved, err := s.resolve(parent, true)
	if errors.Is(err, fs.ErrNotExist) {
		return deleted
	}
	if err != nil {
		return unavailable
	}
	dir, err := s.dir.OpenRoot(resolved)
	if err != nil {
		return unavailable
	}
	defer dir.Close()
	base := filepath.Base(q.Path)
	st, err := dir.Lstat(base)
	if errors.Is(err, fs.ErrNotExist) {
		return fileState(missingEntry(dir, s.ID, q.Identity, budget))
	}
	if err != nil || redirect(st) || !st.IsDir() && !st.Mode().IsRegular() {
		return unavailable
	}
	if st.IsDir() != q.Folder {
		return replaced
	}
	if !q.Folder && q.Identity != "" {
		file, err := dir.Open(base)
		if err != nil {
			return unavailable
		}
		id, err := directoryID(file)
		_ = file.Close()
		if err != nil {
			return unavailable
		}
		if transferIdentity(s.ID, id) != q.Identity {
			return replaced
		}
	}
	if !q.Folder && ((q.Changed != 0 && st.ModTime().UnixMilli() != q.Changed) || (q.Size != nil && st.Size() != *q.Size)) {
		return changedFile
	}
	return present
}

// Batch by server. No caller-supplied absolute paths, metadata or file data
// are returned. Local download references are never accepted via Tailscale.
func (m *manager) transferStates(w http.ResponseWriter, r *http.Request, roots library, local bool) {
	var body struct {
		Items []transferQuery `json:"items"`
	}
	if !bodyJSON(w, r, &body) {
		return
	}
	if len(body.Items) > 100 {
		problem(w, 400, "一次最多检查 100 条记录。")
		return
	}
	if local {
		// Checking saved copies alone must not touch unrelated disks.
		requested := make(map[string]bool)
		for _, q := range body.Items {
			if q.Token == "" && q.Share != "" {
				requested[q.Share] = true
			}
		}
		var selected settings
		m.mu.Lock()
		for _, folder := range m.cfg.Folders {
			if requested[folder.ID] {
				selected.Folders = append(selected.Folders, folder)
			}
		}
		m.mu.Unlock()
		roots = selected.openSaved()
		defer roots.close()
	}
	result := make([]string, len(body.Items))
	budget := 256
	for i, q := range body.Items {
		if r.Context().Err() != nil {
			return
		}
		state := unavailable
		if q.Token != "" {
			if local {
				f, _, err := m.verifyDownload(q.Token, &budget)
				if f != nil {
					_ = f.Close()
				}
				state = fileState(err)
			}
		} else if s := roots.find(q.Share); s != nil {
			state = s.transferState(q, &budget)
		}
		result[i] = state
	}
	if r.Context().Err() == nil {
		respond(w, 200, result)
	}
}
