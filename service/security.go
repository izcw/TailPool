package main

import (
	"context"
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

var releaseVersion = "0.6.5"

var stableTag = regexp.MustCompile(`^v?[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$`)

func checkUpdate(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/izcw/TailPool/releases/latest", nil)
	req.Header.Set("User-Agent", "TailPool/"+releaseVersion)
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err == nil {
		defer res.Body.Close()
		var info struct {
			Tag               string `json:"tag_name"`
			Draft, Prerelease bool
		}
		if res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&info) == nil && stableTag.MatchString(info.Tag) && !info.Prerelease && !info.Draft {
			respond(w, 200, fields{"version": releaseVersion, "tag": info.Tag})
			return
		}
	}
	problem(w, 503, "暂时无法查询 GitHub Releases。")
}
func validAccess(v string) bool { return v == "off" || v == "read" || v == "upload" }
func permitted(rule, op string, read bool) bool {
	if rule == "" {
		return true
	}
	if rule == "off" || !validAccess(rule) {
		return false
	}
	switch op {
	case "edit-share", "share-folder", "version", "recovery", "destination", "sent-states", "transfer", "clipboard", "clip-file":
		return false
	case "transfer-states":
		return true
	case "upload", "upload-part", "upload-live", "folder", "copy":
		return rule == "upload"
	}
	return read
}

type auditEvent struct {
	At     int64  `json:"at"`
	Peer   string `json:"peer"`
	Action string `json:"action"`
	Share  string `json:"share"`
	Name   string `json:"name"`
	Status int    `json:"status"`
}
type activity struct {
	sync.Mutex
	loaded  bool
	entries []auditEvent
}

func (m *manager) events(e *auditEvent, clear bool) []auditEvent {
	a := &m.audit
	a.Lock()
	defer a.Unlock()
	file := filepath.Join(filepath.Dir(m.file), "activity.json")
	if !a.loaded && m.file != "" {
		if data, err := os.ReadFile(file); err == nil && len(data) <= maxSettingsBytes {
			_ = json.Unmarshal(data, &a.entries)
		}
		a.loaded = true
	}
	if clear {
		a.entries = nil
	}
	if e != nil {
		a.entries = append([]auditEvent{*e}, a.entries...)
	}
	a.entries = a.entries[:min(200, len(a.entries))]
	if (clear || e != nil) && m.file != "" {
		_ = writePrivate(file, a.entries)
	}
	if e == nil {
		return slices.Clone(a.entries)
	}
	return nil
}

type journalWriter struct {
	http.ResponseWriter
	status int
}

func (w *journalWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *journalWriter) WriteHeader(n int)           { w.status = n; w.ResponseWriter.WriteHeader(n) }
func (m *manager) observe(w http.ResponseWriter, r *http.Request, peer, op string) (http.ResponseWriter, func()) {
	if r.Method != "POST" || op == "upload-part" && r.URL.Query().Get("step") != "commit" {
		return w, func() {}
	}
	switch op {
	case "edit-share", "trash", "edit", "rename", "restore", "move", "move-between", "copy", "upload", "upload-part", "upload-live", "folder", "transfer", "share-folder", "destination":
	default:
		return w, func() {}
	}
	state := &journalWriter{w, 200}
	return state, func() {
		q := r.URL.Query()
		name := q.Get("name")
		if name == "" && q.Get("path") != "" {
			name = filepath.Base(q.Get("path"))
		}
		if len(name) > 1024 || len(q.Get("share")) > 128 {
			return
		}
		if r.Context().Err() != nil && state.status == 200 {
			state.status = 499
		}
		m.events(&auditEvent{time.Now().UnixMilli(), peer, op, q.Get("share"), name, state.status}, false)
	}
}
func (m *manager) security(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		_, nodes, err := m.roster(r.Context(), true)
		m.mu.Lock()
		rules := maps.Clone(m.cfg.Access)
		disk := m.cfg.CacheThumbs
		m.mu.Unlock()
		respond(w, 200, fields{"devices": nodes, "offline": err != nil, "rules": rules, "events": m.events(nil, false), "disk": disk, "version": releaseVersion})
		return
	}
	if r.Method != "POST" {
		problem(w, 405, "请求方式无效。")
		return
	}
	var in struct {
		Action, ID, Rule string
		Enabled          bool
	}
	if !bodyJSON(w, r, &in) {
		return
	}
	switch in.Action {
	case "clear":
		m.events(nil, true)
	case "purge":
		cacheDisk.Lock()
		pruneThumbs(previewPath(m.file), 0)
		cacheDisk.Unlock()
	case "access", "cache":
		m.mu.Lock()
		next := m.cfg.clone()
		if in.Action == "access" {
			if !validNode(in.ID) || in.Rule != "" && !validAccess(in.Rule) {
				m.mu.Unlock()
				problem(w, 400, "设备或权限无效。")
				return
			}
			if next.Access == nil {
				next.Access = map[string]string{}
			}
			if in.Rule == "" {
				delete(next.Access, in.ID)
			} else {
				next.Access[in.ID] = in.Rule
			}
		} else {
			next.CacheThumbs = in.Enabled
		}
		if err := m.saveLocked(next); err != nil {
			m.mu.Unlock()
			problem(w, 409, err.Error())
			return
		}
		if in.Action == "access" && m.sharing != nil {
			m.sharing.remote.interrupt("", in.ID, false)
		}
		if in.Action == "access" {
			defer cleanupParts(m.file, next, "", in.ID)
		}
		m.mu.Unlock()
	default:
		problem(w, 400, "操作无效。")
		return
	}
	respond(w, 200, fields{"ok": true})
}
func privateComponent(s string) bool {
	switch strings.ToLower(s) {
	case ".ssh", ".gnupg", ".aws", ".kube", ".azure", ".git":
		return true
	}
	return false
}
