package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func checkFile(t *testing.T, path, contents string) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil || string(b) != contents {
		t.Fatalf("%s: expected %q, got %q (%v)", filepath.Base(path), contents, b, err)
	}
}

// Synchronization tools can preserve a file's timestamp while replacing its contents.
func TestStaleFileActions(t *testing.T) {
	for _, op := range []string{"edit", "trash", "move", "copy"} {
		t.Run(op, func(t *testing.T) {
			dir, s := seed(t)
			share := &s.shares[0]
			share.Edit, share.Upload = true, true
			name := "sync.txt"
			file := filepath.Join(dir, name)
			dest := filepath.Join(dir, "target")
			must(t, os.Mkdir(dest, 0700))
			must(t, os.WriteFile(file, []byte("first"), 0600))
			tm := time.Unix(1730000000, 0)
			must(t, os.Chtimes(file, tm, tm))
			q := "?share=" + share.ID
			list := invoke(s, "GET", "/api/list"+q+"&q=sync.txt", "", nil)
			var page struct {
				Items []struct {
					Revision string
					Changed  int64
				}
			}
			must(t, json.Unmarshal(list.Body.Bytes(), &page))
			if len(page.Items) != 1 {
				t.Fatal(list.Body.String())
			}
			item := page.Items[0]
			etag := invoke(s, "GET", "/api/file"+q+"&path="+name, "", nil).Header().Get("ETag")
			must(t, os.Rename(file, file+".original"))
			must(t, os.WriteFile(file, []byte("later"), 0600))
			must(t, os.Chtimes(file, tm, tm))
			q += "&revision=" + item.Revision
			payload := "{}"
			switch op {
			case "edit":
				q += "&path=" + name
				payload = "stale draft"
			case "trash":
				q += fmt.Sprintf("&path=%s&changed=%d", name, item.Changed)
			case "move":
				payload = fmt.Sprintf(`{"path":"sync.txt","destination":"target","changed":%d}`, item.Changed)
			case "copy":
				q += "&path=target"
				payload = fmt.Sprintf(`{"source":%q,"path":"sync.txt","size":5,"changed":%d}`, share.ID, item.Changed)
			}
			w := invoke(s, "POST", "/api/"+op+q, payload, nil, func(r *http.Request) {
				if op == "edit" {
					r.Header.Set("If-Match", etag)
				}
			})
			if w.Code != 409 {
				t.Errorf("%s accepted stale action: %d", op, w.Code)
			}
			checkFile(t, file, "later")
			checkFile(t, file+".original", "first")
			if files, err := os.ReadDir(dest); err != nil || len(files) > 0 {
				t.Fatal("unexpected output", files, err)
			}
		})
	}
}

type readHook struct {
	io.Reader
	afterRead func()
}

func (h readHook) Read(buf []byte) (int, error) {
	n, e := h.Reader.Read(buf)
	if n > 0 {
		h.afterRead()
	}
	return n, e
}

