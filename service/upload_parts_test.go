package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func sumPath(t *testing.T, p string) string {
	t.Helper()
	f, e := os.Open(p)
	must(t, e)
	defer f.Close()
	h := sha256.New()
	_, e = io.Copy(h, f)
	must(t, e)
	return hex.EncodeToString(h.Sum(nil))
}

// Exercise the sender and receiver over real TCP, while device discovery and
// identities use the same isolated fixture as TestSendBetweenShares.
func TestPartPeerDisconnect(t *testing.T) {
	total := 3*partBytes + 123
	if os.Getenv("TAILPOOL_LARGE_TEST") == "1" {
		total = (4 << 30) + 123
	}
	m, dir, id := testDesktop(t)
	m.run = previewCLI
	dest, peer, _ := demoReceiver(t)
	defer peer.uploads.revoke("", "")
	name := "跨设备 + 100%.bin"
	source := filepath.Join(dir, name)
	target := filepath.Join(dest, "归档", name)
	f, err := os.Create(source)
	must(t, err)
	must(t, f.Truncate(total))
	for off := int64(0); off < total; off += partBytes {
		_, err = f.WriteAt([]byte(fmt.Sprintf("piece-%d", off)), off)
		must(t, err)
	}
	_, err = f.WriteAt([]byte("EOF"), total-3)
	must(t, err)
	must(t, f.Close())
	st, err := os.Stat(source)
	must(t, err)
	var first, second, commits, parts atomic.Int32
	listener := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.RemoteAddr = "100.86.12.15:5013"
		handler := guard("100.92.16.20:8787", false, peer)
		drop := func() {
			conn, _, e := w.(http.Hijacker).Hijack()
			if e != nil {
				t.Error(e)
				return
			}
			conn.Close()
		}
		q := r.URL.Query()
		switch q.Get("step") {
		case "part":
			parts.Add(1)
			if _, e := os.Stat(target); !os.IsNotExist(e) {
				t.Error("destination visible before commit")
			}
			if q.Get("offset") == "0" {
				first.Add(1)
			}
			if q.Get("offset") == strconv.FormatInt(partBytes, 10) && second.Add(1) == 1 {
				if _, e := io.CopyN(io.Discard, r.Body, partBytes/2); e != nil {
					t.Error(e)
				}
				drop()
				return
			}
		case "commit":
			if commits.Add(1) == 1 {
				rec := httptest.NewRecorder()
				handler.ServeHTTP(rec, r)
				if rec.Code != 201 {
					t.Errorf("commit %d %s", rec.Code, rec.Body)
				}
				drop()
				return
			}
		}
		handler.ServeHTTP(w, r)
	}))
	defer listener.Close()
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", listener.Listener.Addr().String())
	}}
	defer transport.CloseIdleConnections()
	_, _, err = m.roster(t.Context(), true)
	must(t, err)
	m.devices.clients = map[string]*http.Client{"nMac@100.92.16.20:8787": {Transport: transport}}
	in := sendRequest{name, st.ModTime().UnixMilli(), st.Size(), "nMac", peer.shares[0].ID, "归档"}
	payload, err := json.Marshal(in)
	must(t, err)
	res := localRequest(m, "POST", "library/local/transfer?share="+id, string(payload), true, nil)
	if res.Code != 201 {
		t.Fatal(res.Code, res.Body.String())
	}
	if first.Load() != 1 || second.Load() != 2 || commits.Load() != 2 || int64(parts.Load()) != (total+partBytes-1)/partBytes+1 {
		t.Fatal(first.Load(), second.Load(), commits.Load(), parts.Load())
	}
	files, err := os.ReadDir(filepath.Dir(target))
	must(t, err)
	if len(files) != 1 {
		t.Fatal("duplicate or incomplete output", files)
	}
	src, dst := sumPath(t, source), sumPath(t, target)
	if src != dst {
		t.Fatal("mismatch", src, dst)
	}
	t.Logf("bytes=%d part requests=%d first=%d interrupted=%d commits=%d sha256=%s", total, parts.Load(), first.Load(), second.Load(), commits.Load(), src)
}

func digestString(data string) string {
	v := sha256.Sum256([]byte(data))
	return hex.EncodeToString(v[:])
}

