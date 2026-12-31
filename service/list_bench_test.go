package main

import (
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// Measure listing a real directory of mixed-case, multilingual names.
func BenchmarkList(b *testing.B) {
	path := b.TempDir()
	for i := range 8000 {
		name := fmt.Sprintf("Project-项目-%05d.JPG", (i*7919)%8000)
		if err := os.WriteFile(filepath.Join(path, name), nil, 0600); err != nil {
			b.Fatal(err)
		}
	}
	dir, err := os.OpenRoot(path)
	if err != nil {
		b.Fatal(err)
	}
	defer dir.Close()
	s := share{dir: dir}
	for _, query := range []string{"sort=name", "sort=date", "sort=name&peek=1"} {
		b.Run(query, func(b *testing.B) {
			r := httptest.NewRequest("GET", "/api/list?"+query, nil)
			b.ReportAllocs()
			for b.Loop() {
				w := httptest.NewRecorder()
				s.list(w, r)
				if w.Code != 200 {
					b.Fatal(w.Code)
				}
			}
		})
	}
}