func TestUploadCommitBoundary(t *testing.T) {
	for _, mode := range []string{"cancel", "collision", "complete"} {
		t.Run(mode, func(t *testing.T) {
			dir, s := seed(t)
			share := &s.shares[0]
			share.Upload = true
			f := filepath.Join(dir, "report.txt")
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			w := invoke(s, "POST", "/api/upload?share="+share.ID+"&name=report.txt", "upload", nil, func(r *http.Request) {
				*r = *r.WithContext(ctx)
				r.Body = io.NopCloser(readHook{strings.NewReader("upload"), sync.OnceFunc(func() {
					if _, err := os.Stat(f); !os.IsNotExist(err) {
						t.Error("public destination exists before completion")
					}
					listing := invoke(s, "GET", "/api/list?share="+share.ID, "", nil)
					var page struct{ Items []row }
					must(t, json.Unmarshal(listing.Body.Bytes(), &page))
					if len(page.Items) != 2 {
						t.Error("incomplete upload visible", listing.Body.String())
					}
					switch mode {
					case "cancel":
						cancel()
					case "collision":
						other, err := os.OpenFile(f, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
						if err != nil {
							t.Error(err)
							return
						}
						_, err = other.WriteString("local")
						must(t, err)
						must(t, other.Close())
					}
				})})
			})
			switch mode {
			case "complete":
				if w.Code != 201 {
					t.Fatal(w.Code, w.Body.String())
				}
				checkFile(t, f, "upload")
			case "cancel":
				if w.Code == 201 {
					t.Error("cancelled upload reported success")
				}
				if _, e := os.Stat(f); !os.IsNotExist(e) {
					t.Error("cancelled upload published")
				}
			case "collision":
				if w.Code != 409 || !bytes.Contains(w.Body.Bytes(), []byte(`"code":"exists"`)) {
					t.Error("missed name conflict", w.Code)
				}
				checkFile(t, f, "local")
			}
			entries, err := os.ReadDir(dir)
			must(t, err)
			for _, e := range entries {
				if e.Name() != "report.txt" && e.Name() != "page.html" && e.Name() != "照片 & 文档" {
					t.Error("incomplete transfer left behind", e.Name())
				}
			}
		})
	}
}

// Even a same-size in-place update with its old mtime restored must not let
// an outdated editor overwrite the new content.
func TestSafeInPlaceEditConflict(t *testing.T) {
	dir, s := seed(t)
	share := &s.shares[0]
	share.Upload, share.Edit = true, true
	p := filepath.Join(dir, "sync.md")
	must(t, os.WriteFile(p, []byte("first"), 0600))
	tm := time.Unix(1730000000, 0)
	must(t, os.Chtimes(p, tm, tm))
	q := "?share=" + share.ID + "&path=sync.md"
	etag := invoke(s, "GET", "/api/file"+q, "", nil).Header().Get("ETag")
	must(t, os.WriteFile(p, []byte("later"), 0600))
	must(t, os.Chtimes(p, tm, tm))
	w := invoke(s, "POST", "/api/edit"+q, "stale draft", nil, func(r *http.Request) { r.Header.Set("If-Match", etag) })
	if w.Code != 409 || etag == "" {
		t.Fatalf("edit: %d %s", w.Code, w.Body)
	}
	checkFile(t, p, "later")
}

func TestSafeConcurrentEditors(t *testing.T) {
	dir, s := seed(t)
	sh := &s.shares[0]
	sh.Edit, sh.Upload = true, true
	name := "测试 + 100%.txt"
	p := filepath.Join(dir, name)
	original := "\ufeff原始记录\r\n第二行\r\n"
	must(t, os.WriteFile(p, []byte(original), 0600))
	q := "?share=" + sh.ID + "&path=" + url.QueryEscape(name)
	get := invoke(s, "GET", "/api/file"+q, "", nil)
	etag := get.Header().Get("ETag")
	if get.Code != 200 || etag == "" || get.Body.String() != original {
		t.Fatal("bad snapshot")
	}
	type outcome struct {
		status int
		body   string
	}
	const count = 8
	out := make(chan outcome, count)
	for n := range count {
		go func() {
			body := fmt.Sprintf("\ufeff编辑器 %d\r\n", n)
			w := invoke(s, "POST", "/api/edit"+q, body, nil, func(r *http.Request) { r.Header.Set("If-Match", etag) })
			out <- outcome{w.Code, body}
		}()
	}
	wins := 0
	for range count {
		row := <-out
		if row.status == 200 {
			wins++
			checkFile(t, p, row.body)
		} else if row.status != 409 {
			t.Error(row.status)
		}
	}
	if wins != 1 {
		t.Fatalf("%d simultaneous saves accepted", wins)
	}
	dirs, e := os.ReadDir(filepath.Join(dir, recoveryFolder))
	must(t, e)
	if len(dirs) != 1 {
		t.Fatal("incorrect backup count", len(dirs))
	}
	checkFile(t, filepath.Join(dir, recoveryFolder, dirs[0].Name(), name), original)
}

func TestInterruptedTransferSourceChanged(t *testing.T) {
	file := filepath.Join(t.TempDir(), "源文件.bin")
	must(t, os.WriteFile(file, []byte("12345678"), 0600))
	f, err := os.Open(file)
	must(t, err)
	defer f.Close()
	initial, err := f.Stat()
	must(t, err)
	reader := readSnapshot(f, initial)
	prefix := make([]byte, 4)
	_, err = io.ReadFull(reader, prefix)
	must(t, err)
	must(t, os.WriteFile(file, []byte("ABCDnew tail"), 0600))
	rest, err := io.ReadAll(reader)
	if err == nil || len(rest) != 0 {
		t.Fatalf("a changed transfer was completed: %q, %v", rest, err)
	}
	checkFile(t, file, "ABCDnew tail")
}

func TestInterruptedTransferFolderReplaced(t *testing.T) {
	dir, s := seed(t)
	sh := &s.shares[0]
	sh.Upload = true
	dst := filepath.Join(dir, "dest")
	must(t, os.Mkdir(dst, 0700))
	moved := dst + "-moved"
	var renameErr error
	w := invoke(s, "POST", "/api/upload?share="+sh.ID+"&path=dest&name=new.bin", "123", nil, func(r *http.Request) {
		r.Body = io.NopCloser(readHook{strings.NewReader("123"), func() {
			renameErr = os.Rename(dst, moved)
			if renameErr == nil {
				must(t, os.Mkdir(dst, 0700))
				must(t, os.WriteFile(filepath.Join(dst, "new.bin"), []byte("kept"), 0600))
			}
		}})
	})
	if renameErr != nil {
		// A locked directory is also safe, as long as the upload arrived intact.
		if w.Code != 201 {
			t.Fatalf("directory locked but transfer failed: %v %d", renameErr, w.Code)
		}
		checkFile(t, filepath.Join(dst, "new.bin"), "123")
		files, err := os.ReadDir(dst)
		must(t, err)
		if len(files) != 1 {
			t.Fatal("temporary file left behind", files)
		}
		return
	}
	if w.Code != 409 {
		t.Fatalf("unexpected status %d", w.Code)
	}
	checkFile(t, filepath.Join(dst, "new.bin"), "kept")
	files, err := os.ReadDir(moved)
	must(t, err)
	if len(files) > 0 {
		t.Fatal("wrote to detached folder", files)
	}
}

func TestSafeRecoveryFailure(t *testing.T) {
	dir, s := seed(t)
	sh := &s.shares[0]
	sh.Upload, sh.Edit = true, true
	p := filepath.Join(dir, "data.txt")
	must(t, os.WriteFile(p, []byte("keep"), 0600))
	// Simulate a destination that cannot hold a recovery copy.
	must(t, os.WriteFile(filepath.Join(dir, recoveryFolder), []byte("sentinel"), 0600))
	st, err := os.Stat(p)
	must(t, err)
	q := fmt.Sprintf("?share=%s&path=data.txt&changed=%d", sh.ID, st.ModTime().UnixMilli())
	etag := invoke(s, "GET", "/api/file"+q, "", nil).Header().Get("ETag")
	for _, op := range []string{"edit", "trash"} {
		w := invoke(s, "POST", "/api/"+op+q, "new", nil, func(r *http.Request) { r.Header.Set("If-Match", etag) })
		if w.Code < 400 {
			t.Fatalf("%s succeeded without a usable backup directory", op)
		}
		checkFile(t, p, "keep")
		checkFile(t, filepath.Join(dir, recoveryFolder), "sentinel")
	}
}

// Reject stale actions without blocking a normal copy, move and soft delete.
func TestSafeFreshRevision(t *testing.T) {
	dir, s := seed(t)
	sh := &s.shares[0]
	sh.Upload, sh.Edit = true, true
	must(t, os.Mkdir(filepath.Join(dir, "target"), 0700))
	must(t, os.WriteFile(filepath.Join(dir, "sync.txt"), []byte("first"), 0600))
	q := "?share=" + sh.ID
	list := invoke(s, "GET", "/api/list"+q+"&q=sync.txt", "", nil)
	var page struct{ Items []row }
	must(t, json.Unmarshal(list.Body.Bytes(), &page))
	if len(page.Items) != 1 || page.Items[0].Revision == "" {
		t.Fatal("missing revision", list.Body.String())
	}
	item := page.Items[0]
	fresh := q + "&revision=" + item.Revision
	w := invoke(s, "POST", "/api/copy"+fresh, fmt.Sprintf(`{"source":%q,"path":"sync.txt","size":5,"changed":%d}`, sh.ID, item.Changed), nil)
	if w.Code != 201 {
		t.Fatal("copy", w.Code, w.Body.String())
	}
	checkFile(t, filepath.Join(dir, "sync (2).txt"), "first")
	w = invoke(s, "POST", "/api/move"+fresh, fmt.Sprintf(`{"path":"sync.txt","destination":"target","changed":%d}`, item.Changed), nil)
	if w.Code != 200 {
		t.Fatal("move", w.Code, w.Body.String())
	}
	checkFile(t, filepath.Join(dir, "target", "sync.txt"), "first")
	var moved struct{ Revision string }
	must(t, json.Unmarshal(w.Body.Bytes(), &moved))
	if moved.Revision == "" {
		t.Fatal("no revision after move")
	}
	w = invoke(s, "POST", "/api/trash"+q+fmt.Sprintf("&revision=%s&path=target/sync.txt&changed=%d", moved.Revision, item.Changed), "{}", nil)
	if w.Code != 200 {
		t.Fatal("trash", w.Code, w.Body.String())
	}
	trash := filepath.Join(dir, "target", recoveryFolder)
	entries, err := os.ReadDir(trash)
	must(t, err)
	if len(entries) != 1 {
		t.Fatal("incorrect recovery count", len(entries))
	}
	checkFile(t, filepath.Join(trash, entries[0].Name(), "sync.txt"), "first")
	checkFile(t, filepath.Join(dir, "sync (2).txt"), "first")
}

func TestSafeTransferAcknowledgement(t *testing.T) {
	const receipt = `{"ok":true,"name":"test.bin","size":5,"changed":1730000000000}`
	for _, tc := range []struct {
		label    string
		sent     int64
		response string
		want     int
	}{
		{"received", 5, receipt, 201},
		{"older-peer", 5, `{"ok":true,"name":"test.bin","changed":1730000000000}`, 201},
		{"offline", 0, "", 503},
		{"interrupted", 2, "", 503},
		{"lost-ack", 5, "", 503},
		{"early-ack", 3, receipt, 502},
		{"bad-size", 5, strings.Replace(receipt, `"size":5`, `"size":3`, 1), 502},
		{"wrong-name", 5, strings.Replace(receipt, "test.bin", "other.bin", 1), 502},
		{"truncated", 5, receipt[:len(receipt)-1], 502},
		{"extra-data", 5, receipt + "{}", 502},
	} {
		t.Run(tc.label, func(t *testing.T) {
			transport := testTransport(func(req *http.Request) (*http.Response, error) {
				defer req.Body.Close()
				_, e := io.CopyN(io.Discard, req.Body, tc.sent)
				must(t, e)
				if tc.response == "" {
					return nil, io.ErrUnexpectedEOF
				}
				return &http.Response{StatusCode: http.StatusCreated, Body: io.NopCloser(strings.NewReader(tc.response))}, nil
			})
			d := receiver{peer: linkedDevice{Address: "127.0.0.1", Port: 8787}, client: &http.Client{Transport: transport}}
			result := d.upload(t.Context(), sendRequest{Size: 5}, "test.bin", &progressReader{reader: strings.NewReader("first")})
			if result.status != tc.want || result.OK != (tc.want == 201) {
				t.Fatalf("got %+v, want status %d", result, tc.want)
			}
		})
	}
}
