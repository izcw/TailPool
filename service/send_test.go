package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A second PrivateFiles instance, with an independent share, permission
// checks, Tailscale identity and storage. The HTTP client never dials out.
func demoReceiver(t *testing.T) (string, *sharedServer, http.RoundTripper) {
	dir, s := seed(t)
	must(t, os.Mkdir(filepath.Join(dir, "归档"), 0700))
	s.shares[0].Name = "接收箱"
	s.shares[0].Edit = true
	s.shares[0].Upload = true
	s.run = func(ctx context.Context, args ...string) ([]byte, error) {
		if args[0] == "status" {
			data := strings.NewReplacer(testIP, "100.92.16.20", "Studio", "MacBook Pro", "nA", "nMac").Replace(sampleStatus)
			return []byte(data), nil
		}
		if args[0] == "whois" {
			return []byte(strings.ReplaceAll(samplePeer, "nPhone", "nA")), nil
		}
		return nil, errNoCLI
	}
	s.m.run = s.run
	dev, err := status(t.Context(), s.run)
	must(t, err)
	s.device = dev
	s.device.Machine = "mac"
	s.m.cfg.Host = dev.ID
	transport := testTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Hostname() != dev.IP || req.URL.Scheme != "http" || req.Header.Get("Cookie") != "" || req.Header.Get("X-PrivateFiles-Control") != "" {
			return nil, fmt.Errorf("unexpected remote request")
		}
		req = req.Clone(req.Context())
		req.RemoteAddr = "100.86.12.15:5013"
		req.Host = req.URL.Host
		if req.Body != nil {
			defer req.Body.Close()
		}
		w := httptest.NewRecorder()
		guard(req.Host, false, s).ServeHTTP(w, req)
		return w.Result(), nil
	})
	return dir, s, transport
}

func TestReceiverFull(t *testing.T) {
	m, dir, id := testDesktop(t)
	m.run = previewCLI
	dest, peer, transport := demoReceiver(t)
	_, _, err := m.roster(t.Context(), true)
	must(t, err)
	var got []string
	client := &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/api/upload" && r.URL.Query().Get("step") != "part" {
			return transport.RoundTrip(r)
		}
		defer r.Body.Close()
		got = append(got, r.URL.Path)
		w := httptest.NewRecorder()
		problem(w, http.StatusInsufficientStorage, "目标磁盘空间不足")
		return w.Result(), nil
	})}
	m.devices.clients = map[string]*http.Client{"nMac@100.92.16.20:8787": client}
	for _, size := range []int64{10, partBytes + 1} {
		path := filepath.Join(dir, "notes.txt")
		must(t, os.Truncate(path, size))
		st, err := os.Stat(path)
		must(t, err)
		in := sendRequest{"notes.txt", st.ModTime().UnixMilli(), size, "nMac", peer.shares[0].ID, "归档"}
		data, err := json.Marshal(in)
		must(t, err)
		w := localRequest(m, "POST", "library/local/transfer?share="+id, string(data), true, nil)
		if w.Code != http.StatusInsufficientStorage || !strings.Contains(w.Body.String(), "空间不足") {
			t.Fatalf("size %d: got %d %s", size, w.Code, w.Body)
		}
		if _, err := os.Stat(filepath.Join(dest, "归档", "notes.txt")); !os.IsNotExist(err) {
			t.Fatal("unexpected destination after rejection", err)
		}
	}
	if strings.Join(got, ",") != "/api/upload,/api/upload-part" {
		t.Fatal("unexpected uploads or retries", got)
	}
}

