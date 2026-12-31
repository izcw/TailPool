package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Synthetic camera metadata only in the test library. No personal EXIF data.
func photoWithTags(jpeg []byte, order binary.ByteOrder) []byte {
	raw := make([]byte, 8+2+4*12+4+2+11*12+4)
	copy(raw, "II")
	if order == binary.BigEndian {
		copy(raw, "MM")
	}
	u16 := func(at int, v int) { order.PutUint16(raw[at:], uint16(v)) }
	u32 := func(at int, v int) { order.PutUint32(raw[at:], uint32(v)) }
	u16(2, 42)
	u32(4, 8)
	pos := 8
	begin := func(count int) { u16(pos, count); pos += 2 }
	field := func(tag, typ, count int) int {
		at := pos
		u16(at, tag)
		u16(at+2, typ)
		u32(at+4, count)
		pos += 12
		return at + 8
	}
	word := func(tag, v int) { u16(field(tag, 3, 1), v) }
	str := func(tag int, v string) {
		u32(field(tag, 2, len(v)+1), len(raw))
		raw = append(raw, []byte(v+"\x00")...)
	}
	rat := func(tag, a, b int) {
		u32(field(tag, 5, 1), len(raw))
		raw = append(raw, make([]byte, 8)...)
		u32(len(raw)-8, a)
		u32(len(raw)-4, b)
	}
	begin(4)
	str(0x10f, "SONY")
	str(0x110, "ILCE-7M4")
	word(0x112, 1)
	u32(field(0x8769, 4, 1), 8+2+4*12+4)
	pos += 4
	begin(11)
	rat(0x829a, 1, 320)
	rat(0x829d, 56, 10)
	word(0x8827, 100)
	str(0x9003, "2026:12:18 07:42:16")
	word(0x9209, 0)
	rat(0x920a, 35, 1)
	word(0xa001, 1)
	word(0xa403, 0)
	str(0xa434, "FE 24-70mm F2.8 GM II")
	str(0xa431, "Test camera serial number")
	str(0xa435, "Test lens serial number")
	app := append([]byte("Exif\x00\x00"), raw...)
	header := binary.BigEndian.AppendUint16([]byte{0xff, 0xd8, 0xff, 0xe1}, uint16(len(app)+2))
	return append(append(header, app...), jpeg[2:]...)
}
func TestFileDetails(t *testing.T) {
	dir, s := seed(t)
	id := s.shares[0].ID
	uri := func(name string) string { return "/api/metadata?share=" + id + "&path=" + url.QueryEscape(name) }
	check := func(name string, data []byte) fields {
		must(t, os.WriteFile(filepath.Join(dir, name), data, 0600))
		w := invoke(s, "GET", uri(name), "", nil)
		if w.Code != 200 || strings.Contains(w.Body.String(), "serial number") || strings.Contains(w.Body.String(), dir) {
			t.Fatal(name, w.Code, w.Body)
		}
		var v fields
		must(t, json.Unmarshal(w.Body.Bytes(), &v))
		if v["size"] != float64(len(data)) {
			t.Fatal("missing file size", v)
		}
		return v
	}
	sample := func(name string) []byte {
		data, e := os.ReadFile(filepath.Join("..", "web", "public", "samples", name))
		must(t, e)
		return data
	}
	for _, o := range []binary.ByteOrder{binary.BigEndian, binary.LittleEndian} {
		data := photoWithTags(sample("lake.jpg"), o)
		v := check("test.jpg", data)
		if v["iso"] != 100.0 || v["exposure"] != 1./320 || v["focal"] != 35.0 || v["aperture"] != 5.6 || v["lens"] != "FE 24-70mm F2.8 GM II" || v["flash"] != false || v["model"] != "ILCE-7M4" || v["width"] == nil {
			t.Fatal(v)
		}
		tags := jpegEXIF(bytes.NewReader(data))
		for i := range len(tags) {
			cameraTags(tags[:i], fields{})
		}
		for i := range len(tags) {
			invalid := bytes.Clone(tags)
			invalid[i] = 255
			cameraTags(invalid, fields{})
		}
	}
	if v := check("clip.mp4", sample("waves.mp4")); v["width"] == nil || v["seconds"] == nil || v["video"] == nil {
		t.Fatal(v)
	}
	if v := check("test.zip", sample("archive.zip")); v["files"] == nil || v["expanded"] == nil {
		t.Fatal(v)
	}
	if v := check("table.xlsx", sample("budget.xlsx")); v["sheets"] == nil {
		t.Fatal(v)
	}
	if v := check("broken.jpg", []byte("fake JPEG")); v["width"] != nil {
		t.Fatal(v)
	}
	for _, path := range []string{"../notes.txt", "PF-TRASH/obsolete", ""} {
		if w := invoke(s, "GET", uri(path), "", nil); w.Code == 200 {
			t.Fatal(path)
		}
	}
	if w := invoke(s, "GET", uri("test.jpg"), "", nil, func(r *http.Request) { r.RemoteAddr = "100.88.12.12:2222" }); w.Code != 403 {
		t.Fatal("foreign access")
	}
}
