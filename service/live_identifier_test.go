package main

import (
	"bytes"
	"encoding/binary"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

func taggedCover(still []byte, id string) []byte {
	note := make([]byte, 69)
	copy(note, "Apple iOS\x00")
	copy(note[12:], "MM")
	binary.BigEndian.PutUint16(note[14:], 1)
	binary.BigEndian.PutUint16(note[16:], 17)
	binary.BigEndian.PutUint16(note[18:], 2)
	binary.BigEndian.PutUint32(note[20:], 37)
	binary.BigEndian.PutUint32(note[24:], 32)
	copy(note[32:], id)
	return bytes.Join([][]byte{still[:2], {0xff, 0xe1, 0, 71}, note, still[2:]}, nil)
}

func taggedClip(movie []byte, id string) []byte {
	box := func(name string, contents ...[]byte) []byte {
		b := append([]byte{0, 0, 0, 0}, name...)
		b = append(b, bytes.Join(contents, nil)...)
		binary.BigEndian.PutUint32(b, uint32(len(b)))
		return b
	}
	keys := box("keys", []byte{0, 0, 0, 0, 0, 0, 0, 2}, box("mdta", []byte("other")), box("mdta", []byte("com.apple.quicktime.content.identifier")))
	values := box("ilst", box("\x00\x00\x00\x02", box("data", make([]byte, 8), []byte(id))))
	// Preserve the original sample offsets by replacing the old moov with
	// a same-length free box and appending the extended index at EOF.
	start, end := liveBox(bytes.NewReader(movie), 0, int64(len(movie)), "moov")
	b := bytes.Clone(movie)
	copy(b[start-4:], "free")
	return append(b, box("moov", movie[start:end], box("meta", make([]byte, 4), keys, values))...)
}

func TestAppleCaptureIdentity(t *testing.T) {
	dir, s := seed(t)
	movie, still := motionFixture(t, dir)
	a, b := "E2928201-1907-11EF-8C1A-0242AC120002", "A2222222-1907-11EF-8C1A-0242AC120001"
	cover := taggedCover(still, a)
	right, wrong := taggedClip(movie, "e2928201-1907-11ef-8c1a-0242ac120002"), taggedClip(movie, b)
	folder := filepath.Join(dir, "相册")
	must(t, os.Mkdir(folder, 0700))
	write := func(name string, data []byte) { must(t, os.WriteFile(filepath.Join(folder, name), data, 0600)) }
	write("原件.jpg", cover)
	write("原件.MOV", wrong)
	target := "/api/motion?share=" + s.shares[0].ID + "&path=" + url.QueryEscape("相册/原件.jpg") + "&mode=video"
	check := func(code int) {
		t.Helper()
		got := invoke(s, "GET", target, "", nil)
		if got.Code != code || code == 200 && !bytes.Equal(got.Body.Bytes(), right) {
			t.Fatalf("wanted %d, got %d (%d bytes)", code, got.Code, got.Body.Len())
		}
	}
	check(204)
	must(t, os.WriteFile(filepath.Join(dir, "other.MOV"), right, 0600))
	check(204)
	write("Export_545.MOV", right)
	check(200)
	write("duplicate.mp4", right)
	check(204)
	must(t, os.Remove(filepath.Join(folder, "duplicate.mp4")))
	check(200)
	s.shares[0].Upload = true
	api := "/api/upload-live?name=camera.livp&clip=mov&share=" + s.shares[0].ID + "&photoBytes=" + strconv.Itoa(len(cover))
	if bad := invoke(s, "POST", api, string(cover)+string(wrong), nil); bad.Code != 400 {
		t.Fatal("mixed different captures", bad.Code)
	}
	if good := invoke(s, "POST", api, string(cover)+string(right), nil); good.Code != 201 {
		t.Fatal("matching pair", good.Code)
	}
}

func TestMotionInHEIFWithAndWithoutMPVD(t *testing.T) {
	movie, _ := motionFixture(t, t.TempDir())
	head := []byte("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic")
	box := []byte("\x00\x00\x00\x00mpvd")
	binary.BigEndian.PutUint32(box, uint32(len(movie)+len(box)))
	for _, extra := range [][]byte{nil, box} {
		f := bytes.Join([][]byte{head, extra, movie}, nil)
		reader := bytes.NewReader(f)
		off, n := embeddedMovie(reader, int64(len(f)))
		if off != int64(len(head)+len(extra)) || n != int64(len(movie)) {
			t.Fatal(off, n)
		}
		part, ok := liveStill(t.Context(), reader, int64(len(f)))
		if !ok || part.ext != ".heic" {
			t.Fatal("missing HEIF cover")
		}
	}
}
