package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gen2brain/demux/mp4"
)

// iPhone exports an original still and a short QuickTime movie. The browser
// never supplies a second path: the companion is looked up in the same open
// folder by the server. Keep both originals independently editable.
const maxMotionBytes = 64 << 20

func motionStill(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".jpeg", ".jpg", ".jpe", ".heic", ".heif", ".hif", ".avif":
		return true
	}
	return false
}
func motionStem(name string) string { return strings.TrimSuffix(name, filepath.Ext(name)) }
func motionSidecar(name string) bool {
	switch filepath.Ext(name) {
	case ".mov", ".MOV", ".Mov":
		return true
	}
	return false
}

// Only examine names while listing a folder. In particular, never read the
// video contents or decode hundreds of photos just to draw list badges.
func markLivePhotos(all, page []row) {
	movies := make(map[string]bool)
	for _, item := range all {
		if !item.Folder && item.Size > 0 && item.Size <= maxMotionBytes && motionSidecar(item.Name) {
			movies[motionStem(item.Name)] = true
		}
	}
	for i := range page {
		if !page[i].Folder && ((motionStill(page[i].Name) && movies[motionStem(page[i].Name)]) || livePackage(page[i].Name)) {
			page[i].Live = true
		}
	}
}

var (
	microOffset = regexp.MustCompile(`(?:Camera|GCamera):MicroVideoOffset\s*=\s*["']([0-9]{1,10})["']`)
	motionItem  = regexp.MustCompile(`<[^<>]{0,768}Item:Semantic\s*=\s*["']MotionPhoto["'][^<>]{0,768}>`)
	itemLength  = regexp.MustCompile(`Item:Length\s*=\s*["']([0-9]{1,10})["']`)
)

// Read one ISO-BMFF box header without walking through its payload.
func motionBox(r io.ReaderAt, start, end int64) (string, int64, int64) {
	var b [16]byte
	if start < 0 || end-start < 8 {
		return "", 0, 0
	}
	if _, err := r.ReadAt(b[:8], start); err != nil {
		return "", 0, 0
	}
	header := int64(8)
	length := int64(binary.BigEndian.Uint32(b[:]))
	switch length {
	case 0:
		length = end - start
	case 1:
		if end-start < 16 {
			return "", 0, 0
		}
		if _, err := r.ReadAt(b[8:], start+8); err != nil {
			return "", 0, 0
		}
		header = 16
		length = int64(binary.BigEndian.Uint64(b[8:]))
	}
	if length < header || length > end-start {
		return "", 0, 0
	}
	return string(b[4:8]), header, length
}

// Some cameras append SEF or LIVE_ bookkeeping after the MP4. Stop at
// the movie boundary. The demuxer still validates the video and duration.
func motionExtent(r io.ReaderAt, start, end int64) int64 {
	movie, data := false, false
	p := start
	for i := 0; i < 256 && p < end; i++ {
		tag, _, length := motionBox(r, p, end)
		if i == 0 && tag != "ftyp" {
			return 0
		}
		if length == 0 || length > maxMotionBytes-(p-start) {
			break
		}
		if movie && data {
			// A clip may have multiple data or fragment boxes. Stop before
			// the camera's trailer, even if it looks like another box.
			switch tag {
			case "mdat", "moof", "mfra", "sidx", "styp", "free", "skip", "wide":
			default:
				return p - start
			}
		}
		movie = movie || tag == "moov"
		data = data || tag == "mdat"
		p += length
	}
	if !movie || !data || p-start > maxMotionBytes {
		return 0
	}
	return p - start
}

// For older motion JPEGs without usable XMP offsets, look only for the
// movie boundary after the end of the JPEG or Samsung's SEF marker.
// Ordinary JPEGs end in FF D9 and never enter this scan.
func motionTail(r io.ReaderAt, size int64) (int64, int64) {
	if size > maxLivePackage {
		return 0, 0
	}
	var end [2]byte
	if _, err := r.ReadAt(end[:], size-2); err != nil || end == [2]byte{0xff, 0xd9} {
		return 0, 0
	}
	const chunk = 128 << 10
	var buf [chunk + 24]byte
	start := max(int64(0), size-maxMotionBytes-(1<<20))
	last := min(size, maxLiveCover+int64(24))
	for p := start; p < last; p += chunk {
		block := buf[:min(int64(len(buf)), last-p)]
		if _, err := r.ReadAt(block, p); err != nil {
			return 0, 0
		}
		for i := 0; i < len(block); {
			at := bytes.Index(block[i:], []byte("ftyp"))
			if at < 0 {
				break
			}
			i += at + 4
			pos := i - 8
			if (pos >= 2 && block[pos-2] == 0xff && block[pos-1] == 0xd9) || (pos >= 16 && string(block[pos-16:pos]) == "MotionPhoto_Data") {
				off := p + int64(pos)
				return off, motionExtent(r, off, size)
			}
		}
	}
	return 0, 0
}

