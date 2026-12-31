package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image/jpeg"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func photoBundle(t *testing.T, method uint16, still, clip []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	pack := zip.NewWriter(&buf)
	for _, file := range []struct {
		name string
		data []byte
	}{
		{"__MACOSX/._frame.JPG", []byte("Ignored")},
		{"frame.JPG", still},
		{"clip.MOV", clip},
	} {
		w, err := pack.CreateHeader(&zip.FileHeader{Name: file.name, Method: method})
		must(t, err)
		_, err = w.Write(file.data)
		must(t, err)
	}
	must(t, pack.Close())
	return buf.Bytes()
}

func TestMotionPackagesAndCameraExports(t *testing.T) {
	dir, s := seed(t)
	movie, still := motionFixture(t, dir)
	files := map[string][]byte{
		"山谷.LIVP":      photoBundle(t, zip.Store, still, movie),
		"动图.livephoto": photoBundle(t, zip.Deflate, still, movie),
		"动态.live":      bytes.Join([][]byte{still, movie}, nil),
		"相机.jpg":       bytes.Join([][]byte{still, []byte("MotionPhoto_Data"), movie, []byte("SEFT")}, nil),
	}
	share := s.shares[0].ID
	for name, data := range files {
		must(t, os.WriteFile(filepath.Join(dir, name), data, 0600))
		q := "?share=" + share + "&path=" + url.QueryEscape(name)
		original := invoke(s, "GET", "/api/file"+q+"&download=1", "", nil)
		if original.Code != 200 || !bytes.Equal(original.Body.Bytes(), data) {
			t.Fatal("changed original", name)
		}
		for _, size := range []string{"thumb", "preview"} {
			image := invoke(s, "GET", "/api/file"+q+"&"+size+"=1", "", nil)
			config, err := jpeg.DecodeConfig(image.Body)
			must(t, err)
			if image.Code != 200 || config.Width < 100 || (size == "thumb" && max(config.Width, config.Height) > thumbEdge) {
				t.Fatal(name, size, config)
			}
		}
		motion := "/api/motion" + q
		var info struct {
			Embedded bool
			Version  string
			Duration float64
		}
		res := invoke(s, "GET", motion, "", nil)
		must(t, json.Unmarshal(res.Body.Bytes(), &info))
		if !info.Embedded || info.Version == "" || info.Duration != 6 {
			t.Fatal(name, info)
		}
		video := motion + "&version=" + url.QueryEscape(info.Version) + "&mode=video"
		got := invoke(s, "GET", video, "", nil)
		if got.Code != 200 || !bytes.Equal(got.Body.Bytes(), movie) {
			t.Fatal(name, "video", got.Code, got.Body.Len(), len(movie))
		}
		part := invoke(s, "GET", video, "", nil, func(r *http.Request) { r.Header.Set("Range", "bytes=17-90") })
		if part.Code != 206 || !bytes.Equal(part.Body.Bytes(), movie[17:91]) {
			t.Fatal("wrong movie range", name)
		}
		if stale := invoke(s, "GET", motion+"&mode=video&version=old", "", nil); stale.Code != 204 {
			t.Fatal("stale", name)
		}
	}
	// A camera can put an MP4 in an HEIF mpvd box instead of XMP.
	sample := []byte("\x00\x00\x00\x10ftypheic\x00\x00\x00\x00")
	sample = binary.BigEndian.AppendUint32(sample, uint32(8+len(movie)))
	sample = append(sample, "mpvd"...)
	sample = append(sample, movie...)
	offset, n := embeddedMovie(bytes.NewReader(sample), int64(len(sample)))
	if offset != 24 || int(n) != len(movie) {
		t.Fatal("HEIF mpvd", offset, n)
	}
	for name, data := range map[string][]byte{
		"plain.jpg":      still,
		"broken.live":    []byte("Not a live photo"),
		"invalid.livp":   photoBundle(t, zip.Deflate, still, []byte("invalid movie")),
		"truncated.livp": files["山谷.LIVP"][:3456],
		"wrong.zip":      files["山谷.LIVP"],
	} {
		must(t, os.WriteFile(filepath.Join(dir, name), data, 0600))
		res := invoke(s, "GET", "/api/motion?share="+share+"&path="+url.QueryEscape(name)+"&mode=video", "", nil)
		if res.Code != 204 || res.Body.Len() != 0 {
			t.Fatal("unexpected movie", name)
		}
	}
}

func TestClipboardLivePhoto(t *testing.T) {
	dir, s := seed(t)
	clip, still := motionFixture(t, dir)
	data := photoBundle(t, zip.Deflate, still, clip)
	w := invoke(s, "POST", "/api/clip-file?name=export.livp", string(data), nil, binaryClip)
	var board clipBoard
	must(t, json.Unmarshal(w.Body.Bytes(), &board))
	if w.Code != 201 || len(board.Items) != 1 {
		t.Fatal("clipboard upload", w.Code)
	}
	item := board.Items[0].ID
	route := "/api/clip-file?id=" + url.QueryEscape(item) + "&motion=1"
	if meta := invoke(s, "GET", route, "", nil); meta.Code != 200 || !bytes.Contains(meta.Body.Bytes(), []byte(item)) {
		t.Fatal("motion metadata", meta.Code)
	}
	video := invoke(s, "GET", route+"&mode=video&version="+url.QueryEscape(item), "", nil)
	if video.Code != 200 || !bytes.Equal(video.Body.Bytes(), clip) {
		t.Fatal("bad clipboard motion", video.Code)
	}
	s.board.Items[0].At = 1
	if expired := invoke(s, "GET", route+"&mode=video", "", nil); expired.Code != 404 {
		t.Fatal("expired live photo still visible")
	}
}

func TestMotionExtentKeepsLaterFragments(t *testing.T) {
	media := []byte("\x00\x00\x00\x08ftyp\x00\x00\x00\x08moov\x00\x00\x00\x08mdat\x00\x00\x00\x08moof\x00\x00\x00\x08mdat")
	for _, suffix := range []string{"", "SEFT", "\x00\x00\x00\x08SEFT"} {
		packet := append([]byte("offset"), media...)
		packet = append(packet, suffix...)
		if got := motionExtent(bytes.NewReader(packet), 6, int64(len(packet))); got != int64(len(media)) {
			t.Fatal("bad motion photo length", got, len(media))
		}
	}
}
