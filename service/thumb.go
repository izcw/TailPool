package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "github.com/gen2brain/avif"
	"github.com/gen2brain/h265/heic"
	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"
)

// Leave a dedicated slot for the photo that was clicked even while a long
// directory or another device is rendering thumbnails. Both paths are bounded.
var thumbnailSlot = make(chan struct{}, 1)
var previewSlot = make(chan struct{}, 1)

// Only active decoders are registered. A background job queued for a
// different image can never block a user's click via this map.
var rendering sync.Map // thumbKey -> chan struct{}

const (
	maxImageBytes  = 160 << 20
	maxPixels      = 64_000_000
	thumbEdge      = 256
	viewEdge       = 2048
	cacheBytes     = 12 << 20
	viewCacheBytes = 24 << 20
)

type thumbKey struct {
	share, path, identity, version string
}
type memoryThumbnails struct {
	sync.Mutex
	items       map[thumbKey][]byte
	order       []thumbKey
	size, limit int
}

// Never cache originals. All lookups come after authorization, opening the
// current file and checking its identity and modification stamp.
var thumbs = memoryThumbnails{items: make(map[thumbKey][]byte), limit: cacheBytes}
var views = memoryThumbnails{items: make(map[thumbKey][]byte), limit: viewCacheBytes}

func (c *memoryThumbnails) lookup(k thumbKey) []byte {
	c.Lock()
	defer c.Unlock()
	return c.items[k]
}
func (c *memoryThumbnails) save(k thumbKey, data []byte) {
	if len(data) == 0 || len(data) > c.limit || k.identity == "" {
		return
	}
	c.Lock()
	defer c.Unlock()
	if c.items[k] != nil {
		return
	}
	for len(c.order) >= 384 || c.size+len(data) > c.limit {
		oldest := c.order[0]
		c.size -= len(c.items[oldest])
		delete(c.items, oldest)
		c.order = c.order[1:]
	}
	c.items[k] = data
	c.order = append(c.order, k)
	c.size += len(data)
}

func servePicture(w http.ResponseWriter, r *http.Request, b []byte) {
	if len(b) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Type", "image/jpeg")
	h.Set("Content-Length", strconv.Itoa(len(b)))
	if r.Method != "HEAD" {
		_, _ = w.Write(b)
	}
}

