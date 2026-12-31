package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

func TestOrdinaryLiveUpload(t *testing.T) {
	dir, s := seed(t)
	movie, still := motionFixture(t, dir)
	share := s.shares[0].ID
	photo := string(still)
	body := photo + string(movie)
	specs := "&photoBytes=" + strconv.Itoa(len(photo)) + "&clip=mov"
	pair := "/api/upload-live?share=" + share + "&name="
	upload := func(uri, data string, code int) []byte {
		t.Helper()
		r := invoke(s, "POST", uri, data, nil, func(req *http.Request) { req.Header.Set("Content-Type", "application/octet-stream") })
		if r.Code != code {
			t.Fatalf("upload %s: got %d %s", uri, r.Code, r.Body.String())
		}
		return r.Body.Bytes()
	}
	play := func(name string) {
		t.Helper()
		q := "?share=" + share + "&path=" + url.QueryEscape(name)
		res := invoke(s, "GET", "/api/motion"+q+"&mode=video", "", nil)
		if res.Code != 200 || !bytes.Equal(res.Body.Bytes(), movie) {
			t.Fatalf("%s: expected original clip, HTTP %d", name, res.Code)
		}
	}
	upload(pair+"one.livp"+specs, body, 403)
	s.shares[0].Upload = true
	name := "一张照片.livp"
	var saved struct {
		Size int64
		Name string
	}
	must(t, json.Unmarshal(upload(pair+url.QueryEscape(name)+specs, body, 201), &saved))
	info, err := os.Stat(filepath.Join(dir, name))
	must(t, err)
	if saved.Size != info.Size() || saved.Name != name || saved.Size <= int64(len(body)) {
		t.Fatal(saved)
	}
	upload(pair+url.QueryEscape(name)+specs, body, 409)
	play(name)
	z, err := zip.OpenReader(filepath.Join(dir, name))
	must(t, err)
	defer z.Close()
	if len(z.File) != 2 {
		t.Fatal("extra files")
	}
	for _, member := range z.File {
		want := map[string][]byte{"IMG.jpg": still, "IMG.mov": movie}[member.Name]
		r, err := member.Open()
		must(t, err)
		data, err := io.ReadAll(r)
		must(t, err)
		must(t, r.Close())
		if member.Method != zip.Store || !bytes.Equal(data, want) {
			t.Errorf("changed original %q", member.Name)
		}
	}
	for _, test := range []struct{ name, spec, data string }{
		{"bad.livp", specs, photo + "this is not a video at all"},
		{"bad.jpg", specs, body},
		{"bad.livp", "&photoBytes=-1&clip=mov", body},
		{"bad.livp", "&photoBytes=100&clip=../mov", body},
		{"bad.livp", "&photoBytes=9223372036854775807&clip=mov", body},
		{"bad.livp", specs, string(make([]byte, len(still))) + string(movie)},
	} {
		upload(pair+test.name+test.spec, test.data, 400)
		if _, err := os.Stat(filepath.Join(dir, test.name)); !os.IsNotExist(err) {
			t.Fatal("bad package was published")
		}
	}
	for _, ext := range []string{".jpg", ".live", ".livp"} {
		name := "single" + ext
		data := body
		if ext == ".livp" {
			data = string(photoBundle(t, zip.Deflate, still, movie))
		}
		upload("/api/upload?share="+share+"&name="+name, data, 201)
		b, err := os.ReadFile(filepath.Join(dir, name))
		must(t, err)
		if string(b) != data {
			t.Error("changed single file:", name)
		}
		play(name)
	}
	upload("/api/upload?share="+share+"&name=static.jpg", photo, 201)
	res := invoke(s, "GET", "/api/motion?share="+share+"&path=static.jpg", "", nil)
	if res.Code != 204 {
		t.Fatal("invented motion for a still photo", res.Code)
	}
}
