package main

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"path"
	"slices"
	"strings"
	"time"
)

// The home screen is populated from real directory entries. This is a
// bounded, shallow sample, not a persistent index of the user's disk.
type recentItem struct {
	row
	Share  string `json:"share"`
	Parent string `json:"parent"`
}
type recentPage struct {
	Items   []recentItem `json:"items"`
	Limited bool         `json:"limited"`
}
type candidate struct {
	root  share
	path  string
	depth int
}

func recentFiles(ctx context.Context, roots library, query string) recentPage {
	const (
		perPage  = 100
		maxDepth = 5
		budget   = 14000
		maxDirs  = 720
	)
	result := recentPage{Items: make([]recentItem, 0, perPage)}
	query = strings.ToLower(strings.TrimSpace(query))
	queue := make([]candidate, 0, maxDirs)
	for _, root := range roots {
		queue = append(queue, candidate{root, "", 0})
	}
	remain := budget
	deadline := time.Now().Add(2200 * time.Millisecond)
	order := func(a, b recentItem) int {
		if a.Changed > b.Changed {
			return -1
		}
		if a.Changed < b.Changed {
			return 1
		}
		if c := strings.Compare(a.Name, b.Name); c != 0 {
			return c
		}
		return strings.Compare(a.Parent, b.Parent)
	}
	for j := 0; j < len(queue); j++ {
		if ctx.Err() != nil || remain <= 0 || time.Now().After(deadline) {
			result.Limited = true
			break
		}
		d := queue[j]
		name, err := d.root.resolve(d.path, true)
		if err != nil {
			continue
		}
		folder, err := d.root.dir.Open(name)
		if err != nil {
			continue
		}
		// Give each of the original roots a share of the work, even if the
		// first one contains hundreds of thousands of entries.
		limit := remain
		if j < len(roots) {
			limit = remain / (len(roots) - j)
		}
		for limit > 0 && ctx.Err() == nil && time.Now().Before(deadline) {
			entries, readErr := folder.ReadDir(min(128, limit))
			for _, e := range entries {
				remain--
				limit--
				if ctx.Err() != nil {
					break
				}
				if !component(e.Name()) {
					continue
				}
				info, err := e.Info()
				if err != nil || redirect(info) {
					continue
				}
				if info.IsDir() {
					if d.depth >= maxDepth || len(queue) >= maxDirs {
						result.Limited = true
						continue
					}
					queue = append(queue, candidate{d.root, path.Join(d.path, e.Name()), d.depth + 1})
				} else if info.Mode().IsRegular() && (query == "" || strings.Contains(strings.ToLower(e.Name()), query)) {
					item := recentItem{row{Revision: itemRevision(info), Name: e.Name(), Changed: info.ModTime().UnixMilli(), Size: info.Size()}, d.root.ID, d.path}
					at, _ := slices.BinarySearchFunc(result.Items, item, order)
					if at < perPage {
						if len(result.Items) == perPage {
							result.Items = result.Items[:perPage-1]
						}
						result.Items = slices.Insert(result.Items, at, item)
					}
				}
			}
			if readErr != nil || len(entries) == 0 {
				if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, fs.ErrNotExist) {
					result.Limited = true
				}
				break
			}
		}
		_ = folder.Close()
		if limit <= 0 || time.Now().After(deadline) {
			result.Limited = true
		}
	}
	for i := range result.Items {
		item := &result.Items[i]
		if root := roots.find(item.Share); root != nil {
			item.Revision = pathRevision(root.dir, path.Join(item.Parent, item.Name), item.Revision)
		}
	}
	return result
}

// A desktop request and an authenticated browser use the exact same filesystem
// handlers, including permissions, blocked filenames and os.Root checks.
func (m *manager) serveFiles(w http.ResponseWriter, r *http.Request, op string, root share, roots library, remote *sharedServer) {
	read := r.Method == "GET" || r.Method == "HEAD"
	if r.URL.Query().Has("backup") {
		if !read || !root.Edit || !root.Upload || (op != "list" && op != "file" && op != "motion" && op != "metadata" && op != "archive") {
			problem(w, 403, "没有回收站预览权限。")
			return
		}
		if !root.openBackup(w, r) {
			return
		}
		defer root.dir.Close()
	}
	switch {
	case (op == "recovery" || op == "version") && read || op == "restore" && r.Method == "POST":
		m.recovery(w, r, root, op)
	case op == "rename" && r.Method == "POST":
		m.moveItem(w, r, root, root)
	case op == "recent" && read:
		page := recentFiles(r.Context(), roots, r.URL.Query().Get("q"))
		if r.Context().Err() == nil {
			respond(w, 200, page)
		}
	case op == "watch" && read:
		root.watch(w, r)
	case op == "list" && read:
		root.list(w, r)
	case op == "bundle" && read:
		bundle(w, r, roots)
	case op == "archive" && read:
		root.archive(w, r)
	case op == "metadata" && read:
		root.metadata(w, r)
	case op == "motion" && read:
		root.motion(w, r)
	case op == "file" && read:
		m.mu.Lock()
		disk := m.cfg.CacheThumbs
		m.mu.Unlock()
		if disk {
			r = r.WithContext(context.WithValue(r.Context(), previewDir{}, previewPath(m.file)))
		}
		root.file(w, r)
	case (op == "edit" || op == "trash") && r.Method == "POST":
		m.changeFile(w, r, root, op == "edit")
	case op == "copy" && r.Method == "POST":
		copySharedFile(w, r, roots)
	case op == "move" && r.Method == "POST":
		m.moveItem(w, r, root, root)
	case op == "move-between" && r.Method == "POST":
		// Distinct endpoint so older servers cannot treat a cross-share paste as
		// a move into the same relative path on the source share.
		q := r.URL.Query()
		from, to := roots.find(q.Get("share")), roots.find(q.Get("to"))
		if from == nil || to == nil {
			problem(w, 404, "共享目录已变更，请刷新。")
			return
		}
		m.moveItem(w, r, *from, *to)
	case op == "transfer" && r.Method == "POST":
		m.sendToPeer(w, r, root, remote)
	case (op == "upload" || op == "upload-live" || op == "folder") && r.Method == "POST":
		root.create(w, r, op)
	default:
		problem(w, 404, "没有此操作。")
	}
}
