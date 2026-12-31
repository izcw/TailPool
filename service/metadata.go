package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/xml"
	"image"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gen2brain/demux/avi"
	"github.com/gen2brain/demux/mkv"
	"github.com/gen2brain/demux/mp4"
	"github.com/gen2brain/h265/heic"
)

type fields map[string]any

// Parse a bounded amount of data from the already authorized file.
// Large archives and media indexes simply fall back to basic details.
type metadataReader struct {
	previewReader
	remaining int
}

func (r *metadataReader) ReadAt(p []byte, off int64) (int, error) {
	if len(p) > r.remaining {
		return 0, io.ErrUnexpectedEOF
	}
	r.remaining -= len(p)
	return r.previewReader.ReadAt(p, off)
}

var infoSlots = make(chan struct{}, 2)

// Count only visible immediate children. Never traverse a subdirectory
// just because it was selected, and cap work in very large libraries.
func folderDetails(ctx context.Context, f *os.File, st fs.FileInfo) fields {
	out := fields{"changed": st.ModTime().UnixMilli()}
	deadline := time.Now().Add(250 * time.Millisecond)
	count := 0
	for seen := 0; seen < 4096 && time.Now().Before(deadline); {
		if ctx.Err() != nil {
			return nil
		}
		batch, err := f.ReadDir(128)
		seen += len(batch)
		for _, entry := range batch {
			if !component(entry.Name()) {
				continue
			}
			info, e := entry.Info()
			if e == nil && !redirect(info) && (info.IsDir() || info.Mode().IsRegular()) {
				count++
			}
		}
		if err == io.EOF {
			out["count"] = count
			return out
		}
		if err != nil {
			return out
		}
	}
	if count > 0 {
		out["count"] = count
		out["partial"] = true
	}
	return out
}

func (s *share) metadata(w http.ResponseWriter, r *http.Request) {
	folder := r.URL.Query().Get("folder") == "1"
	name, err := s.resolve(r.URL.Query().Get("path"), folder)
	if err != nil {
		fileProblem(w, err)
		return
	}
	f, err := s.dir.Open(name)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || (!folder && !st.Mode().IsRegular()) || (folder && !st.IsDir()) {
		fileProblem(w, fs.ErrPermission)
		return
	}
	var out fields
	if folder {
		out = folderDetails(r.Context(), f, st)
	} else {
		out = collectMetadata(r.Context(), f, name, st.Size(), st.ModTime().UnixMilli())
	}
	if out == nil {
		problem(w, 503, "暂时无法读取文件信息。")
		return
	}
	if created := createdMillis(f, st); created > 0 {
		out["created"] = created
	}
	if !folder && r.URL.Query().Get("sample") == "1" && textFile(name) {
		// An inspector never needs to request the whole text file. Return
		// plain UTF-8 only and never split a character at the byte boundary.
		const sampleLimit = 2048
		if b, e := io.ReadAll(io.NewSectionReader(f, 0, sampleLimit)); e == nil {
			if st.Size() > sampleLimit {
				for i := 0; i < utf8.UTFMax-1 && len(b) > 0 && !utf8.Valid(b); i++ {
					b = b[:len(b)-1]
				}
			}
			if utf8.Valid(b) && bytes.IndexByte(b, 0) < 0 {
				sample := strings.TrimPrefix(string(b), "\ufeff")
				out["sample"] = sample
				out["encoding"] = "UTF-8"
				if st.Size() <= sampleLimit {
					out["characters"] = utf8.RuneCountInString(sample)
					lines := 0
					if sample != "" {
						lines = 1 + strings.Count(sample, "\n") + strings.Count(sample, "\r") - strings.Count(sample, "\r\n")
					}
					out["lines"] = lines
				}
			}
		}
	}
	if r.Context().Err() != nil {
		return
	}
	if now, err := f.Stat(); err != nil || tag(now) != tag(st) {
		problem(w, 409, "文件已更改，请重新打开。")
		return
	}
	respond(w, 200, out)
}

func collectMetadata(parent context.Context, f io.ReaderAt, name string, size, changed int64) fields {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	select {
	case infoSlots <- struct{}{}:
		defer func() { <-infoSlots }()
	case <-ctx.Done():
		return nil
	}
	ext := strings.ToLower(filepath.Ext(name))
	typ, _, _ := mime.ParseMediaType(mime.TypeByExtension(ext))
	if media[ext] != "" {
		typ = media[ext]
	}
	out := fields{"size": size, "changed": changed, "mime": typ}
	if livePackage(name) {
		cover, ok := liveStill(ctx, f, size)
		if !ok {
			return out
		}
		f, size, ext = cover.reader, cover.length, cover.ext
	}
	reader := &metadataReader{previewReader{ctx, f}, 16 << 20}
	readDetails(reader, size, ext, out)
	return out
}