func thumbnail(w http.ResponseWriter, r *http.Request, f *os.File, info os.FileInfo, key thumbKey) {
	edge := thumbEdge
	if r.URL.Query().Get("preview") == "1" {
		edge = viewEdge
	}
	key.identity, _ = directoryID(f)
	cache, slot := &thumbs, thumbnailSlot
	if edge == viewEdge {
		cache, slot = &views, previewSlot
	}
	if b := cache.lookup(key); b != nil {
		servePicture(w, r, b)
		return
	}
	dir, _ := r.Context().Value(previewDir{}).(string)
	dest := thumbPath(dir, key)
	if edge == thumbEdge {
		if data := readThumb(dest); data != nil {
			cache.save(key, data)
			servePicture(w, r, data)
			return
		}
	}
	var data []byte
	// Release the decoder before streaming to a slow or suspended phone.
	func() {
		select {
		case slot <- struct{}{}:
			defer func() { <-slot }()
		case <-r.Context().Done():
			return
		}
		if key.identity != "" {
			// The other slot may already be rendering the same revision.
			// Let it publish both sizes and re-check the requested cache.
			done := make(chan struct{})
			for {
				active, found := rendering.LoadOrStore(key, done)
				if !found {
					break
				}
				select {
				case <-active.(chan struct{}):
				case <-r.Context().Done():
					return
				}
				if data = cache.lookup(key); data != nil {
					return
				}
			}
			defer func() { rendering.Delete(key); close(done) }()
		}
		if data = cache.lookup(key); data != nil {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		var extra []byte
		data = makePicture(ctx, f, f.Name(), info.Size(), edge, &extra)
		if now, err := f.Stat(); err != nil || tag(now) != key.version || ctx.Err() != nil {
			data = nil
			return
		}
		cache.save(key, data)
		if edge == thumbEdge {
			saveThumb(dest, data)
		} else if extra != nil {
			saveThumb(dest, extra)
		}
		if extra != nil {
			if edge == viewEdge {
				thumbs.save(key, extra)
			} else {
				views.save(key, extra)
			}
		}
	}()
	servePicture(w, r, data)
}

// A canceled request should not continue pulling a large input off the disk.
type previewReader struct {
	context.Context
	io.ReaderAt
}

func (r previewReader) ReadAt(buf []byte, offset int64) (int, error) {
	if r.Err() != nil {
		return 0, r.Err()
	}
	return r.ReaderAt.ReadAt(buf, offset)
}
func makePicture(ctx context.Context, f io.ReaderAt, name string, length int64, edge int, extra *[]byte) (data []byte) {
	defer func() {
		if recover() != nil {
			data = nil
		}
	}()
	if length < 1 || ctx.Err() != nil {
		return nil
	}
	ext := strings.ToLower(filepath.Ext(name))
	if livePackage(name) {
		cover, ok := liveStill(ctx, f, length)
		if !ok {
			return nil
		}
		f, length, ext = cover.reader, cover.length, cover.ext
	}
	reader := previewReader{ctx, f}
	src := func() *io.SectionReader { return io.NewSectionReader(reader, 0, length) }
	var pic image.Image
	var err error
	orientation := 1
	switch ext {
	case ".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".3gp":
		if edge != thumbEdge {
			return nil
		}
		pic, orientation = movieFrame(reader, length, ext)
	case ".heic", ".heif", ".hif":
		if length > maxImageBytes {
			return nil
		}
		opt := heic.Options{AutoRotate: true, AutoCorrect: true, FrameSizeLimit: maxPixels, Threads: 2}
		if edge == thumbEdge {
			small := opt
			small.FrameSizeLimit = 2_000_000
			pic, _ = heic.DecodeThumbnail(src(), small)
		}
		if pic == nil && ctx.Err() == nil {
			pic, err = heic.Decode(src(), opt)
		}
	case ".jpg", ".jpeg", ".jpe", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".avif":
		if ext == ".jpg" || ext == ".jpeg" || ext == ".jpe" {
			var embedded []byte
			orientation, embedded = jpegMetadata(src())
			if edge == thumbEdge && len(embedded) > 0 {
				if cfg, e := jpeg.DecodeConfig(bytes.NewReader(embedded)); e == nil && max(cfg.Width, cfg.Height) >= 120 && cfg.Height > 0 && cfg.Width <= 2_000_000/cfg.Height {
					pic, _ = jpeg.Decode(bytes.NewReader(embedded))
				}
			}
		}
		if pic == nil {
			if length > maxImageBytes {
				return nil
			}
			cfg, format, e := image.DecodeConfig(src())
			limit := maxPixels
			if format == "jpeg" {
				limit = 100_000_000
			}
			if e != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > limit/cfg.Height || max(cfg.Width, cfg.Height) > 65535 {
				return nil
			}
			switch format {
			case "jpeg", "png", "gif", "webp", "bmp", "tiff", "avif":
				pic, _, err = image.Decode(src())
			default:
				return nil
			}
		}
	default:
		return nil
	}
	if err != nil || pic == nil || ctx.Err() != nil {
		return nil
	}
	w, h := pic.Bounds().Dx(), pic.Bounds().Dy()
	long := max(w, h)
	if w <= 0 || h <= 0 {
		return nil
	}
	// If we already had to decode a full camera JPEG for the list, reuse
	// that one decode for a bounded, EXIF-free viewing copy. Never upscale
	// a camera's embedded thumbnail or open additional files for this.
	if extra != nil && edge == thumbEdge && length > 2<<20 && long >= viewEdge &&
		(ext == ".jpg" || ext == ".jpeg" || ext == ".jpe" || ext == ".heic" || ext == ".heif" || ext == ".hif" || ext == ".tiff" || ext == ".tif") {
		pic = pictureFit(pic, viewEdge, orientation)
		if ctx.Err() != nil {
			return nil
		}
		*extra = encodePicture(pic, viewEdge)
		orientation = 1
	}
	if ctx.Err() != nil {
		return nil
	}
	pic = pictureFit(pic, edge, orientation)
	if extra != nil && edge == viewEdge {
		*extra = encodePicture(pictureFit(pic, thumbEdge, 1), thumbEdge)
	}
	return encodePicture(pic, edge)
}
func pictureFit(pic image.Image, edge, orientation int) image.Image {
	w, h := pic.Bounds().Dx(), pic.Bounds().Dy()
	long := max(w, h)
	if long > edge {
		out := image.NewRGBA(image.Rect(0, 0, max(1, w*edge/long), max(1, h*edge/long)))
		draw.ApproxBiLinear.Scale(out, out.Bounds(), pic, pic.Bounds(), draw.Src, nil)
		pic = out
	}
	if orientation > 1 {
		pic = orient(pic, orientation)
	}
	return pic
}
func encodePicture(pic image.Image, edge int) []byte {
	var buf bytes.Buffer
	quality := 84
	if edge == viewEdge {
		quality = 86
	}
	if jpeg.Encode(&buf, pic, &jpeg.Options{Quality: quality}) != nil {
		return nil
	}
	return buf.Bytes()
}

// Parse only the bounded APP1 segment, not arbitrary offsets in the file.
func jpegMetadata(r io.Reader) (int, []byte) {
	return tiffPreview(jpegEXIF(r))
}
func jpegEXIF(r io.Reader) []byte {
	var mark [4]byte
	if _, err := io.ReadFull(r, mark[:2]); err != nil || mark[0] != 0xff || mark[1] != 0xd8 {
		return nil
	}
	for range 32 {
		if _, err := io.ReadFull(r, mark[:]); err != nil || mark[0] != 0xff || mark[1] == 0xda || mark[1] == 0xd9 {
			break
		}
		n := int(binary.BigEndian.Uint16(mark[2:])) - 2
		if n < 0 {
			break
		}
		if mark[1] != 0xe1 {
			if _, err := io.CopyN(io.Discard, r, int64(n)); err != nil {
				break
			}
			continue
		}
		data := make([]byte, n)
		if _, err := io.ReadFull(r, data); err != nil {
			break
		}
		if len(data) < 14 || string(data[:6]) != "Exif\x00\x00" {
			continue
		}
		return data[6:]
	}
	return nil
}
func tiffPreview(b []byte) (int, []byte) {
	if len(b) < 8 {
		return 1, nil
	}
	var order binary.ByteOrder
	switch string(b[:2]) {
	case "MM":
		order = binary.BigEndian
	case "II":
		order = binary.LittleEndian
	default:
		return 1, nil
	}
	if order.Uint16(b[2:]) != 42 {
		return 1, nil
	}
	orientation := 1
	at := int(order.Uint32(b[4:]))
	var pos, size int
	for dir := 0; dir < 2 && at >= 8 && at <= len(b)-2; dir++ {
		count := int(order.Uint16(b[at:]))
		at += 2
		if count > (len(b)-at)/12 {
			break
		}
		for range count {
			field := b[at : at+12]
			at += 12
			if order.Uint32(field[4:]) != 1 {
				continue
			}
			switch order.Uint16(field) {
			case 0x112:
				if v := int(order.Uint16(field[8:])); dir == 0 && order.Uint16(field[2:]) == 3 && v >= 1 && v <= 8 {
					orientation = v
				}
			case 0x201:
				if dir == 1 {
					pos = int(order.Uint32(field[8:]))
				}
			case 0x202:
				if dir == 1 {
					size = int(order.Uint32(field[8:]))
				}
			}
		}
		if at > len(b)-4 {
			break
		}
		at = int(order.Uint32(b[at:]))
	}
	if pos > 0 && size > 0 && pos <= len(b)-size {
		return orientation, b[pos : pos+size]
	}
	return orientation, nil
}
func orient(src image.Image, o int) image.Image {
	bounds := src.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if o >= 5 {
		w, h = h, w
	}
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			a, b := x, y
			if o == 2 || o == 3 || o == 6 || o == 7 {
				a = w - 1 - a
			}
			if o == 3 || o == 4 || o == 7 || o == 8 {
				b = h - 1 - b
			}
			if o >= 5 {
				a, b = b, a
			}
			out.Set(x, y, src.At(bounds.Min.X+a, bounds.Min.Y+b))
		}
	}
	return out
}
