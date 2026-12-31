package main

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestAcceptsGzip(t *testing.T) {
	for header, want := range map[string]bool{
		"": false, "br, deflate": false, "xgzip": false, "gzip;q=0, br": false,
		"gzip;q=invalid": false, "GZIP": true, "br, gzip;q=0.5": true,
	} {
		if acceptsGzip(http.Header{"Accept-Encoding": {header}}) != want {
			t.Errorf("Accept-Encoding %q, want gzip=%t", header, want)
		}
	}
}

func TestEmbeddedAssetEncoding(t *testing.T) {
	files, err := fs.Glob(assets, "assets/index-*.js")
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Skip("build the embedded web UI to test its assets")
	}
	name := files[0]
	raw, err := fs.ReadFile(assets, name)
	if err != nil {
		t.Fatal(err)
	}
	fetch := func(method, encoding, byteRange string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "/"+name, nil)
		r.Header.Set("Accept-Encoding", encoding)
		if byteRange != "" {
			r.Header.Set("Range", byteRange)
		}
		w := httptest.NewRecorder()
		web(w, r)
		return w
	}
	for _, enc := range []string{"", "gzip;q=0"} {
		w := fetch("GET", enc, "")
		if w.Code != 200 || w.Header().Get("Content-Encoding") != "" || !bytes.Equal(w.Body.Bytes(), raw) ||
			w.Header().Get("Vary") != "Accept-Encoding" {
			t.Fatalf("identity response changed for %q", enc)
		}
	}
	w := fetch("GET", "gzip", "bytes=10-19")
	if w.Code != 206 || w.Header().Get("Content-Encoding") != "" || !bytes.Equal(w.Body.Bytes(), raw[10:20]) {
		t.Fatal("range must address the original bytes")
	}
	for range 4 {
		t.Run("compressed", func(t *testing.T) {
			t.Parallel()
			w := fetch("GET", "br, gzip", "")
			if w.Code != 200 || w.Header().Get("Content-Encoding") != "gzip" || w.Body.Len() >= len(raw) ||
				w.Header().Get("Vary") != "Accept-Encoding" {
				t.Fatalf("expected compressed asset, got %v", w.Header())
			}
			head := fetch("HEAD", "gzip", "")
			if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Encoding") != "gzip" ||
				head.Header().Get("Content-Length") != strconv.Itoa(w.Body.Len()) {
				t.Fatalf("unexpected HEAD response %v", head.Header())
			}
			reader, err := gzip.NewReader(w.Body)
			if err != nil {
				t.Fatal(err)
			}
			defer reader.Close()
			decoded, err := io.ReadAll(reader)
			if err != nil || !bytes.Equal(decoded, raw) {
				t.Fatalf("compressed asset failed to round-trip: %v", err)
			}
		})
	}
}

func TestComponentUTF16Limit(t *testing.T) {
	for _, name := range []string{strings.Repeat("a", 255), strings.Repeat("图", 255), strings.Repeat("📁", 127) + "a"} {
		if !component(name) || component(name+"a") {
			t.Errorf("incorrect UTF-16 filename limit for %q", name)
		}
	}
}
