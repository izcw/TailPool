package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestFolderPreview(t *testing.T) {
	root, server := seed(t)
	dir := filepath.Join(root, "Sample")
	must(t, os.MkdirAll(filepath.Join(dir, "Nested"), 0700))
	must(t, os.WriteFile(filepath.Join(dir, "Nested", "hidden.txt"), []byte("nested"), 0600))
	must(t, os.MkdirAll(filepath.Join(dir, recoveryFolder), 0700))
	url := "/api/list?share=" + server.shares[0].ID + "&path=Sample"
	read := func(q string) []row {
		t.Helper()
		w := invoke(server, "GET", url+q, "", nil)
		var page struct{ Items []row }
		must(t, json.Unmarshal(w.Body.Bytes(), &page))
		if w.Code != 200 || page.Items == nil {
			t.Fatal(w.Code, w.Body.String())
		}
		return page.Items
	}
	if items := read("&peek=1"); len(items) != 0 {
		t.Fatal(items)
	}
	for i, name := range []string{"B.pdf", "D.csv", "C.jpg", "A.md", "E.docx"} {
		p := filepath.Join(dir, name)
		must(t, os.WriteFile(p, make([]byte, 5-i), 0600))
		tm := time.Unix(1200+int64(i*10), 0)
		must(t, os.Chtimes(p, tm, tm))
		if items := read("&peek=1"); len(items) != min(i+1, 3) {
			t.Fatalf("%d: %v", i, items)
		}
	}
	for _, order := range []string{"default", "name", "date", "size"} {
		items := read("&sort=" + order)
		preview := read("&peek=1&sort=" + order)
		if len(preview) != 3 || len(items) != 6 || !items[0].Folder {
			t.Fatal(items, preview)
		}
		for i, item := range preview {
			if item.Folder || item.Name != items[1+i].Name {
				t.Fatalf("%s: %v / %v", order, preview, items)
			}
		}
	}
	must(t, os.Rename(filepath.Join(dir, "A.md"), filepath.Join(dir, "Nested", "A.md")))
	if current := read("&peek=1&sort=name"); current[0].Name != "B.pdf" {
		t.Fatal(current)
	}
}