func TestSendBetweenShares(t *testing.T) {
	m, origin, id := testDesktop(t)
	m.run = previewCLI
	dest, peer, transport := demoReceiver(t)
	target := peer.shares[0].ID
	body := bytes.Repeat([]byte("PrivateFiles \x00"), 19000)
	name := "资料 + 1.glb"
	file := filepath.Join(origin, name)
	must(t, os.WriteFile(file, body, 0600))
	st, err := os.Stat(file)
	must(t, err)
	_, _, err = m.roster(t.Context(), true)
	must(t, err)
	m.devices.clients = map[string]*http.Client{"nMac@100.92.16.20:8787": {Transport: transport}}
	in := sendRequest{name, st.ModTime().UnixMilli(), st.Size(), "nMac", target, "归档"}
	post := func(v sendRequest, status int) receipt {
		data, err := json.Marshal(v)
		must(t, err)
		w := localRequest(m, "POST", "library/local/transfer?share="+id, string(data), true, nil)
		if w.Code != status {
			t.Fatalf("send got %d: %s, want %d", w.Code, w.Body.String(), status)
		}
		var result receipt
		if status == 201 {
			must(t, json.Unmarshal(w.Body.Bytes(), &result))
		}
		return result
	}
	base := "library/local/destination?target=nMac"
	w := localRequest(m, "GET", base, "", true, nil)
	if w.Code != 200 || !bytes.Contains(w.Body.Bytes(), []byte("接收箱")) {
		t.Fatal(w.Code, w.Body.String())
	}
	w = localRequest(m, "GET", base+"&share="+target, "", true, nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "归档") || strings.Contains(w.Body.String(), "page.html") {
		t.Fatal(w.Code, w.Body.String())
	}
	if w = localRequest(m, "GET", base, "", false, nil); w.Code != 401 {
		t.Fatal("needs control token")
	}
	for _, v := range []string{"http://127.0.0.1:8787", "nNas", "nPhone", "nA", "../", "host"} {
		bad := in
		bad.Target = v
		post(bad, 503)
	}
	for _, v := range []string{"../", "PF-TRASH", "/aa", "..", "归档//x"} {
		bad := in
		bad.DestPath = v
		post(bad, 400)
	}
	bad := in
	bad.Changed--
	post(bad, 409)
	bad = in
	bad.Size++
	post(bad, 409)
	bad = in
	bad.Path = "../file"
	post(bad, 400)
	bad = in
	bad.DestShare = "unknown"
	post(bad, 403)
	peer.shares[0].Upload = false
	post(in, 403)
	peer.shares[0].Upload = true
	receipt := post(in, 201)
	if receipt.Identity == "" || receipt.Name != name || !receipt.OK {
		t.Fatal(receipt)
	}
	destination := filepath.Join(dest, "归档", name)
	for _, path := range []string{file, destination} {
		got, err := os.ReadFile(path)
		must(t, err)
		if !bytes.Equal(got, body) {
			t.Fatal("content mismatch")
		}
	}
	post(in, 409)
	for _, state := range []string{"present", "deleted"} {
		raw := fmt.Sprintf(`{"items":[{"share":%q,"path":%q,"identity":%q,"size":%d,"changed":%d}]}`, target, in.DestPath+"/"+name, receipt.Identity, in.Size, receipt.Changed)
		w = localRequest(m, "POST", "library/local/sent-states?target=nMac", raw, true, nil)
		if w.Code != 200 || !strings.Contains(w.Body.String(), state) {
			t.Fatal(w.Code, w.Body.String())
		}
		if state == "present" {
			must(t, os.Remove(destination))
		}
	}
	// The phone can trigger the same stream on a read-only source. An empty
	// file has a known zero length instead of chunked transfer encoding.
	must(t, os.WriteFile(file, nil, 0600))
	empty, err := os.Stat(file)
	must(t, err)
	in.Size = 0
	in.Changed = empty.ModTime().UnixMilli()
	dev, err := status(t.Context(), previewCLI)
	must(t, err)
	roots := m.cfg.openSaved()
	defer roots.close()
	s := m.newShared(dev, roots)
	m.sharing = &active{remote: s, web: server(s)}
	buf, err := json.Marshal(in)
	must(t, err)
	w = invoke(s, "POST", "/api/transfer?share="+url.QueryEscape(id), string(buf), nil, func(r *http.Request) { r.Header.Set("Accept", transferStream) })
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"ok":true`) {
		t.Fatal(w.Code, w.Body.String())
	}
	if st, err := os.Stat(destination); err != nil || st.Size() != 0 {
		t.Fatal(st, err)
	}
}