func TestPartSafety(t *testing.T) {
	dir, s := seed(t)
	defer s.uploads.revoke("", "")
	sh := &s.shares[0]
	sh.Upload = true
	const data = "verified"
	q := url.Values{"name": {"safe.bin"}, "share": {sh.ID}, "total": {"8"}, "id": {strings.Repeat("a", 32)}}
	file := filepath.Join(dir, "safe.bin")
	call := func(step, body string, want int, mutate ...func(*http.Request)) string {
		t.Helper()
		q.Set("step", step)
		w := invoke(s, "POST", "/api/upload-part?"+q.Encode(), body, nil, mutate...)
		if w.Code != want {
			t.Fatalf("%s: got %d %s want %d", step, w.Code, w.Body.String(), want)
		}
		return w.Body.String()
	}
	q.Set("total", strconv.FormatInt(maxUpload+1, 10))
	call("check", "", 413)
	q.Set("total", strconv.FormatInt(maxUpload, 10))
	call("check", "", 200)
	q.Set("total", "8")
	q.Set("path", "../blocked")
	call("check", "", 400)
	q.Del("path")
	q.Set("offset", "0")
	q.Set("digest", digestString(data))
	call("part", "short", 409)
	call("part", "short", 408, func(r *http.Request) { r.ContentLength = 8 })
	call("part", "replaced", 409)
	call("part", data, 200)
	if _, e := os.Stat(file); !os.IsNotExist(e) {
		t.Fatal("early publication")
	}
	if reply := call("check", "", 200); !strings.Contains(reply, digestString(data)) {
		t.Fatal(reply)
	}
	call("part", data, 200)
	q.Set("name", "other.bin")
	call("part", data, 409)
	q.Set("name", "safe.bin")
	q.Set("offset", "4")
	call("part", data, 409)
	q.Set("offset", "0")
	call("commit", "", 409)
	sh.Upload = false
	call("commit", "", 403)
	sh.Upload = true
	call("abort", "", 200)
	q.Set("digest", digestString(digestString(data)))
	call("commit", "", 409)
	q.Set("digest", digestString(data))
	call("part", data, 200)
	s.interrupt(sh.ID, "", true)
	q.Set("digest", digestString(digestString(data)))
	call("commit", "", 409)
	q.Set("digest", digestString(data))
	call("part", data, 200)
	q.Set("digest", digestString(digestString(data)))
	must(t, os.WriteFile(file, []byte("keep"), 0600))
	call("commit", "", 409)
	checkFile(t, file, "keep")
	entries, e := os.ReadDir(dir)
	must(t, e)
	for _, v := range entries {
		if stagingName(v.Name()) {
			t.Fatal("leaked", v.Name())
		}
	}
}