func readDetails(r io.ReaderAt, n int64, ext string, out fields) {
	// Unsupported or corrupt metadata must not affect the file viewer.
	defer func() { _ = recover() }()
	src := func() *io.SectionReader { return io.NewSectionReader(r, 0, n) }
	dimensions := func(w, h, orientation int) {
		if orientation >= 5 && orientation <= 8 {
			w, h = h, w
		}
		if w > 0 && h > 0 {
			out["width"] = w
			out["height"] = h
		}
	}
	switch ext {
	case ".jpg", ".jpe", ".jpeg", ".heif", ".heic", ".hif", ".png", ".gif", ".webp", ".avif", ".bmp", ".tif", ".tiff":
		var exif []byte
		var cfg image.Config
		var err error
		if ext == ".heic" || ext == ".heif" || ext == ".hif" {
			cfg, err = heic.DecodeConfig(src())
			exif, _ = heic.RawExif(src())
		} else {
			cfg, _, err = image.DecodeConfig(io.LimitReader(src(), 2<<20))
			switch ext {
			case ".jpeg", ".jpg", ".jpe":
				exif = jpegEXIF(src())
			case ".png", ".webp":
				exif = chunkEXIF(r, n, ext == ".webp")
			case ".tiff", ".tif":
				exif, _ = io.ReadAll(io.LimitReader(src(), 1<<20))
			case ".avif":
				exif, _ = heic.RawExif(src())
			}
		}
		rotation := cameraTags(exif, out)
		if err == nil {
			dimensions(cfg.Width, cfg.Height, rotation)
		}
	case ".mp4", ".mov", ".m4v", ".m4a", ".3gp":
		f, err := mp4.Open(r, n)
		if err != nil {
			return
		}
		var length float64
		for _, t := range []*mp4.Track{f.Video(), f.Audio()} {
			if t == nil {
				continue
			}
			duration := 0.0
			if t.Len() > 0 && t.Timescale != 0 {
				last := t.Info(t.Len() - 1)
				duration = float64(last.DTS+int64(last.Duration)-t.Info(0).DTS) / float64(t.Timescale)
				length = max(length, duration)
			}
			if t.Handler == "vide" {
				dimensions(t.Width, t.Height, trackOrientation(r, n, t.ID))
				out["video"] = codecName(t.Codec)
				if duration > 0 {
					out["fps"] = float64(t.Len()) / duration
				}
			} else {
				out["audio"] = codecName(t.Codec)
				if len(t.Entries) > 0 {
					out["channels"] = t.Entries[0].Channels
					out["sampleRate"] = t.Entries[0].SampleRate
				}
			}
		}
		if length > 0 {
			out["seconds"] = length
		}
	case ".webm", ".mkv":
		f, err := mkv.Open(r, n)
		if err != nil {
			return
		}
		if f.Duration > 0 {
			out["seconds"] = f.Duration.Seconds()
		}
		if v := f.Video(); v != nil {
			dimensions(v.Width, v.Height, 1)
			out["video"] = codecName(v.Codec)
			if v.DefaultDuration > 0 {
				out["fps"] = 1 / v.DefaultDuration.Seconds()
			}
		}
		if a := f.Audio(); a != nil {
			out["audio"] = codecName(a.Codec)
		}
	case ".avi":
		f, err := avi.Open(r, n)
		if err != nil {
			return
		}
		dimensions(f.Width, f.Height, 1)
		if v := f.Video(); v != nil {
			out["video"] = codecName(v.Handler)
		}
		if f.MicroSecPerFrame > 0 {
			out["seconds"] = float64(f.TotalFrames) * float64(f.MicroSecPerFrame) / 1e6
			out["fps"] = 1e6 / float64(f.MicroSecPerFrame)
		}
	case ".wav", ".flac", ".mp3", ".aac", ".ogg":
		audioDetails(src(), n, ext, out)
	case ".zip", ".docx", ".pptx", ".xlsx", ".odt", ".ods", ".odp", ".epub":
		archiveDetails(r, n, ext, out)
	}
}
func codecName(s string) string {
	switch s {
	case "avc1", "avc3", "V_MPEG4/ISO/AVC", "H264":
		return "H.264 / AVC"
	case "hvc1", "hev1", "V_MPEGH/ISO/HEVC":
		return "H.265 / HEVC"
	case "vp09", "V_VP9", "VP90":
		return "VP9"
	case "vp08", "V_VP8", "VP80":
		return "VP8"
	case "av01", "V_AV1":
		return "AV1"
	case "mp4a":
		return "MPEG-4 Audio"
	case "A_AAC":
		return "AAC"
	case "A_OPUS":
		return "Opus"
	case "A_VORBIS":
		return "Vorbis"
	}
	return fieldText(s)
}
func archiveDetails(r io.ReaderAt, n int64, ext string, out fields) {
	z, err := zip.NewReader(r, n)
	if err != nil || len(z.File) > 20000 {
		return
	}
	var files, slides int
	var total uint64
	protected := false
	for _, f := range z.File {
		if strings.HasSuffix(f.Name, "/") {
			continue
		}
		files++
		if f.UncompressedSize64 > 1<<48 {
			return
		}
		total += f.UncompressedSize64
		if f.Flags&1 != 0 {
			protected = true
		}
		if ext == ".pptx" && strings.HasPrefix(f.Name, "ppt/slides/slide") && strings.HasSuffix(f.Name, ".xml") {
			slides++
		}
		if ext == ".zip" || f.UncompressedSize64 > 512<<10 || f.CompressedSize64 > 512<<10 {
			continue
		}
		if f.Name != "docProps/core.xml" && f.Name != "xl/workbook.xml" && f.Name != "docProps/app.xml" {
			continue
		}
		part, err := f.Open()
		if err != nil {
			continue
		}
		body, err := io.ReadAll(io.LimitReader(part, 512<<10))
		_ = part.Close()
		if err != nil {
			continue
		}
		var props struct {
			Title  string `xml:"title"`
			Author string `xml:"creator"`
			Pages  int    `xml:"Pages"`
			Words  int    `xml:"Words"`
			Sheets []struct {
				Name string `xml:"name,attr"`
			} `xml:"sheets>sheet"`
		}
		if xml.Unmarshal(body, &props) != nil {
			continue
		}
		if props.Title != "" {
			out["title"] = fieldText(props.Title)
		}
		if props.Author != "" {
			out["author"] = fieldText(props.Author)
		}
		if ext == ".xlsx" && len(props.Sheets) > 0 {
			out["sheets"] = len(props.Sheets)
		}
		if ext == ".docx" {
			if props.Pages > 0 {
				out["pages"] = props.Pages
			}
			if props.Words > 0 {
				out["words"] = props.Words
			}
		}
	}
	if slides > 0 {
		out["slides"] = slides
	}
	if ext == ".zip" || ext == ".epub" {
		out["files"] = files
		out["expanded"] = total
		out["encrypted"] = protected
	}
}
func audioDetails(src io.Reader, length int64, ext string, out fields) {
	buf, _ := io.ReadAll(io.LimitReader(src, 512<<10))
	if len(buf) < 12 {
		return
	}
	if ext == ".flac" && len(buf) >= 42 && string(buf[:4]) == "fLaC" && buf[4]&127 == 0 {
		b := binary.BigEndian.Uint64(buf[18:26])
		rate := b >> 44
		out["sampleRate"] = rate
		out["channels"] = 1 + (b>>41)&7
		out["bits"] = 1 + (b>>36)&31
		if rate > 0 {
			out["seconds"] = float64(b&0xfffffffff) / float64(rate)
		}
		out["audio"] = "FLAC"
	}
	if ext == ".wav" && string(buf[:4]) == "RIFF" && string(buf[8:12]) == "WAVE" {
		order := binary.LittleEndian
		var bytesPerSec uint32
		for at := 12; at <= len(buf)-8; {
			name := string(buf[at : at+4])
			size := int(order.Uint32(buf[at+4:]))
			at += 8
			if name == "fmt " && size >= 16 && at <= len(buf)-16 {
				if order.Uint16(buf[at:]) == 1 {
					out["audio"] = "PCM"
				}
				rate := order.Uint32(buf[at+4:])
				bytesPerSec = order.Uint32(buf[at+8:])
				out["sampleRate"] = rate
				out["channels"] = order.Uint16(buf[at+2:])
				out["bits"] = order.Uint16(buf[at+14:])
			}
			if name == "data" && bytesPerSec > 0 && int64(at+size) <= length {
				out["seconds"] = float64(size) / float64(bytesPerSec)
				break
			}
			at += size + size%2
		}
	}
	if ext == ".mp3" && bytes.HasPrefix(buf, []byte("ID3")) && (buf[3] == 3 || buf[3] == 4) {
		for off := 10; off <= len(buf)-10; {
			field := string(buf[off : off+4])
			n := int(binary.BigEndian.Uint32(buf[off+4:]))
			if buf[3] == 4 {
				n = 0
				for _, b := range buf[off+4 : off+8] {
					n = n<<7 + int(b&127)
				}
			}
			off += 10
			if n <= 0 || off > len(buf)-n {
				break
			}
			if n <= 1024 && (buf[off] == 0 || buf[off] == 3) {
				text := fieldText(string(buf[off+1 : off+n]))
				switch field {
				case "TIT2":
					out["title"] = text
				case "TPE1":
					out["artist"] = text
				case "TALB":
					out["album"] = text
				}
			}
			off += n
		}
	}
}
