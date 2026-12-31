package main

import (
	"bytes"
	"github.com/gen2brain/h265/heic"
	"image"
	"image/color"
	"image/jpeg"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func checkPicture(t *testing.T, s *sharedServer, path string, full bool) []byte {
	t.Helper()
	kind := "thumb"
	edge := thumbEdge
	if full {
		kind = "preview"
		edge = viewEdge
	}
	url := "/api/file?share=" + s.shares[0].ID + "&path=" + url.QueryEscape(path) + "&" + kind + "=1"
	w := invoke(s, "GET", url, "", nil)
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatal(path, w.Code, w.Body.Len())
	}
	pic, err := jpeg.Decode(bytes.NewReader(w.Body.Bytes()))
	if err != nil || pic.Bounds().Dx() > edge || pic.Bounds().Dy() > edge {
		t.Fatal(path, err)
	}
	t.Logf("%s -> %v, %d bytes", path, pic.Bounds(), w.Body.Len())
	return w.Body.Bytes()
}
func TestCameraAndVideoThumbnails(t *testing.T) {
	dir, s := seed(t)
	img := image.NewRGBA(image.Rect(0, 0, 384, 288))
	for y := range 288 {
		for x := range 384 {
			img.Set(x, y, color.RGBA{byte(x), byte(y), 99, 255})
		}
	}
	var b bytes.Buffer
	must(t, heic.Encode(&b, img))
	must(t, os.WriteFile(filepath.Join(dir, "拍照.heic"), b.Bytes(), 0600))
	checkPicture(t, s, "拍照.heic", false)
	checkPicture(t, s, "拍照.heic", true)
	vid, err := os.ReadFile(filepath.Join("..", "web", "public", "samples", "waves.mp4"))
	must(t, err)
	must(t, os.WriteFile(filepath.Join(dir, "电影.mp4"), vid, 0600))
	pic := checkPicture(t, s, "电影.mp4", false)
	if len(pic) < 1100 {
		t.Fatal("expected nonempty video frame")
	}
	if extra := os.Getenv("PF_HEVC_CLIP"); extra != "" {
		clip, err := os.ReadFile(extra)
		must(t, err)
		must(t, os.WriteFile(filepath.Join(dir, "相机.mov"), clip, 0600))
		checkPicture(t, s, "相机.mov", false)
	}
	if extra := os.Getenv("PF_MORE_MEDIA"); extra != "" {
		for _, name := range []string{"vp9.webm", "vp8.webm", "mpeg4.avi", "photo.avif", "portrait.mov"} {
			data, e := os.ReadFile(filepath.Join(extra, name))
			must(t, e)
			must(t, os.WriteFile(filepath.Join(dir, name), data, 0600))
			checkPicture(t, s, name, false)
		}
	}
	must(t, os.WriteFile(filepath.Join(dir, "电影.mp4"), []byte("not a video"), 0600))
	if w := invoke(s, "GET", "/api/file?share="+s.shares[0].ID+"&path="+url.QueryEscape("电影.mp4")+"&thumb=1", "", nil); w.Code != 204 {
		t.Fatal("stale cache")
	}
}
func TestLargeCameraOriginal(t *testing.T) {
	if os.Getenv("PF_FULL_MEDIA_TEST") != "1" {
		t.Skip("large media test")
	}
	dir, s := seed(t)
	// 48.8 megapixel synthetic camera noise, over both old limits.
	img := image.NewGray(image.Rect(0, 0, 8064, 6048))
	n := uint32(71)
	for j := range img.Pix {
		n = n*1664525 + 1013904223
		img.Pix[j] = byte(n >> 24)
	}
	file, err := os.Create(filepath.Join(dir, "48MP.jpg"))
	must(t, err)
	must(t, jpeg.Encode(file, img, &jpeg.Options{Quality: 92}))
	info, err := file.Stat()
	must(t, err)
	must(t, file.Close())
	if info.Size() < 20<<20 {
		t.Fatal(info.Size())
	}
	t.Logf("%d byte input", info.Size())
	// Send overlapping list requests like two grid views. Requests for
	// the same revision share the result even when the cache started cold.
	var pending sync.WaitGroup
	for range 8 {
		pending.Go(func() {
			w := invoke(s, "GET", "/api/file?share="+s.shares[0].ID+"&path=48MP.jpg&thumb=1", "", nil)
			if w.Code != 200 || w.Body.Len() == 0 {
				t.Errorf("concurrent preview status %d", w.Code)
			}
		})
	}
	pending.Wait()
	first := checkPicture(t, s, "48MP.jpg", false)
	if !bytes.Equal(first, checkPicture(t, s, "48MP.jpg", false)) {
		t.Fatal("cache drift")
	}
	checkPicture(t, s, "48MP.jpg", true)
}
