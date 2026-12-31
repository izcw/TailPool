package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func motionFixture(t *testing.T, dir string) ([]byte, []byte) {
	t.Helper()
	clip, e := os.ReadFile(filepath.Join("..", "web", "public", "samples", "waves.mp4"))
	must(t, e)
	still, e := os.ReadFile(filepath.Join("..", "web", "public", "samples", "lake.jpg"))
	must(t, e)
	must(t, os.WriteFile(filepath.Join(dir, "潮汐.JPG"), still, 0600))
	must(t, os.WriteFile(filepath.Join(dir, "潮汐.MOV"), clip, 0600))
	return clip, still
}
func TestLivePhotoMotion(t *testing.T) {
	dir, s := seed(t)
	video, still := motionFixture(t, dir)
	share := s.shares[0].ID
	page := invoke(s, "GET", "/api/list?share="+share, "", nil)
	var list struct{ Items []row }
	must(t, json.Unmarshal(page.Body.Bytes(), &list))
	marked := 0
	for _, r := range list.Items {
		if r.Live {
			marked++
			if r.Name != "潮汐.JPG" {
				t.Fatal("unexpected badge", r.Name)
			}
		}
	}
	if marked != 1 {
		t.Fatal("missing live badge")
	}
	target := "/api/motion?share=" + share + "&path=" + url.QueryEscape("潮汐.JPG")
	info := invoke(s, "GET", target, "", nil)
	var meta struct {
		Version, Codec string
		Duration       float64
		Embedded       bool
	}
	must(t, json.Unmarshal(info.Body.Bytes(), &meta))
	if info.Code != 200 || meta.Version == "" || meta.Duration != 6 || meta.Codec != "avc1" || meta.Embedded {
		t.Fatal(info.Body.String())
	}
	query := target + "&version=" + meta.Version
	part := invoke(s, "GET", query+"&mode=video", "", nil, func(r *http.Request) { r.Header.Set("Range", "bytes=0-63") })
	if part.Code != 206 || !bytes.Equal(part.Body.Bytes(), video[:64]) || part.Header().Get("Content-Type") != "video/mp4" {
		t.Fatal(part.Code)
	}
	frames := invoke(s, "GET", query+"&mode=frames", "", nil)
	n := 0
	for packet := frames.Body.Bytes(); len(packet) > 0; {
		size := int(binary.BigEndian.Uint32(packet))
		packet = packet[4:]
		if size > len(packet) {
			t.Fatal("truncated frame")
		}
		pic, err := jpeg.DecodeConfig(bytes.NewReader(packet[:size]))
		must(t, err)
		if max(pic.Width, pic.Height) > motionEdge {
			t.Fatal("frame too large")
		}
		n++
		packet = packet[size:]
	}
	if frames.Code != 200 || n < 3 || n > motionFrameLimit {
		t.Fatalf("fallback status %d, frames %d", frames.Code, n)
	}
	t.Log("frames", n)
	for _, bad := range []string{target + "&version=changed&mode=video", target + "&v=0", "/api/motion?share=" + share + "&path=page.html", "/api/motion?share=" + share + "&path=../a.jpg"} {
		if res := invoke(s, "GET", bad, "", nil); res.Code != 204 || res.Body.Len() != 0 {
			t.Fatal("invalid clip exposed", bad)
		}
	}
	// A single JPEG with an XMP Motion Photo tail must expose the MP4 section only.
	for i, xml := range []string{`GCamera:MicroVideoOffset="%d"`, `<Container:Item Item:Length="%d" Item:Semantic="MotionPhoto"/>`} {
		data := []byte(fmt.Sprintf(xml, len(video)))
		buf := binary.BigEndian.AppendUint16([]byte{0xff, 0xd8, 0xff, 0xe1}, uint16(len(data)+2))
		buf = append(buf, data...)
		buf = append(buf, still[2:]...)
		filename := fmt.Sprintf("embedded-%d.jpg", i)
		must(t, os.WriteFile(filepath.Join(dir, filename), append(buf, video...), 0600))
		got := invoke(s, "GET", "/api/motion?share="+share+"&path="+filename+"&mode=video", "", nil)
		if got.Code != 200 || !bytes.Equal(video, got.Body.Bytes()) {
			t.Fatal("embedded", got.Code, got.Body.Len())
		}
	}
	must(t, os.Remove(filepath.Join(dir, "潮汐.MOV")))
	if got := invoke(s, "GET", query+"&mode=video", "", nil); got.Code != 204 {
		t.Fatal("missing clip still accessible")
	}
	if err := os.Symlink(filepath.Join(dir, "embedded-0.jpg"), filepath.Join(dir, "潮汐.MOV")); err == nil {
		if got := invoke(s, "GET", target, "", nil); got.Code != 204 {
			t.Fatal("followed symbolic link")
		}
	}
}
