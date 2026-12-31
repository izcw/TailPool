package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// A private manifest is the only authority for reopening a partial upload.
// Neither the wire ID nor a directory scan may select a staging filename.
type checkpoint struct {
	Share, Folder, Peer, Stamp         string
	Binding, Directory, Name, Identity string
	Hashes                             []string
	At                                 time.Time
}

func checkpointDir(file string) string {
	if file == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(file), "checkpoints")
}
func (p *partSession) binding() string {
	t := p.target
	return versionForID(fmt.Sprintf("%q:%q:%q:%q:%d", t.peer, t.share, t.folder, t.name, t.total))
}
func (p *partSession) savePart() error {
	if p.manifest == "" {
		return nil
	}
	if err := p.stage.file.Sync(); err != nil {
		return err
	}
	id, err := directoryID(p.stage.file)
	d := directoryVersion(p.dir)
	if err != nil || id == "" || d == "" {
		return fs.ErrInvalid
	}
	return writePrivate(p.manifest, checkpoint{Binding: p.binding(), Directory: d, Name: p.stage.name, Identity: id, Hashes: p.hashes, At: time.Now(), Share: p.target.share, Folder: p.target.folder, Peer: p.target.peer, Stamp: p.stamp})
}
func (p *partSession) resume(ctx context.Context) error {
	data, err := os.ReadFile(p.manifest)
	if os.IsNotExist(err) {
		return nil
	}
	var c checkpoint
	if err != nil || len(data) > maxSettingsBytes || json.Unmarshal(data, &c) != nil || c.Binding != p.binding() || c.Directory == "" || c.Directory != directoryVersion(p.dir) || !stagingName(c.Name) || filepath.Base(c.Name) != c.Name || len(c.Hashes) == 0 || int64(len(c.Hashes)-1)*partBytes >= p.target.total {
		return fs.ErrInvalid
	}
	st, e := p.dir.Lstat(c.Name)
	size := min(p.target.total, int64(len(c.Hashes))*partBytes)
	if e != nil || redirect(st) || !st.Mode().IsRegular() || st.Size() != size {
		return fs.ErrInvalid
	}
	release, e := holdDestination(p.dir)
	if e != nil {
		return e
	}
	f, e := p.dir.OpenFile(c.Name, os.O_RDWR, 0)
	if e != nil {
		release()
		return e
	}
	defer func() {
		if p.stage == nil {
			f.Close()
			release()
		}
	}()
	id, e := directoryID(f)
	original, statErr := f.Stat()
	if e != nil || id == "" || id != c.Identity || statErr != nil || !os.SameFile(original, st) {
		return fs.ErrInvalid
	}
	for i, want := range c.Hashes {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		at := int64(i) * partBytes
		h := sha256.New()
		if _, err := io.CopyN(h, io.NewSectionReader(f, at, partBytes), min(partBytes, size-at)); err != nil || hex.EncodeToString(h.Sum(nil)) != want {
			return fs.ErrInvalid
		}
	}
	p.offset, p.hashes, p.stamp = size, c.Hashes, itemRevision(st)
	p.stage = &stagedFile{p.dir, c.Name, f, original, release}
	if time.Since(c.At) > partLifetime {
		p.stage.discard()
		p.stage = nil
		p.hashes = nil
		p.offset = 0
		os.Remove(p.manifest)
	}
	return nil
}

// On clean exit keep confirmed pieces, releasing Windows directory locks.
// Explicit cancellation and permission changes still discard the staging file.
func (b *partRegistry) park() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.exiting = true
	for id, p := range b.jobs {
		b.remove(id, p)
	}
}

// Clean up only an exact, unchanged staging object below the originally
// configured root. If the disk was unplugged, retry when it is available.
func cleanupParts(file string, cfg settings, share, peer string) {
	dir := checkpointDir(file)
	if dir == "" {
		return
	}
	entries, _ := os.ReadDir(dir)
	var roots library
	defer func() { roots.close() }()
	for _, e := range entries {
		if !e.Type().IsRegular() || len(e.Name()) != 37 || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		manifest := filepath.Join(dir, e.Name())
		var c checkpoint
		data, err := os.ReadFile(manifest)
		if err != nil || len(data) > maxSettingsBytes || json.Unmarshal(data, &c) != nil || c.Share == "" {
			continue
		}
		if share != "" && c.Share != share || peer != "" && c.Peer != peer {
			continue
		}
		if share == "" && peer == "" && time.Since(c.At) <= partLifetime {
			continue
		}
		if !stagingName(c.Name) || filepath.Base(c.Name) != c.Name || c.Identity == "" || !validDestination(c.Folder) {
			continue
		}
		if roots == nil {
			roots = cfg.openSaved()
		}
		root := roots.find(c.Share)
		if root == nil {
			continue
		}
		path, err := root.resolve(c.Folder, true)
		if err != nil {
			continue
		}
		func() {
			parent, err := openRealDir(root.dir, path)
			if err != nil {
				return
			}
			defer parent.Close()
			if directoryVersion(parent) != c.Directory {
				return
			}
			st, err := parent.Lstat(c.Name)
			if os.IsNotExist(err) {
				os.Remove(manifest)
				return
			}
			if err != nil || !st.Mode().IsRegular() || redirect(st) || itemRevision(st) != c.Stamp {
				return
			}
			f, err := parent.Open(c.Name)
			if err != nil {
				return
			}
			id, err := directoryID(f)
			f.Close()
			if err != nil || id != c.Identity {
				return
			}
			latest, err := os.ReadFile(manifest)
			if err != nil || !bytes.Equal(latest, data) {
				return
			}
			now, err := parent.Lstat(c.Name)
			if err == nil && os.SameFile(st, now) && itemRevision(now) == c.Stamp && parent.Remove(c.Name) == nil {
				os.Remove(manifest)
			}
		}()
	}
}