func TestPartNoMix(t *testing.T) {
	dir, s := seed(t)
	defer s.uploads.revoke("", "")
	s.shares[0].Upload = true
	payload := bytes.Repeat([]byte{1}, int(partBytes))
	hash := sha256.Sum256(payload)
	path := "/api/upload-part?share=" + s.shares[0].ID + "&id=" + strings.Repeat("b", 32) + "&name=manual.bin&total=" + strconv.FormatInt(partBytes+1, 10)
	part := path + "&step=part&offset=0&digest=" + hex.EncodeToString(hash[:])
	w := invoke(s, "POST", part, string(payload), nil)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	q := path + "&step=part&offset=" + strconv.FormatInt(partBytes, 10) + "&digest=" + digestString("z")
	if w = invoke(s, "POST", q, "z", nil); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w = invoke(s, "POST", path+"&step=commit&digest="+digestString("different"), "", nil); w.Code != 409 {
		t.Fatal(w.Code)
	}
	end := path + "&step=commit&digest=" + digestString(hex.EncodeToString(hash[:])+digestString("z"))
	for range 2 {
		if w = invoke(s, "POST", end, "", nil); w.Code != 201 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	target := filepath.Join(dir, "manual.bin")
	checkFile(t, target, string(payload)+"z")
	must(t, os.Rename(target, target+".previous"))
	must(t, os.WriteFile(target, []byte("other"), 0600))
	if w = invoke(s, "POST", end, "", nil); w.Code != 409 {
		t.Fatalf("obsolete receipt replayed after replacement: %d", w.Code)
	}
	checkFile(t, target, "other")
}

func TestPartThroughSavedDevice(t *testing.T) {
	m, _, _ := testDesktop(t)
	m.run = previewCLI
	dir, peer, transport := demoReceiver(t)
	defer peer.uploads.revoke("", "")
	must(t, m.changeLink(t.Context(), linkRequest{"nMac", 8787}, false))
	_, client, err := m.linkedTarget(t.Context(), "nMac")
	must(t, err)
	client.Transport = transport
	route := "library/nMac/upload-part?share=" + peer.shares[0].ID + "&name=remote.bin&total=6&id=" + strings.Repeat("9", 32)
	first := route + "&step=part&offset=0&digest=" + digestString("remote")
	end := route + "&step=commit&digest=" + digestString(digestString("remote"))
	if w := localRequest(m, "POST", first, "remote", false, nil); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := localRequest(m, "POST", first, "remote", true, nil); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := localRequest(m, "POST", route+"&step=check", "", true, nil); w.Code != 200 || !strings.Contains(w.Body.String(), digestString("remote")) {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := localRequest(m, "POST", end, "", true, nil); w.Code != 201 {
		t.Fatal(w.Code, w.Body.String())
	}
	checkFile(t, filepath.Join(dir, "remote.bin"), "remote")
}

func TestPartPeerAndCancel(t *testing.T) {
	dir, s := seed(t)
	defer s.uploads.revoke("", "")
	sh := s.shares[0]
	sh.Upload = true
	path := "/api/upload-part?share=" + sh.ID + "&name=guard.bin&total=4&id=" + strings.Repeat("c", 32)
	run := func(step, body, peer string, reader io.Reader) int {
		req := httptest.NewRequest("POST", path+"&step="+step, strings.NewReader(body))
		if reader != nil {
			req.Body = io.NopCloser(reader)
		}
		w := httptest.NewRecorder()
		s.uploads.handle(w, req, sh, peer)
		return w.Code
	}
	part := "part&offset=0&digest=" + digestString("data")
	if code := run(part, "data", "A", nil); code != 200 {
		t.Fatal(code)
	}
	for _, op := range []string{"check", "abort", "commit"} {
		if code := run(op, "", "B", nil); code != 409 {
			t.Fatal(op, code)
		}
	}
	r := readHook{strings.NewReader("data"), func() {
		if code := run("check", "", "A", nil); code != 409 {
			t.Error(code)
		}
		if code := run("abort", "", "A", nil); code != 200 {
			t.Error(code)
		}
	}}
	if code := run(part, "data", "A", r); code != 408 {
		t.Fatal(code)
	}
	if len(s.uploads.jobs) != 0 {
		t.Fatal("cancelled job persisted")
	}
	entries, e := os.ReadDir(dir)
	must(t, e)
	for _, entry := range entries {
		if entry.Name() == "guard.bin" || stagingName(entry.Name()) {
			t.Fatal("cancelled file left behind", entry.Name())
		}
	}
}

func TestPartIdleCleanup(t *testing.T) {
	dir, s := seed(t)
	defer s.uploads.revoke("", "")
	s.shares[0].Upload = true
	id := strings.Repeat("c", 32)
	q := "/api/upload-part?share=" + s.shares[0].ID + "&name=expire.bin&total=4&id=" + id
	w := invoke(s, "POST", q+"&step=part&offset=0&digest="+digestString("data"), "data", nil)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	// Accelerate only the test session's own expiry timer.
	s.uploads.mu.Lock()
	p := s.uploads.jobs[id]
	if p == nil || p.timer == nil {
		s.uploads.mu.Unlock()
		t.Fatal("expected an idle session")
	}
	p.timer.Reset(time.Millisecond)
	s.uploads.mu.Unlock()
	until := time.Now().Add(3 * time.Second)
	for {
		s.uploads.mu.Lock()
		expired := s.uploads.jobs[id] == nil
		s.uploads.mu.Unlock()
		if expired {
			break
		}
		if time.Now().After(until) {
			t.Fatal("idle session did not expire")
		}
		time.Sleep(time.Millisecond)
	}
	files, err := os.ReadDir(dir)
	must(t, err)
	if len(files) != 2 {
		t.Fatal("idle upload left a partial file", files)
	}
	w = invoke(s, "POST", q+"&step=commit&digest="+digestString(digestString("data")), "", nil)
	if w.Code != 409 {
		t.Fatal("expired upload committed")
	}
}

func TestPartPeerResume(t *testing.T) {
	dest, s, transport := demoReceiver(t)
	defer s.uploads.revoke("", "")
	src := filepath.Join(t.TempDir(), "restart.bin")
	b := bytes.Repeat([]byte{7}, int(partBytes+1))
	must(t, os.WriteFile(src, b, 0600))
	f, err := os.Open(src)
	must(t, err)
	defer f.Close()
	st, err := f.Stat()
	must(t, err)
	in := sendRequest{filepath.Base(src), st.ModTime().UnixMilli(), st.Size(), "nMac", s.shares[0].ID, "归档"}
	var first, second int
	client := &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		q := r.URL.Query()
		if q.Get("step") == "part" {
			if q.Get("offset") == "0" {
				first++
			} else {
				second++
				if second == 1 {
					r.Body.Close()
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("{}"))}, nil
				}
			}
		}
		return transport.RoundTrip(r)
	})}
	d := receiver{linkedDevice{Address: "100.92.16.20", Port: 8787}, client}
	result := d.sendParts(t.Context(), in, "source", f, st, &progressReader{})
	if result.OK || result.status != 502 {
		t.Fatal("bad acknowledgement accepted", result)
	}
	out := filepath.Join(dest, "归档", in.Path)
	if _, e := os.Lstat(out); !os.IsNotExist(e) {
		t.Fatal("early publication")
	}
	result = d.sendParts(t.Context(), in, "source", f, st, &progressReader{})
	if !result.OK || first != 1 || second != 2 {
		t.Fatal("restart did not resume", result, first, second)
	}
	if sumPath(t, src) != sumPath(t, out) {
		t.Fatal("resumed bytes differ")
	}
}
