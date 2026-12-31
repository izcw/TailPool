package main

import (
	"encoding/binary"
	"image"
	"image/color"
	"io"
	"time"

	"github.com/gen2brain/demux/avi"
	"github.com/gen2brain/demux/mkv"
	"github.com/gen2brain/demux/mp4"
	"github.com/gen2brain/h264/avc"
	"github.com/gen2brain/h265/hevc"
	"github.com/gen2brain/mpeg4"
	"github.com/gen2brain/vpx/vp8"
	"github.com/gen2brain/vpx/vp9"
	"strings"
)

// Decode an independently decodable frame, never the whole video. The
// container index and sample are read from the already validated file handle.
type syncSample struct {
	at           time.Duration
	data, config []byte
}

func (s syncSample) Len() int                                       { return 1 }
func (s syncSample) SampleTime(int) (time.Duration, bool)           { return s.at, true }
func (s syncSample) SampleData(int, []byte) ([]byte, []byte, error) { return s.data, s.config, nil }

const moviePixels = 14_000_000

func movieFrame(reader io.ReaderAt, length int64, ext string) (image.Image, int) {
	var track avc.Samples
	var size func(int) int
	var codec string
	orientation := 1
	if ext == ".avi" {
		file, err := avi.Open(reader, length)
		if err != nil || file.Video() == nil {
			return nil, 1
		}
		v := file.Video()
		track, codec = v, strings.ToUpper(v.Handler)
		size = func(n int) int { return v.Info(n).Size }
	} else if ext == ".mkv" || ext == ".webm" {
		file, err := mkv.Open(reader, length)
		if err != nil || file.Video() == nil {
			return nil, 1
		}
		v := file.Video()
		track, codec = v, v.Codec
		size = func(n int) int { return v.Info(n).Size }
	} else {
		file, err := mp4.Open(reader, length)
		if err != nil || file.Video() == nil {
			return nil, 1
		}
		v := file.Video()
		track, codec = v, v.Codec
		size = func(n int) int { return v.Info(n).Size }
		orientation = trackOrientation(reader, length, v.ID)
	}
	// Skip opening title fades where possible. Stay near the first second
	// and fall back to the first keyframe for short clips and long GOPs.
	key := -1
	for i := 0; i < min(track.Len(), 300); i++ {
		at, ok := track.SampleTime(i)
		if at > 4*time.Second && key >= 0 {
			break
		}
		if !ok || size(i) <= 0 || size(i) > 20<<20 {
			continue
		}
		key = i
		if at >= 700*time.Millisecond {
			break
		}
	}
	if key < 0 {
		return nil, 1
	}
	data, config, err := track.SampleData(key, nil)
	if err != nil {
		return nil, 1
	}
	at, _ := track.SampleTime(key)
	sample := syncSample{at, data, config}
	switch codec {
	case "V_VP8", "VP80", "vp08":
		if len(data) < 10 {
			return nil, 1
		}
		width := int(binary.LittleEndian.Uint16(data[6:])) & 0x3fff
		height := int(binary.LittleEndian.Uint16(data[8:])) & 0x3fff
		if height <= 0 || width <= 0 || width > moviePixels/height {
			return nil, 1
		}
		var d vp8.Decoder
		f, err := d.DecodeFrame(data)
		if err != nil || f == nil {
			return nil, 1
		}
		return &image.YCbCr{Y: f.Y, Cb: f.U, Cr: f.V, YStride: f.YStride, CStride: f.UVStride, SubsampleRatio: image.YCbCrSubsampleRatio420, Rect: image.Rect(0, 0, f.Width, f.Height)}, orientation
	case "V_VP9", "VP90", "vp09":
		d := vp9.Decoder{Threads: 1, FrameSizeLimit: moviePixels}
		if d.Send(data) != nil {
			return nil, 1
		}
		f, err := d.Receive()
		if err != nil || f == nil {
			return nil, 1
		}
		defer f.Release()
		return vp9Preview(f), orientation
	case "mp4v", "XVID", "FMP4", "DIVX", "DX50", "V_MPEG4/ISO/ASP":
		v, e := mpeg4.NewVideo(sample, codec)
		if e != nil {
			return nil, 1
		}
		f, _, e := v.Next()
		if e != nil || f == nil || f.Height <= 0 || f.Width <= 0 || f.Width > moviePixels/f.Height {
			return nil, 1
		}
		return &image.YCbCr{Y: f.Y, Cb: f.Cb, Cr: f.Cr, YStride: f.StrideY, CStride: f.StrideC, SubsampleRatio: image.YCbCrSubsampleRatio420, Rect: image.Rect(0, 0, f.Width, f.Height)}, orientation
	case "avc1", "avc3", "V_MPEG4/ISO/AVC", "H264", "X264":
		dec, err := avc.NewVideo(sample)
		if err != nil {
			return nil, 1
		}
		dec.Decoder.Threads = 1
		dec.Decoder.SizeLimit = moviePixels
		frame, _, err := dec.Next()
		if err != nil || frame == nil {
			return nil, 1
		}
		defer frame.Release()
		if frame.CropW <= 0 || frame.CropH <= 0 || frame.CropW > moviePixels/frame.CropH {
			return nil, 1
		}
		dst := image.NewRGBA(image.Rect(0, 0, frame.CropW, frame.CropH))
		frame.ToRGBA(dst)
		return dst, orientation
	case "hvc1", "hev1", "V_MPEGH/ISO/HEVC", "HEVC", "H265":
		dec, err := hevc.NewVideo(sample)
		if err != nil {
			return nil, 1
		}
		dec.Decoder.FrameSizeLimit(moviePixels)
		dec.Decoder.Threads(1)
		dec.Decoder.FrameThreads(1)
		frame, _, err := dec.Next()
		if err != nil || frame == nil {
			return nil, 1
		}
		defer frame.Release()
		return hevcPreview(frame), orientation
	}
	return nil, 1
}

