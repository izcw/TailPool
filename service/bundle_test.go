package main

import (
	"archive/zip"
	"bytes"
	"io"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSelectedBundle(t *testing.T) {
	m, dir, id := testDesktop(t)
	must(t, os.Mkdir(filepath.Join(dir, "nested"), 0700))
	must(t, os.WriteFile(filepath.Join(dir, "nested", "分类.txt"), []byte("two"), 0600))
	must(t, os.WriteFile(filepath.Join(dir, "other.txt"), []byte("not selected"), 0600))
	another := t.TempDir()
	must(t, os.WriteFile(filepath.Join(another, "notes.txt"), []byte("second root"), 0600))
	must(t, m.addFolder(another, false))
	first, second := m.cfg.Folders[0], m.cfg.Folders[1]
	cookie := localRequest(m, "GET", "manage/state", "", true, nil).Result().Cookies()[0]
	check := func(q url.Values, want map[string]string) {
		t.Helper()
		target := "library/local/bundle?" + q.Encode()
		if w := localRequest(m, "GET", target, "", false, nil); w.Code != 401 {
			t.Fatal("bundle without authorization", w.Code)
		}
		if w := localRequest(m, "HEAD", target, "", false, cookie); w.Code != 200 || w.Body.Len() != 0 || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") {
			t.Fatal("preflight", w.Code, w.Body.String())
		}
		w := localRequest(m, "GET", target, "", false, cookie)
		if w.Code != 200 || w.Header().Get("Content-Type") != "application/zip" {
			t.Fatal(w.Code, w.Body.String())
		}
		archive, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
		must(t, err)
		got := make(map[string]string)
		for _, file := range archive.File {
			r, e := file.Open()
			must(t, e)
			b, e := io.ReadAll(r)
			must(t, e)
			must(t, r.Close())
			got[file.Name] = string(b)
		}
		if len(archive.File) != len(want) || !maps.Equal(got, want) {
			t.Fatalf("archive = %#v, want %#v", got, want)
		}
	}
	check(url.Values{"prefix": {id + "/"}, "entry": {"fnotes.txt", "dnested", "fnested/分类.txt"}}, map[string]string{"notes.txt": "draft", "nested/": "", "nested/分类.txt": "two"})
	check(url.Values{"entry": {"f" + id + "/notes.txt", "f" + second.ID + "/notes.txt"}}, map[string]string{first.Name + "/notes.txt": "draft", second.Name + "/notes.txt": "second root"})
	check(url.Values{"entry": {"d" + second.ID + "/"}}, map[string]string{second.Name + "/": "", second.Name + "/notes.txt": "second root"})
}

func TestInvalidBundleSelection(t *testing.T) {
	m, dir, id := testDesktop(t)
	roots := m.cfg.openSaved()
	defer roots.close()
	for _, raw := range []string{"", "entry=z", "entry=dunknown/", "entry=f%XX", "prefix=" + id + "&entry=fnotes.txt", "entry=f" + id + "/../notes.txt", "entry=f" + id + "/notes.txt&entry=f" + id + "/notes.txt", "entry=d" + id + "/notes.txt", "entry=f" + id + "/", "entry=f" + id + "/" + recoveryFolder + "/notes.txt", "prefix=" + id + "/&prefix=" + id + "/&entry=fnotes.txt", strings.Repeat("entry=fnotes.txt&", 1001), "entry=f" + strings.Repeat("x", 19<<10)} {
		if _, err := bundleEntries(roots, raw); err == nil {
			t.Fatalf("accepted invalid bundle with %d bytes", len(raw))
		}
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(dir, "link")); err == nil {
		if _, err = bundleEntries(roots, "entry=d"+id+"/link"); err == nil {
			t.Fatal("accepted redirected directory")
		}
	}
}
