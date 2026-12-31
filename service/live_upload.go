package main

import (
	"archive/zip"
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
)

// A single upload can carry the original still followed by its companion.
// Both member names are fixed here. No local paths or ZIP member names are
// accepted from a client, and neither original needs to be buffered in RAM.
type liveUpload struct {
	cover, clip int64
	suffix      string
}

var errLiveUpload = errors.New("invalid live photo")

func liveUploadSpec(r *http.Request) (liveUpload, bool) {
	q := r.URL.Query()
	cover, err := strconv.ParseInt(q.Get("photoBytes"), 10, 64)
	ext := q.Get("clip")
	if err != nil || cover < 16 || cover > maxLiveCover ||
		r.ContentLength < cover+16 || r.ContentLength > cover+maxMotionBytes ||
		(ext != "mov" && ext != "mp4" && ext != "m4v") ||
		!strings.EqualFold(path.Ext(q.Get("name")), ".livp") {
		return liveUpload{}, false
	}
	return liveUpload{cover, r.ContentLength - cover, ext}, true
}

// Use the bytes, since Photos may export a JPEG under a HEIC filename.
func liveImageExt(head []byte) string {
	if len(head) < 12 {
		return ""
	}
	if head[0] == 0xff && head[1] == 0xd8 && head[2] == 0xff {
		return ".jpg"
	}
	if string(head[:8]) == "\x89PNG\r\n\x1a\n" {
		return ".png"
	}
	if string(head[4:8]) != "ftyp" {
		return ""
	}
	limit := min(len(head), int(binary.BigEndian.Uint32(head[:4])))
	ext := ""
	for p := 8; p+4 <= limit; p += 4 {
		if p == 12 {
			continue
		}
		switch string(head[p : p+4]) {
		case "avif", "avis":
			return ".avif"
		case "heic", "heix", "heis", "heim", "hevc", "hevx", "mif1", "msf1":
			ext = ".heic"
		}
	}
	return ext
}

func (spec liveUpload) write(ctx context.Context, file *os.File, src io.Reader) (int64, error) {
	data := bufio.NewReader(src)
	header, err := data.Peek(int(min(spec.cover, 128)))
	if err != nil {
		return 0, err
	}
	ext := liveImageExt(header)
	if ext == "" {
		return 0, errLiveUpload
	}
	arc := zip.NewWriter(file)
	var total int64
	for _, part := range []struct {
		name string
		n    int64
	}{
		{"IMG" + ext, spec.cover}, {"IMG." + spec.suffix, spec.clip},
	} {
		if ctx.Err() != nil {
			return total, ctx.Err()
		}
		dst, err := arc.CreateHeader(&zip.FileHeader{Name: part.name, Method: zip.Store})
		if err != nil {
			return total, err
		}
		n, err := io.CopyN(dst, data, part.n)
		total += n
		if err != nil {
			return total, err
		}
	}
	if err := arc.Close(); err != nil {
		return total, err
	}
	st, err := file.Stat()
	if err != nil {
		return total, err
	}
	// Probe just the stored video index before publishing a playable pair.
	clip, ok := packagePart(ctx, file, st.Size(), true)
	if !ok {
		return total, errLiveUpload
	}
	cover, ok := packagePart(ctx, file, st.Size(), false)
	if !ok || appleStillID(cover.reader, cover.length) != quickTimeID(&metadataReader{previewReader{ctx, clip.reader}, 64 << 10}, clip.length) {
		return total, errLiveUpload
	}
	if track, _ := motionTrack(ctx, clip.reader, clip.length); track == nil {
		return total, errLiveUpload
	}
	return total, ctx.Err()
}