func vp9Preview(f *vp9.Picture) image.Image {
	long := max(f.Width, f.Height, thumbEdge)
	w, h := max(1, f.Width*thumbEdge/long), max(1, f.Height*thumbEdge/long)
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	read := func(p, x, y int) byte {
		if p > 0 {
			if f.Layout == 420 || f.Layout == 422 {
				x /= 2
			}
			if f.Layout == 420 || f.Layout == 440 {
				y /= 2
			}
		}
		if f.BitDepth > 8 {
			return byte(binary.NativeEndian.Uint16(f.Data[p][y*f.Stride[p]+x*2:]) >> (f.BitDepth - 8))
		}
		return f.Data[p][y*f.Stride[p]+x]
	}
	for y := range h {
		for x := range w {
			a, b := x*f.Width/w, y*f.Height/h
			r, g, bl := color.YCbCrToRGB(read(0, a, b), read(1, a, b), read(2, a, b))
			out.SetRGBA(x, y, color.RGBA{R: r, G: g, B: bl, A: 255})
		}
	}
	return out
}
func hevcPreview(f *hevc.Picture) image.Image { return hevcPicture(f, thumbEdge) }
func hevcPicture(f *hevc.Picture, edge int) image.Image {
	if f.CropW <= 0 || f.CropH <= 0 || f.CropW > moviePixels/f.CropH || f.Corrupt {
		return nil
	}
	// Sample at preview resolution, including 10-bit phone footage.
	long := max(f.CropW, f.CropH, edge)
	w, h := max(1, f.CropW*edge/long), max(1, f.CropH*edge/long)
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	value := func(a []byte, b []uint16, i, bits int) int {
		if len(b) > 0 {
			return int(b[i]) >> max(0, bits-8)
		}
		return int(a[i])
	}
	for y := range h {
		for x := range w {
			a, b := f.CropX+x*f.CropW/w, f.CropY+y*f.CropH/h
			l := value(f.Y, f.Y16, b*f.StrideY+a, f.BitDepth)
			u, v := 128, 128
			if f.ChromaFormat != 0 {
				if f.ChromaFormat < 3 {
					a /= 2
				}
				if f.ChromaFormat == 1 {
					b /= 2
				}
				idx := b*f.StrideC + a
				u = value(f.Cb, f.Cb16, idx, f.BitDepthC)
				v = value(f.Cr, f.Cr16, idx, f.BitDepthC)
			}
			if !f.FullRange {
				l = min(255, max(0, (l-16)*255/219))
				u = min(255, max(0, (u-128)*255/224+128))
				v = min(255, max(0, (v-128)*255/224+128))
			}
			r, g, blue := color.YCbCrToRGB(byte(l), byte(u), byte(v))
			out.SetRGBA(x, y, color.RGBA{R: r, G: g, B: blue, A: 255})
		}
	}
	return out
}

// iOS stores portrait orientation in the track matrix, not in coded pixels.
// Walk only movie / track headers, skipping the potentially huge mdat box.
func trackOrientation(r io.ReaderAt, length int64, id uint32) int {
	var walk func(int64, int64, int) int
	left := 512
	walk = func(off, end int64, depth int) int {
		for off <= end-8 && left > 0 {
			left--
			var buf [16]byte
			if _, err := r.ReadAt(buf[:8], off); err != nil {
				break
			}
			kind := string(buf[4:8])
			n, header := int64(binary.BigEndian.Uint32(buf[:4])), int64(8)
			if n == 1 {
				if _, err := r.ReadAt(buf[8:], off+8); err != nil {
					break
				}
				n, header = int64(binary.BigEndian.Uint64(buf[8:])), 16
			}
			if n == 0 {
				n = end - off
			}
			if n < header || n > end-off {
				break
			}
			if depth == 0 && kind == "moov" || depth == 1 && kind == "trak" {
				if v := walk(off+header, off+n, depth+1); v > 0 {
					return v
				}
			} else if depth == 2 && kind == "tkhd" && n-header >= 84 {
				var tag [84]byte
				if _, err := r.ReadAt(tag[:], off+header); err != nil {
					break
				}
				pos, mat := 12, 40
				if tag[0] == 1 {
					pos, mat = 20, 52
				}
				if binary.BigEndian.Uint32(tag[pos:]) != id {
					return 0
				}
				get := func(i int) int32 { return int32(binary.BigEndian.Uint32(tag[mat+i:])) }
				switch {
				case get(4) > 0 && get(12) < 0:
					return 6
				case get(4) < 0 && get(12) > 0:
					return 8
				case get(0) < 0 && get(16) < 0:
					return 3
				default:
					return 1
				}
			}
			off += n
		}
		return 0
	}
	return max(1, walk(0, length, 0))
}
