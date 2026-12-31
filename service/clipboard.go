package main

import (
	"net/http"
	"slices"
	"strings"
	"time"
)

// A board belongs to one active Tailscale listener. It never reads the
// system clipboard and is not serialized to disk, settings or transfer logs.
// All access to the board is under manager.mu, outside network I/O.
const (
	clipLifetime   = time.Hour
	clipLimit      = 20
	clipBytes      = 16 << 10
	clipFileLimit  = 64 << 20
	clipBoardLimit = 128 << 20
)

type clip struct {
	ID          string `json:"id"`
	Text        string `json:"text"`
	At          int64  `json:"at"`
	Name        string `json:"name,omitempty"`
	Size        int64  `json:"size,omitempty"`
	data, cover []byte // never serialized with the board
}
type clipBoard struct {
	Rev   string `json:"rev"`
	Items []clip `json:"items"`
}
type clipChange struct {
	Action string `json:"action"`
	Text   string `json:"text"`
	ID     string `json:"id"`
	Rev    string `json:"rev"`
}

func (b *clipBoard) prepend(item clip) {
	used := len(item.data)
	keep := 0
	for _, old := range b.Items {
		used += len(old.data)
		if keep >= clipLimit-1 || used > clipBoardLimit {
			break
		}
		keep++
	}
	b.Items = slices.Delete(b.Items, keep, len(b.Items))
	b.Items = slices.Insert(b.Items, 0, item)
}
func (b *clipBoard) snapshot() clipBoard {
	result := clipBoard{Rev: b.Rev, Items: append([]clip{}, b.Items...)}
	for i := range result.Items {
		result.Items[i].data = nil
		result.Items[i].cover = nil
	}
	return result
}
func (b *clipBoard) expire(now time.Time) {
	prior := len(b.Items)
	cutoff := now.Add(-clipLifetime).UnixMilli()
	b.Items = slices.DeleteFunc(b.Items, func(c clip) bool { return c.At <= cutoff })
	if prior != len(b.Items) {
		b.Rev = randomToken(10)
	}
}
func (b *clipBoard) change(req clipChange, now time.Time) string {
	switch req.Action {
	case "send":
		if strings.TrimSpace(req.Text) == "" || len(req.Text) > clipBytes || strings.ContainsRune(req.Text, 0) {
			return "请输入有效的文字或链接，每条最多 16 KB。"
		}
		b.prepend(clip{ID: randomToken(12), Text: req.Text, At: now.UnixMilli()})
	case "remove":
		if req.ID == "" {
			return "未指定剪贴内容。"
		}
		b.Items = slices.DeleteFunc(b.Items, func(item clip) bool { return item.ID == req.ID })
	case "clear":
		if req.Rev == "" || req.Rev != b.Rev {
			return "剪贴板已更新，请刷新后再清空。"
		}
		b.Items = nil
	default:
		return "请求方式无效。"
	}
	b.Rev = randomToken(10)
	return ""
}

func (s *sharedServer) clipboard(w http.ResponseWriter, r *http.Request) {
	var req clipChange
	write := r.Method == http.MethodPost
	if write && !bodyJSON(w, r, &req) {
		return
	}
	s.m.mu.Lock()
	if !s.live() {
		s.m.mu.Unlock()
		problem(w, 409, "共享已停止。")
		return
	}
	now := time.Now()
	b := &s.board
	b.expire(now)
	if write {
		if msg := b.change(req, now); msg != "" {
			s.m.mu.Unlock()
			problem(w, 409, msg)
			return
		}
	} else if rev := r.URL.Query().Get("rev"); rev != "" && rev == b.Rev {
		s.m.mu.Unlock()
		respond(w, 200, map[string]bool{"unchanged": true})
		return
	}
	result := b.snapshot()
	s.m.mu.Unlock()
	respond(w, 200, result)
}
