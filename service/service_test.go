package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	testIP       = "100.90.12.34"
	testHost     = testIP + ":8787"
	phone        = "100.80.11.22:5199"
	sampleStatus = `{"BackendState":"Running","Self":{"ID":"nA","HostName":"Studio","UserID":123456789000001,"TailscaleIPs":["fd7a:115c:a1e0::111","100.90.12.34"]}}`
	samplePeer   = `{"UserProfile":{"ID":123456789000001},"Node":{"StableID":"nPhone","Name":"iphone.personal.ts.net.","User":123456789000001}}`
)

func fixtureCLI(ctx context.Context, args ...string) ([]byte, error) {
	switch strings.Join(args, " ") {
	case "status --json --peers=false":
		return []byte(sampleStatus), nil
	case "whois --json " + phone:
		return []byte(samplePeer), nil
	default:
		return nil, fmt.Errorf("unexpected CLI command %q", args)
	}
}
func seed(t *testing.T) (string, *sharedServer) {
	t.Helper()
	dev, err := status(t.Context(), fixtureCLI)
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	photos := filepath.Join(root, "照片 & 文档")
	if err = os.Mkdir(photos, 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(photos, "相册 + 1.txt"), []byte("hello iPhone"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "page.html"), []byte("<h1>hello</h1>"), 0600); err != nil {
		t.Fatal(err)
	}
	roots, err := openShares([]selection{{root, false}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(roots.close)
	m := &manager{run: fixtureCLI, cfg: defaults()}
	m.cfg.Owner, m.cfg.Host = dev.Owner, dev.ID
	s := m.newShared(dev, roots)
	m.sharing = &active{remote: s, addr: testHost, web: server(s)}
	m.sharing.addressQR()
	return root, s
}

func invoke(server http.Handler, method, path, body string, cookie *http.Cookie, mutate ...func(*http.Request)) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://"+testHost+path, strings.NewReader(body))
	r.RemoteAddr = phone
	if method == "POST" {
		r.Header.Set("Origin", "http://"+testHost)
		r.Header.Set("X-PrivateFiles", "1")
		r.Header.Set("Content-Type", "application/json")
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	for _, f := range mutate {
		f(r)
	}
	w := httptest.NewRecorder()
	guard(testHost, false, server).ServeHTTP(w, r)
	return w
}
func TestStatusAndWhois(t *testing.T) {
	d, err := status(t.Context(), fixtureCLI)
	if err != nil || d.Owner != 123456789000001 || d.IP != testIP || d.Name != "Studio" {
		t.Fatal(d, err)
	}
	for _, st := range []string{"{}", strings.Replace(sampleStatus, "Running", "Stopped", 1), strings.Replace(sampleStatus, testIP, "192.168.10.56", 1), strings.Replace(sampleStatus, "123456789000001", "0", 1)} {
		if _, err := status(t.Context(), func(context.Context, ...string) ([]byte, error) { return []byte(st), nil }); err == nil {
			t.Fatal(st)
		}
	}
	if _, ok := verifyPeer(t.Context(), fixtureCLI, 408, phone); ok {
		t.Fatal("accepted another account")
	}
	if _, ok := verifyPeer(t.Context(), fixtureCLI, d.Owner, "127.0.0.1:555"); ok {
		t.Fatal("accepted non-tailnet")
	}
}
func TestSameOwnerWithoutCredentials(t *testing.T) {
	_, s := seed(t)
	if w := invoke(s, "GET", "/api/device", "", nil); w.Code != 200 || len(w.Result().Cookies()) != 0 {
		t.Fatal(w.Code, w.Body.String())
	}
	old := s.device.Owner
	s.device.Owner++
	if w := invoke(s, "GET", "/api/device", "", nil); w.Code != 503 {
		t.Fatal(w.Code)
	}
	s.device.Owner = old
	c := &http.Cookie{Name: "pf_forged", Value: "forged"}
	for _, m := range []func(*http.Request){
		func(r *http.Request) { r.Host = "unrelated.invalid" },
		func(r *http.Request) { r.Header.Set("Origin", "https://unrelated.invalid") },
		func(r *http.Request) {
			r.RemoteAddr = "192.168.1.2:5023"
			r.Header.Set("X-Forwarded-For", "100.80.11.22")
		},
		func(r *http.Request) { r.RemoteAddr = "100.81.11.23:4499" },
	} {
		if w := invoke(s, "GET", "/api/device", "", nil, m); w.Code < 400 {
			t.Fatal("unexpected access")
		}
	}
	if w := invoke(s, "GET", "/api/device", "", nil); w.Code != 200 || strings.Contains(w.Body.String(), s.shares[0].source) || strings.Contains(w.Body.String(), "123456789000001") {
		t.Fatal(w.Code, w.Body.String())
	}
	for _, route := range []string{"pair", "resume", "logout", "manage/state", "library/local/list"} {
		if w := invoke(s, "POST", "/api/"+route, "{}", c); w.Code != 404 {
			t.Fatal(route, w.Code)
		}
	}
}
func TestBrowseAndRange(t *testing.T) {
	_, s := seed(t)
	param := "?share=" + s.shares[0].ID + "&path=" + url.QueryEscape("照片 & 文档")
	w := invoke(s, "GET", "/api/list"+param, "", nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "相册 + 1.txt") {
		t.Fatal(w.Code, w.Body.String())
	}
	w = invoke(s, "GET", "/api/file"+param+url.QueryEscape("/相册 + 1.txt"), "", nil, func(r *http.Request) { r.Header.Set("Range", "bytes=6-") })
	if w.Code != 206 || w.Body.String() != "iPhone" || !strings.Contains(w.Header().Get("Content-Disposition"), "filename*=") {
		t.Fatal(w.Code, w.Body.String(), w.Header())
	}
	html := invoke(s, "GET", "/api/file?share="+s.shares[0].ID+"&path=page.html", "", nil)
	if html.Header().Get("Content-Type") != "application/octet-stream" || !strings.Contains(html.Header().Get("Content-Disposition"), "attachment") {
		t.Fatal(html.Header())
	}
}
func TestBoundaries(t *testing.T) {
	root, s := seed(t)
	outside := t.TempDir()
	_ = os.WriteFile(filepath.Join(outside, "outside.txt"), []byte("private"), 0600)
	_ = os.Symlink(outside, filepath.Join(root, "junction"))
	for _, test := range []string{"../outside.txt", "..\\outside.txt", "page.html:other", "C:/windows", "//server/share", "a/../page.html", "NUL", "COM1.png", "aux .txt", ".. /page.html", "junction/outside.txt", "page.html.", "./page.html", "\\server\\folder"} {
		if w := invoke(s, "GET", "/api/file?share="+s.shares[0].ID+"&path="+url.QueryEscape(test), "", nil); w.Code < 400 || strings.Contains(w.Body.String(), root) {
			t.Fatal(test, w.Code, w.Body.String())
		}
	}
	if roots, err := openShares([]selection{{root, false}, {filepath.Join(root, "照片 & 文档"), true}}); err == nil {
		roots.close()
		t.Fatal("overlapping shares")
	}
}
func TestCreateOnly(t *testing.T) {
	root, s := seed(t)
	q := "?share=" + s.shares[0].ID + "&name="
	name := url.QueryEscape("手机备份")
	if w := invoke(s, "POST", "/api/folder"+q+name, "", nil); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "POST", "/api/upload"+q+"x.txt", "abc", nil); w.Code != 403 {
		t.Fatal(w.Code)
	}
	s.shares[0].Upload = true
	if w := invoke(s, "POST", "/api/folder"+q+name, "", nil); w.Code != 201 {
		t.Fatal(w.Code, w.Body.String())
	}
	upload := "/api/upload" + q + "x.txt&path=" + name
	if w := invoke(s, "POST", upload, "bad", nil, func(r *http.Request) { r.Header.Del("X-PrivateFiles") }); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "POST", upload, "abc", nil); w.Code != 201 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := invoke(s, "POST", upload, "def", nil); w.Code != 409 || !strings.Contains(w.Body.String(), `"code":"exists"`) {
		t.Fatal(w.Code, w.Body.String())
	}
	b, err := os.ReadFile(filepath.Join(root, "手机备份", "x.txt"))
	if err != nil || string(b) != "abc" {
		t.Fatal(err, "overwrote original")
	}
	for _, p := range []string{"../wrong", "nul.txt", "a:b", "\\escape"} {
		if w := invoke(s, "POST", "/api/upload"+q+url.QueryEscape(p), "abc", nil); w.Code < 400 {
			t.Fatal(p)
		}
	}
	if w := invoke(s, "POST", "/api/upload"+q+"partial.txt", "12", nil, func(r *http.Request) { r.ContentLength = 9 }); w.Code != 409 {
		t.Fatal(w.Code)
	}
	if _, err = os.Stat(filepath.Join(root, "partial.txt")); !os.IsNotExist(err) {
		t.Fatal("partial not cleaned")
	}
}
func TestMonitorAndControl(t *testing.T) {
	m := &manager{cfg: defaults(), run: fixtureCLI, control: randomToken(24), listen: func(ip string, port int) (net.Listener, error) {
		if ip != testIP || port != defaultPort {
			t.Fatal("invalid bind", ip, port)
		}
		return exactListener("127.0.0.1", 0)
	}}
	h := guard("127.0.0.1:9515", true, m)
	request := func(pass string) int {
		r := httptest.NewRequest("GET", "http://127.0.0.1:9515/api/manage/state", nil)
		r.RemoteAddr = "127.0.0.1:3333"
		r.Header.Set("X-PrivateFiles-Control", pass)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	if request("") != 401 || request(m.control) != 200 {
		t.Fatal("control authorization")
	}
	if err := m.addFolder(t.TempDir(), true); err != nil {
		t.Fatal(err)
	}
	if err := m.start(t.Context(), defaultPort, false); err != nil {
		t.Fatal(err)
	}
	defer m.shutdown()
	a := m.sharing
	resp, err := http.Get(a.url() + "api/device")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatal("loopback is not a peer")
	}
	if !strings.HasPrefix(a.qr, "data:image/png;base64,") {
		t.Fatal("missing address QR")
	}
	if err := m.stop(); err != nil {
		t.Fatal(err)
	}
	if conn, err := net.DialTimeout("tcp", a.addr, time.Second); err == nil {
		_ = conn.Close()
		t.Fatal("listener leaked")
	}
	if m.state(t.Context())["active"] != false {
		t.Fatal("did not stop")
	}
}
func TestPagingAndConcurrentUpload(t *testing.T) {
	root, s := seed(t)
	s.shares[0].Upload = true
	for i := range 206 {
		if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("Test%03d", i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	w := invoke(s, "GET", "/api/list?share="+s.shares[0].ID+"&q=test&offset=200", "", nil)
	var list struct {
		Items []row
		Total int
	}
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil || len(list.Items) != 6 || list.Total != 206 {
		t.Fatal(w.Code, err, list.Total)
	}
	w = invoke(s, "GET", "/api/list?share="+s.shares[0].ID+"&q=Test&locate=Test203", "", nil)
	var located struct {
		Start, Offset int
		Items         []row
	}
	must(t, json.Unmarshal(w.Body.Bytes(), &located))
	if located.Start != 200 || located.Offset != 206 || len(located.Items) != 6 || located.Items[3].Name != "Test203" {
		t.Fatal("wrong page", located)
	}
	var group sync.WaitGroup
	done := make(chan int, 3)
	for i := 0; i < 3; i++ {
		group.Go(func() {
			w := invoke(s, "POST", "/api/upload?share="+s.shares[0].ID+"&name=one.bin", "same", nil)
			done <- w.Code
		})
	}
	group.Wait()
	close(done)
	accepted := 0
	for code := range done {
		if code == 201 {
			accepted++
		}
	}
	if accepted != 1 {
		t.Fatal("concurrent writes", accepted)
	}
	w = invoke(s, "GET", "/api/file?share="+s.shares[0].ID+"&path=one.bin", "", nil)
	b, _ := io.ReadAll(w.Result().Body)
	if !bytes.Equal(b, []byte("same")) {
		t.Fatal("download")
	}
}

func TestStreamedArchiveAndPrivateThumb(t *testing.T) {
	root, s := seed(t)
	raw, err := os.ReadFile(filepath.Join("..", "web", "public", "samples", "lake.jpg"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "预览.jpg"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	q := "?share=" + s.shares[0].ID
	w := invoke(s, "GET", "/api/file"+q+"&path="+url.QueryEscape("预览.jpg")+"&thumb=1", "", nil)
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" || w.Body.Len() >= len(raw)/3 {
		t.Fatal(w.Code, w.Body.Len())
	}
	if cfg, err := jpeg.DecodeConfig(w.Body); err != nil || cfg.Width > thumbEdge || cfg.Height > thumbEdge {
		t.Fatal(cfg, err)
	}
	w = invoke(s, "GET", "/api/archive"+q, "", nil)
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	name := s.shares[0].Name
	for _, p := range []string{"预览.jpg", "照片 & 文档/相册 + 1.txt", "page.html"} {
		f, err := z.Open(name + "/" + p)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(f)
		_ = f.Close()
		if err != nil {
			t.Fatal(err)
		}
		expected, _ := os.ReadFile(filepath.Join(root, p))
		if !bytes.Equal(got, expected) {
			t.Fatal("bad entry", p)
		}
	}
}
func TestSameConnectionReverification(t *testing.T) {
	_, s := seed(t)
	check := &verifiedSocket{}
	attach := func(r *http.Request) { *r = *r.WithContext(context.WithValue(r.Context(), verifiedKey{}, check)) }
	if invoke(s, "GET", "/api/device", "", nil, attach).Code != 200 || check.id != "nPhone" {
		t.Fatal("not verified")
	}
	s.run = func(ctx context.Context, args ...string) ([]byte, error) {
		if args[0] == "status" {
			return fixtureCLI(ctx, args...)
		}
		return []byte(strings.ReplaceAll(samplePeer, "123456789000001", "42")), nil
	}
	if w := invoke(s, "POST", "/api/folder", "{}", nil, attach); w.Code != 403 {
		t.Fatal("write did not reverify", w.Code)
	}
	if w := invoke(s, "GET", "/api/device", "", nil, attach); w.Code != 403 {
		t.Fatal("read allowed after failed verification", w.Code)
	}
	check.until = time.Now().Add(-time.Second)
	if w := invoke(s, "GET", "/api/device", "", nil, attach); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "GET", "/manage", "", nil); w.Code != 404 {
		t.Fatal(w.Code)
	}
}
