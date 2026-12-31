package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Each request passes through the normal device and share permission checks.
// Only complete, verified pieces become checkpoints. Never rediscover anonymous
// .part files on disk, including after a restart or removal of a share.
const partBytes int64 = 8 << 20
const partLifetime = 24 * time.Hour

type uploadTarget struct {
	peer, share, folder, name string
	total                     int64
}

type partSession struct {
	manifest  string
	target    uploadTarget
	dir       *os.Root
	stage     *stagedFile
	hashes    []string
	offset    int64
	stamp     string
	receipt   *receipt
	completed fs.FileInfo
	// Protected by the registry lock. Only the busy request may touch file state.
	busy, revoked bool
	timer         *time.Timer
	cancel        context.CancelFunc
}

func (p *partSession) close() {
	if p.stage != nil {
		p.stage.discard()
		p.stage = nil
	}
	if p.dir != nil {
		p.dir.Close()
		p.dir = nil
	}
}

type partRegistry struct {
	mu      sync.Mutex
	jobs    map[string]*partSession
	exiting bool
}

// Detach idle state on revocation. The active request releases its own handles.
func (b *partRegistry) revoke(share, peer string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for id, p := range b.jobs {
		if (share == "" || share == p.target.share) && (peer == "" || peer == p.target.peer) {
			b.remove(id, p)
		}
	}
}

func (b *partRegistry) remove(id string, p *partSession) {
	if p.timer != nil {
		p.timer.Stop()
	}
	if p.busy {
		p.revoked = true
		p.cancel()
		return
	}
	delete(b.jobs, id)
	if p.manifest != "" {
		if b.exiting && p.stage != nil && p.stage.file != nil && p.offset > 0 {
			p.stage.file.Close()
			p.stage.release()
			p.stage = nil
		} else {
			os.Remove(p.manifest)
		}
	}
	p.close()
}

func (b *partRegistry) release(id string, p *partSession, keep bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	p.busy = false
	p.cancel()
	p.cancel = nil
	if !keep || p.revoked || p.stage == nil && p.receipt == nil {
		b.remove(id, p)
		return
	}
	ttl := partLifetime
	if p.receipt != nil {
		ttl = 2 * time.Minute
	}
	var timer *time.Timer
	timer = time.AfterFunc(ttl, func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.jobs[id] == p && p.timer == timer {
			b.remove(id, p)
		}
	})
	p.timer = timer
}

