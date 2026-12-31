package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

// Apple uses the same UUID in MakerNote 0x0011 and the paired QuickTime
// metadata. Never match on an arbitrary UUID (e.g. a camera or document ID).
var liveUUID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$`)

func liveID(b []byte) string {
	if len(b) < 36 || !liveUUID.Match(b[:36]) {
		return ""
	}
	return strings.ToLower(string(b[:36]))
}

func appleMakerID(data []byte) string {
	for i := 0; i < 8; i++ {
		start := bytes.Index(data, []byte("Apple iOS\x00"))
		if start < 0 || len(data)-start < 16 {
			return ""
		}
		note := data[start:]
		data = note[16:]
		var order binary.ByteOrder
		switch string(note[12:14]) {
		case "II":
			order = binary.LittleEndian
		case "MM":
			order = binary.BigEndian
		default:
			continue
		}
		count := min(512, int(order.Uint16(note[14:])), len(data)/12)
		for j := 0; j < count; j++ {
			tag := data[j*12:]
			if order.Uint16(tag) != 0x11 || order.Uint16(tag[2:]) != 2 {
				continue
			}
			n := order.Uint32(tag[4:])
			offset := int64(order.Uint32(tag[8:]))
			if (n == 36 || n == 37) && offset+int64(n) <= int64(len(note)) {
				return liveID(note[offset:])
			}
		}
	}
	return ""
}

func appleStillID(r io.ReaderAt, size int64) string {
	if size < 36 {
		return ""
	}
	const span = 256 << 10
	data := make([]byte, min(span, size))
	if _, err := r.ReadAt(data, 0); err != nil {
		return ""
	}
	id := appleMakerID(data)
	// HEIF may put its Exif data after the image.
	if id == "" && size > span && string(data[4:8]) == "ftyp" {
		if _, err := r.ReadAt(data, size-span); err == nil {
			return appleMakerID(data)
		}
	}
	return id
}

// Visit only direct children of a known BMFF box. A metadata read skips the
// video samples, even when the moov atom follows the entire mdat atom.
func liveBox(r io.ReaderAt, start, end int64, name string) (int64, int64) {
	for i := 0; i < 256 && start < end; i++ {
		kind, header, size := motionBox(r, start, end)
		if size == 0 {
			break
		}
		if kind == name {
			return start + header, start + size
		}
		start += size
	}
	return 0, 0
}

func quickTimeID(r io.ReaderAt, size int64) string {
	start, end := liveBox(r, 0, size, "moov")
	ms, me := liveBox(r, start, end, "meta")
	if me == 0 {
		us, ue := liveBox(r, start, end, "udta")
		ms, me = liveBox(r, us, ue, "meta")
	}
	if me-ms < 8 {
		return ""
	}
	var head [4]byte
	if _, err := r.ReadAt(head[:], ms); err != nil {
		return ""
	}
	if head == [4]byte{} {
		ms += 4
	} // ISO FullBox vs. QuickTime
	ks, ke := liveBox(r, ms, me, "keys")
	vs, ve := liveBox(r, ms, me, "ilst")
	if ke-ks < 8 || ve == 0 {
		return ""
	}
	const key = "com.apple.quicktime.content.identifier"
	ks += 8 // flags, entry count
	for i := uint32(1); i <= 256 && ks < ke; i++ {
		kind, h, n := motionBox(r, ks, ke)
		if n == 0 {
			return ""
		}
		if kind == "mdta" && n-h == int64(len(key)) {
			var b [len(key)]byte
			if _, err := r.ReadAt(b[:], ks+h); err != nil {
				return ""
			}
			if string(b[:]) == key {
				binary.BigEndian.PutUint32(head[:], i)
				is, ie := liveBox(r, vs, ve, string(head[:]))
				ds, de := liveBox(r, is, ie, "data")
				if de-ds < 8+36 {
					return ""
				}
				var value [36]byte
				if _, err := r.ReadAt(value[:], ds+8); err == nil {
					return liveID(value[:])
				}
				return ""
			}
		}
		ks += n
	}
	return ""
}

func (s *share) pairedClip(ctx context.Context, rel, want string) (motionSource, bool) {
	// A matching stem remains useful for untagged exports. Refuse to play
	// a different capture just because it happens to have the same name.
	find := func(candidate string) (motionSource, bool) {
		name, err := s.resolve(candidate, false)
		if err != nil || ctx.Err() != nil {
			return motionSource{}, false
		}
		f, err := s.dir.Open(name)
		if err != nil {
			return motionSource{}, false
		}
		info, err := f.Stat()
		if err == nil && info.Mode().IsRegular() && info.Size() > 0 && info.Size() <= maxMotionBytes {
			reader := &metadataReader{previewReader{ctx, f}, 64 << 10}
			if quickTimeID(reader, info.Size()) == want && ctx.Err() == nil {
				return motionSource{file: f, data: io.NewSectionReader(f, 0, info.Size()), version: strings.Trim(tag(info), `"`)}, true
			}
		}
		f.Close()
		return motionSource{}, false
	}
	for _, suffix := range []string{".MOV", ".mov", ".Mov"} {
		if result, ok := find(motionStem(rel) + suffix); ok {
			return result, true
		}
	}
	if want == "" {
		return motionSource{}, false
	}
	// Only a genuinely tagged still justifies a bounded search for a
	// renamed companion. Stay in this folder and require a unique match.
	parent := path.Dir(rel)
	dir, err := s.dir.Open(filepath.FromSlash(parent))
	if err != nil {
		return motionSource{}, false
	}
	defer dir.Close()
	var match motionSource
	keep := false
	defer func() {
		if !keep && match.file != nil {
			match.file.Close()
		}
	}()
	checked := 0
	for seen := 0; seen < 8192 && ctx.Err() == nil; {
		batch, e := dir.ReadDir(128)
		seen += len(batch)
		for _, file := range batch {
			if file.Type()&os.ModeType != 0 {
				continue
			}
			switch strings.ToLower(path.Ext(file.Name())) {
			case ".mov", ".m4v", ".mp4":
			default:
				continue
			}
			checked++
			if checked > 64 || ctx.Err() != nil {
				return motionSource{}, false
			}
			other, ok := find(path.Join(parent, file.Name()))
			if !ok {
				continue
			}
			if match.file != nil {
				other.file.Close()
				return motionSource{}, false
			}
			match = other
		}
		if e == io.EOF {
			keep = match.file != nil
			return match, keep
		}
		if e != nil {
			break
		}
	}
	return motionSource{}, false
}
