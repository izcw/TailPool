package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

// Keep a bounded sorted snapshot for continuation requests only. The first
// page, a manual refresh and a new search always read from disk. Every page
// still goes through authorization, root resolution and directory checks.
type sortedPage struct {
	token, key string
	until      time.Time
	rows       []row
}

var listings struct {
	sync.Mutex
	entries []sortedPage
}

func pageKey(d *os.File, root, query, order string) string {
	st, err := d.Stat()
	if err != nil {
		return ""
	}
	id, err := directoryID(d)
	if err != nil || id == "" {
		return ""
	}
	return versionForID(fmt.Sprintf("%q:%q:%q:%q:%q", id, itemRevision(st), root, query, order))
}
func rememberPage(key string, rows []row) string {
	if len(rows) <= 200 || key == "" {
		return ""
	}
	token := randomToken(16)
	listings.Lock()
	defer listings.Unlock()
	count := len(rows)
	next := []sortedPage{{token, key, time.Now().Add(time.Minute), rows}}
	for _, prev := range listings.entries {
		if prev.key != key && time.Now().Before(prev.until) && count+len(prev.rows) <= 100000 && len(next) < 12 {
			next = append(next, prev)
			count += len(prev.rows)
		}
	}
	listings.entries = next
	return token
}
func findPage(key, token string) []row {
	if token == "" || key == "" {
		return nil
	}
	listings.Lock()
	defer listings.Unlock()
	for _, p := range listings.entries {
		if p.key == key && p.token == token && time.Now().Before(p.until) {
			return p.rows
		}
	}
	return nil
}
func (s share) page(w http.ResponseWriter, name string, rows []row, start int, token string, verify bool, stamp, baseline string) bool {
	start = max(0, min(len(rows), start))
	end := min(len(rows), start+200)
	items := slices.Clone(rows[start:end])
	for i := range items {
		path := filepath.Join(name, items[i].Name)
		if verify {
			info, e := s.dir.Lstat(path)
			if e != nil || redirect(info) || itemRevision(info) != items[i].Revision {
				return false
			}
		}
		items[i].Revision = pathRevision(s.dir, path, items[i].Revision)
	}
	respond(w, 200, map[string]any{"items": items, "total": len(rows), "offset": end, "start": start, "snapshot": token, "stamp": stamp, "watch": baseline})
	return true
}