func embeddedMovie(f io.ReaderAt, size int64) (int64, int64) {
	if size < 32 {
		return 0, 0
	}
	var sig [8]byte
	if _, err := f.ReadAt(sig[:], 0); err != nil {
		return 0, 0
	}
	// HEIF/AVIF motion photos enclose their movie in a top-level mpvd box.
	if string(sig[4:]) == "ftyp" {
		var p int64
		for i := 0; i < 128 && p < size; i++ {
			tag, header, length := motionBox(f, p, size)
			if length == 0 {
				break
			}
			// An unboxed movie may directly follow the final HEIF box.
			if p > 0 && tag == "ftyp" && p <= maxLiveCover {
				if n := motionExtent(f, p, size); n > 0 {
					return p, n
				}
			}
			if tag == "mpvd" && length-header <= maxMotionBytes {
				off := p + header
				return off, motionExtent(f, off, p+length)
			}
			p += length
		}
		return 0, 0
	}
	if sig[0] != 0xff || sig[1] != 0xd8 {
		return 0, 0
	}
	head := make([]byte, min(size, 96<<10))
	if _, err := f.ReadAt(head, 0); err != nil {
		return 0, 0
	}
	if i := bytes.Index(head, []byte{0xff, 0xda}); i >= 0 {
		head = head[:i]
	}
	match := microOffset.FindSubmatch(head)
	if match == nil {
		match = itemLength.FindSubmatch(motionItem.Find(head))
	}
	if len(match) == 2 {
		n, err := strconv.ParseInt(string(match[1]), 10, 64)
		if err == nil && n > 12 && n <= maxMotionBytes && size-n > int64(len(match[0])) {
			if tag, _, _ := motionBox(f, size-n, size); tag == "ftyp" {
				return size - n, n
			}
		}
	}
	return motionTail(f, size)
}

// Bound simultaneous in-memory decompression of packaged videos independently
// of thumbnail and frame generation. Native MOV and embedded MP4 stay streamed.
var livePackageSlots = make(chan struct{}, 2)

type motionSource struct {
	file     *os.File
	data     *io.SectionReader
	version  string
	embedded bool
}

func (s *share) openMotion(ctx context.Context, rel string, stamp string) (motionSource, bool) {
	if !motionStill(rel) && !livePackage(rel) {
		return motionSource{}, false
	}
	still, err := s.resolve(rel, false)
	if err != nil {
		return motionSource{}, false
	}
	st, err := s.dir.Lstat(still)
	if err != nil || !st.Mode().IsRegular() || redirect(st) || stamp != "" && stamp != strconv.FormatInt(st.ModTime().UnixMilli(), 10) {
		return motionSource{}, false
	}
	f, err := s.dir.Open(still)
	if err != nil {
		return motionSource{}, false
	}
	info, e := f.Stat()
	if e != nil || !os.SameFile(st, info) || tag(info) != tag(st) {
		_ = f.Close()
		return motionSource{}, false
	}
	if data := embeddedSection(ctx, f, st.Size(), rel); data != nil {
		return motionSource{file: f, data: data, version: strings.Trim(tag(st), `"`), embedded: true}, true
	}
	if !livePackage(rel) {
		id := appleStillID(previewReader{ctx, f}, info.Size())
		_ = f.Close()
		return s.pairedClip(ctx, rel, id)
	}
	_ = f.Close()
	return motionSource{}, false
}

// The same decoder serves the shared directory and in-memory clipboard.
// It never resolves a path from inside an attachment.
func embeddedSection(ctx context.Context, f io.ReaderAt, n int64, name string) *io.SectionReader {
	reader := previewReader{ctx, f}
	if livePackage(name) {
		if part, ok := packagePart(ctx, reader, n, true); ok {
			return io.NewSectionReader(part.reader, 0, part.length)
		}
	} else if !motionStill(name) {
		return nil
	}
	if offset, length := embeddedMovie(reader, n); length > 0 {
		return io.NewSectionReader(reader, offset, length)
	}
	return nil
}

// Validate the container index separately from playback. A same-title movie
// of arbitrary duration must not start playing when holding a photo.
func motionTrack(ctx context.Context, source io.ReaderAt, n int64) (track *mp4.Track, duration float64) {
	defer func() {
		if recover() != nil {
			track = nil
			duration = 0
		}
	}()
	bounded := &metadataReader{previewReader{ctx, source}, 4 << 20}
	movie, err := mp4.Open(bounded, n)
	if err != nil {
		return nil, 0
	}
	t := movie.Video()
	if t == nil || t.Timescale == 0 || t.Len() == 0 || t.Len() > 600 || t.Width <= 0 || t.Height <= 0 || t.Width > moviePixels/t.Height {
		return nil, 0
	}
	last := t.Info(t.Len() - 1)
	length := float64(last.DTS+int64(last.Duration)-t.Info(0).DTS) / float64(t.Timescale)
	if length <= 0 || length > 8 {
		return nil, 0
	}
	bounded.remaining = maxMotionBytes
	return t, length
}
func (s *share) motion(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if livePackage(q.Get("path")) {
		select {
		case livePackageSlots <- struct{}{}:
			defer func() { <-livePackageSlots }()
		case <-r.Context().Done():
			return
		}
	}
	src, ok := s.openMotion(r.Context(), q.Get("path"), q.Get("v"))
	if !ok {
		w.WriteHeader(204)
		return
	}
	defer src.file.Close()
	serveMotion(w, r, src.data, src.version, src.embedded)
}

func serveMotion(w http.ResponseWriter, r *http.Request, data *io.SectionReader, version string, embedded bool) {
	q := r.URL.Query()
	if v := q.Get("version"); data == nil || v != "" && v != version {
		w.WriteHeader(204)
		return
	}
	t, duration := motionTrack(r.Context(), data, data.Size())
	if t == nil {
		w.WriteHeader(204)
		return
	}
	switch q.Get("mode") {
	case "":
		respond(w, 200, fields{"codec": t.Codec, "duration": duration, "version": version, "embedded": embedded})
	case "video":
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Content-Disposition", `inline; filename="Live.mp4"`)
		w.Header().Set("ETag", `"motion-`+version+`"`)
		http.ServeContent(w, r, "Live.mp4", time.Time{}, data)
	case "frames":
		motionFrames(w, r, t, data, data.Size(), duration)
	default:
		w.WriteHeader(400)
	}
}