func (b *partRegistry) handle(w http.ResponseWriter, r *http.Request, s share, peer string, storage ...string) {
	if r.Method != http.MethodPost || !s.Upload {
		problem(w, 403, "此共享不允许上传。")
		return
	}
	q := r.URL.Query()
	total, err := strconv.ParseInt(q.Get("total"), 10, 64)
	step, id := q.Get("step"), q.Get("id")
	t := uploadTarget{peer, s.ID, q.Get("path"), q.Get("name"), total}
	if err != nil || total <= 0 || len(id) != 32 || !component(t.name) || !validDestination(t.folder) {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	if _, err = hex.DecodeString(id); err != nil {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	if total > maxUpload {
		problem(w, 413, "单个文件上限为 16 GiB。")
		return
	}
	if step != "part" && (r.ContentLength != 0 || step != "check" && step != "commit" && step != "abort") {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	b.mu.Lock()
	if b.exiting {
		b.mu.Unlock()
		problem(w, 503, "服务已关闭。")
		return
	}
	p := b.jobs[id]
	if p != nil && p.target != t {
		b.mu.Unlock()
		problem(w, 409, "上传任务和目标不一致。")
		return
	}
	if step == "abort" {
		if p != nil {
			b.remove(id, p)
		}
		b.mu.Unlock()
		respond(w, 200, map[string]bool{"ok": true})
		return
	}
	if r.Context().Err() != nil {
		b.mu.Unlock()
		return
	}
	if p != nil && p.busy {
		b.mu.Unlock()
		respond(w, 409, map[string]string{"code": "busy", "error": "上一段仍在处理，请稍后重试。"})
		return
	}
	if p == nil {
		manifest := ""
		if len(storage) == 2 && storage[0] != "" {
			manifest = filepath.Join(storage[0], versionForID(storage[1]+"|"+t.share+"|"+peer+"|"+id)+".json")
		}
		if _, err := os.Stat(manifest); err != nil && (step == "commit" || step == "part" && q.Get("offset") != "0") {
			b.mu.Unlock()
			problem(w, 409, "续传任务已失效，请重新选择文件。")
			return
		}
		if b.jobs == nil {
			b.jobs = make(map[string]*partSession)
		}
		if len(b.jobs) >= 64 {
			for key, j := range b.jobs {
				if !j.busy && j.receipt != nil {
					b.remove(key, j)
					break
				}
			}
		}
		if len(b.jobs) >= 64 {
			b.mu.Unlock()
			problem(w, 429, "未完成的上传过多，请稍后重试。")
			return
		}
		p = &partSession{target: t, manifest: manifest}
		b.jobs[id] = p
	}
	if p.timer != nil {
		p.timer.Stop()
		p.timer = nil
	}
	ctx, cancel := context.WithCancel(r.Context())
	p.busy, p.cancel = true, cancel
	b.mu.Unlock()
	keep := true
	defer func() { b.release(id, p, keep) }()

	dir, err := s.resolve(t.folder, true)
	if err != nil {
		keep = false
		fileProblem(w, err)
		return
	}
	// A lost commit response may be retried. Never report an old receipt
	// for a file that another program has since removed, replaced or edited.
	if p.receipt != nil && step == "commit" {
		now, e := s.dir.Lstat(filepath.Join(dir, t.name))
		if e != nil || redirect(now) || !os.SameFile(p.completed, now) || itemRevision(p.completed) != itemRevision(now) || q.Get("digest") != p.digest() {
			keep = false
			problem(w, 409, "已接收的文件发生变化，请检查目标目录。")
			return
		}
		respond(w, 201, p.receipt)
		return
	}
	if p.dir == nil {
		p.dir, err = s.dir.OpenRoot(dir)
		if err != nil {
			keep = false
			fileProblem(w, err)
			return
		}
	}
	if !stillDestination(s.dir, dir, p.dir) {
		keep = false
		problem(w, 409, "目标目录已变更，已停止上传。")
		return
	}
	if _, e := p.dir.Lstat(t.name); e == nil || !errors.Is(e, fs.ErrNotExist) {
		keep = false
		if e == nil {
			e = fs.ErrExist
		}
		fileProblem(w, e)
		return
	}
	if p.receipt != nil {
		keep = false
		if step == "check" {
			// A new send after the previous destination has been moved away.
			respond(w, 200, map[string]any{"offset": 0, "hashes": []string{}})
		} else {
			problem(w, 409, "该上传已结束，请重新选择文件。")
		}
		return
	}
	if p.stage == nil && p.manifest != "" {
		if err := p.resume(ctx); err != nil {
			if ctx.Err() != nil {
				p.manifest = ""
			}
			keep = false
			problem(w, 409, "无法核实已保存的断点，请重新选择原文件。")
			return
		}
	}
	if p.stage != nil && !p.intact() {
		keep = false
		problem(w, 409, "未完成的文件已改变，请重新上传。")
		return
	}
	switch step {
	case "check":
		respond(w, 200, map[string]any{"offset": p.offset, "hashes": p.hashes})
	case "part":
		keep = p.append(ctx, w, r)
	case "commit":
		if p.offset != t.total || p.stage == nil || q.Get("digest") != p.digest() {
			problem(w, 409, "分段校验不一致，未生成目标文件。")
			return
		}
		identity, _ := directoryID(p.stage.file)
		if _, err = p.stage.publish(ctx, t.name, false); err != nil {
			keep = false
			fileProblem(w, err)
			return
		}
		st, err := p.dir.Lstat(t.name)
		if err != nil || !os.SameFile(st, p.stage.original) || st.Size() != t.total {
			keep = false
			problem(w, 409, "无法确认已保存的文件，请检查目标目录。")
			return
		}
		p.close()
		if p.manifest != "" {
			os.Remove(p.manifest)
		}
		p.completed = st
		p.receipt = &receipt{OK: true, Size: &p.target.total, Name: t.name, Changed: st.ModTime().UnixMilli(), Identity: transferIdentity(s.ID, identity)}
		respond(w, 201, p.receipt)
	}
}

func (p *partSession) intact() bool {
	st, err := p.dir.Lstat(p.stage.name)
	return err == nil && !redirect(st) && os.SameFile(st, p.stage.original) && st.Size() == p.offset && itemRevision(st) == p.stamp
}

func (p *partSession) digest() string {
	sum := sha256.Sum256([]byte(strings.Join(p.hashes, "")))
	return hex.EncodeToString(sum[:])
}

// Buffer one bounded piece, never the entire file. An interrupted body cannot
// modify even the partial file. A lost reply may repeat the last piece.
func (p *partSession) append(ctx context.Context, w http.ResponseWriter, r *http.Request) bool {
	q := r.URL.Query()
	off, err := strconv.ParseInt(q.Get("offset"), 10, 64)
	n := r.ContentLength
	if err != nil || off < 0 || off%partBytes != 0 || off > p.offset || off >= p.target.total ||
		n != min(partBytes, p.target.total-off) || len(q.Get("digest")) != 64 {
		problem(w, 409, "上传位置或分段长度不匹配。")
		return true
	}
	if off == p.offset && !enoughSpace(w, p.dir, p.target.total-off) {
		return true
	}
	controller := http.NewResponseController(w)
	if controller.SetReadDeadline(time.Now().Add(3*time.Minute)) == nil {
		defer controller.SetReadDeadline(time.Time{})
	}
	data := make([]byte, int(n))
	if _, err = io.ReadFull(r.Body, data); err != nil || ctx.Err() != nil {
		problem(w, 408, "上传中断，可以续传。")
		return true
	}
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	if hash != q.Get("digest") || off < p.offset && p.hashes[off/partBytes] != hash {
		problem(w, 409, "文件分段校验失败。")
		return true
	}
	if off == p.offset {
		if p.stage == nil {
			p.stage, err = startFile(p.dir, os.O_RDWR)
			if err != nil {
				fileProblem(w, err)
				return false
			}
		} else if !p.intact() {
			problem(w, 409, "临时文件发生变化。")
			return false
		}
		if _, err = p.stage.file.WriteAt(data, off); err != nil {
			fileProblem(w, err)
			return false
		}
		st, err := p.stage.file.Stat()
		if err != nil || st.Size() != off+n {
			problem(w, 409, "分段写入未完成。")
			return false
		}
		p.offset += n
		p.stamp = itemRevision(st)
		p.hashes = append(p.hashes, hash)
		if err := p.savePart(); err != nil {
			fileProblem(w, err)
			return false
		}
	}
	respond(w, 200, map[string]any{"offset": off + n, "digest": hash})
	return true
}
