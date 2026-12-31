package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"io"
	"math"
	"net/http"
	"time"

	"github.com/gen2brain/demux/mp4"
	"github.com/gen2brain/h264/avc"
	"github.com/gen2brain/h265/hevc"
)

// A browser without the native HEVC/H.264 codec can request a silent,
// reduced-size sequence. Only a play gesture can request this endpoint.
// It has its own decoder budget so normal still previews remain responsive.
const (
	motionEdge        = 560
	motionPixels      = 5_500_000
	motionFrameLimit  = 60
	motionPacketLimit = 8 << 20
)

var motionSlot = make(chan struct{}, 1)

func motionFrames(w http.ResponseWriter, r *http.Request, t *mp4.Track, src io.ReaderAt, n int64, duration float64) {
	if r.Method != "GET" || t.Width > motionPixels/t.Height || t.Len() > 300 {
		w.WriteHeader(204)
		return
	}
	select {
	case motionSlot <- struct{}{}:
		defer func() { <-motionSlot }()
	default:
		w.WriteHeader(429)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 16*time.Second)
	defer cancel()
	packet := sampleMotion(ctx, t, src, n, duration)
	if len(packet) == 0 || ctx.Err() != nil {
		w.WriteHeader(204)
		return
	}
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment")
	_, _ = w.Write(packet)
}

// Each frame consists of its 4-byte big-endian byte length and a JPEG.
// Send an even sample across the actual duration, with no EXIF or audio.
func sampleMotion(ctx context.Context, t *mp4.Track, src io.ReaderAt, n int64, duration float64) (packet []byte) {
	defer func() {
		if recover() != nil {
			packet = nil
		}
	}()
	for i := 0; i < t.Len(); i++ {
		if sz := t.Info(i).Size; sz < 0 || sz > 12<<20 {
			return nil
		}
	}
	rotation := trackOrientation(src, n, t.ID)
	var next func(bool) (image.Image, error)
	switch t.Codec {
	case "avc1", "avc3":
		decoder, err := avc.NewVideo(t)
		if err != nil {
			return nil
		}
		decoder.Decoder.Threads = 1
		decoder.Decoder.SizeLimit = motionPixels
		next = func(keep bool) (image.Image, error) {
			f, _, e := decoder.Next()
			if f == nil || e != nil {
				return nil, io.EOF
			}
			defer f.Release()
			if !keep {
				return nil, nil
			}
			if f.CropW <= 0 || f.CropH <= 0 || f.CropW > motionPixels/f.CropH {
				return nil, io.ErrUnexpectedEOF
			}
			pic := image.NewRGBA(image.Rect(0, 0, f.CropW, f.CropH))
			f.ToRGBA(pic)
			return pic, nil
		}
	case "hvc1", "hev1":
		decoder, err := hevc.NewVideo(t)
		if err != nil {
			return nil
		}
		decoder.Decoder.FrameSizeLimit(motionPixels)
		decoder.Decoder.Threads(2)
		decoder.Decoder.FrameThreads(1)
		next = func(keep bool) (image.Image, error) {
			f, _, e := decoder.Next()
			if f == nil || e != nil {
				return nil, io.EOF
			}
			defer f.Release()
			if !keep {
				return nil, nil
			}
			return hevcPicture(f, motionEdge), nil
		}
	default:
		return nil
	}
	total := min(t.Len(), motionFrameLimit, max(2, int(math.Ceil(duration*12))))
	// Each retained frame owns its pixels. Encode it while decoding the
	// next sample, keeping at most one encoder and one pending result.
	// The buffered channel also lets the encoder finish on cancellation.
	encoded := make(chan []byte, 1)
	encode := func(img image.Image) {
		var buf []byte
		defer func() {
			if recover() != nil {
				buf = nil
			}
			encoded <- buf
		}()
		buf = encodePicture(pictureFit(img, motionEdge, rotation), motionEdge)
	}
	var output bytes.Buffer
	appendFrame := func() bool {
		buf := <-encoded
		if len(buf) == 0 || output.Len()+len(buf)+4 > motionPacketLimit {
			return false
		}
		output.Write(binary.BigEndian.AppendUint32(nil, uint32(len(buf))))
		output.Write(buf)
		return true
	}
	count := 0
	for i := 0; i < t.Len() && count < total; i++ {
		if ctx.Err() != nil {
			return nil
		}
		img, err := next(i >= count*t.Len()/total)
		if err != nil {
			break
		}
		if img == nil {
			continue
		}
		if count > 0 && !appendFrame() {
			return nil
		}
		go encode(img)
		count++
	}
	if count < 2 || !appendFrame() || ctx.Err() != nil {
		return nil
	}
	return output.Bytes()
}
