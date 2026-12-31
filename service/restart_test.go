package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func restored(t *testing.T, file string) *manager {
	t.Helper()
	cfg, err := readSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	m := &manager{run: fixtureCLI, cfg: cfg, file: file, control: randomToken(32), listen: func(ip string, port int) (net.Listener, error) {
		if ip != testIP || (port != defaultPort && port != 9210) {
			return nil, errors.New("unexpected bind address")
		}
		ln, err := exactListener("127.0.0.1", 0)
		if err != nil {
			return nil, err
		}
		return testListener{ln}, nil
	}}
	t.Cleanup(m.shutdown)
	return m
}

func control(t *testing.T, m *manager, action string, data any) *httptest.ResponseRecorder {
	t.Helper()
	b, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "http://127.0.0.1:5167/api/manage/"+action, strings.NewReader(string(b)))
	req.RemoteAddr = "127.0.0.1:2999"
	req.Header.Set("X-PrivateFiles-Control", m.control)
	req.Header.Set("X-PrivateFiles", "1")
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	guard("127.0.0.1:5167", true, m).ServeHTTP(w, req)
	return w
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
func TestRememberFolderDeviceAndManualStop(t *testing.T) {
	ctx := t.Context()
	file := filepath.Join(t.TempDir(), "profile", "settings.json")
	dir := t.TempDir()
	m := restored(t, file)
	if m.cfg.Running || m.cfg.Port != defaultPort {
		t.Fatal("bad defaults")
	}
	if w := control(t, m, "add", map[string]string{"path": dir}); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	id := m.cfg.Folders[0].ID
	if w := control(t, m, "permission", map[string]any{"id": id, "upload": true}); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	m.shutdown()
	m = restored(t, file)
	m.check(ctx)
	if m.sharing != nil || len(m.cfg.Folders) != 1 || !m.cfg.Folders[0].Upload || m.cfg.Folders[0].Path != dir {
		t.Fatal("choices not restored before first start", m.cfg)
	}
	if w := control(t, m, "start", map[string]int{"port": 9210}); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	s := m.sharing.remote
	if w := invoke(s, "GET", "/api/device", "", nil); w.Code != 200 || len(w.Result().Cookies()) != 0 {
		t.Fatal(w.Code)
	}
	b, err := os.ReadFile(file)
	must(t, err)
	for _, private := range []string{"nPhone", phone, m.control} {
		if strings.Contains(string(b), private) {
			t.Fatal("saved secret or remote identity")
		}
	}
	m.shutdown()
	m = restored(t, file)
	m.check(ctx)
	if m.sharing == nil || m.cfg.Port != 9210 {
		t.Fatal("not restarted", m.notice)
	}
	s = m.sharing.remote
	if s.shares[0].ID != id || !s.shares[0].Upload {
		t.Fatal("changed folder")
	}
	if invoke(s, "GET", "/api/list?share="+id, "", nil).Code != 200 {
		t.Fatal("could not use home screen after PC restart")
	}
	if w := control(t, m, "stop", struct{}{}); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	m.shutdown()
	m = restored(t, file)
	m.check(ctx)
	if m.sharing != nil || m.cfg.Running || len(m.cfg.Folders) != 1 {
		t.Fatal("manual stop ignored")
	}
	must(t, m.start(ctx, m.cfg.Port, false))
	if invoke(m.sharing.remote, "GET", "/api/device", "", nil).Code != 200 {
		t.Fatal("manual restart failed")
	}
}

func TestTrustByNodeNotAddress(t *testing.T) {
	_, s := seed(t)
	for _, tc := range []struct {
		peer string
		code int
	}{
		{strings.Replace(samplePeer, "nPhone", "nOther", 1), 200},
		{strings.Replace(samplePeer, "nPhone", "", 1), 403},
		{strings.ReplaceAll(samplePeer, "123456789000001", "901"), 403},
		{strings.Replace(samplePeer, `"StableID"`, `"Tags":["tag:nonpersonal"],"StableID"`, 1), 403},
	} {
		s.run = func(ctx context.Context, args ...string) ([]byte, error) {
			if args[0] == "whois" {
				return []byte(tc.peer), nil
			}
			return fixtureCLI(ctx, args...)
		}
		if w := invoke(s, "GET", "/api/device", "", nil); w.Code != tc.code {
			t.Fatal(tc, w.Code, w.Body.String())
		}
	}
	s.run = func(ctx context.Context, args ...string) ([]byte, error) {
		if args[0] == "whois" {
			return []byte(samplePeer), nil
		}
		return fixtureCLI(ctx, args...)
	}
	for _, change := range []func(*http.Request){
		func(r *http.Request) { r.Header.Del("X-PrivateFiles") },
		func(r *http.Request) { r.Header.Set("Origin", "http://another.invalid") },
	} {
		if invoke(s, "POST", "/api/upload", "", nil, change).Code != 403 {
			t.Fatal("invalid origin resumed")
		}
	}
	if w := invoke(s, "GET", "/api/device", "", nil, func(r *http.Request) { r.RemoteAddr = "100.81.10.8:1234" }); w.Code != 200 {
		t.Fatal("stable node with new IP should work")
	}
}

func TestOfflineThenDifferentHost(t *testing.T) {
	ctx := t.Context()
	file := filepath.Join(t.TempDir(), "settings.json")
	m := restored(t, file)
	must(t, m.addFolder(t.TempDir(), true))
	must(t, m.start(ctx, defaultPort, false))
	m.shutdown()
	m = restored(t, file)
	m.run = func(context.Context, ...string) ([]byte, error) { return nil, errOffline }
	m.check(ctx)
	if m.sharing != nil || !m.cfg.Running {
		t.Fatal("lost intent")
	}
	m.run = fixtureCLI
	m.check(ctx)
	if m.sharing == nil {
		t.Fatal("failed to recover Tailscale")
	}
	for _, st := range []string{strings.Replace(sampleStatus, "nA", "nOther", 1), strings.ReplaceAll(sampleStatus, "123456789000001", "1000")} {
		m.run = func(context.Context, ...string) ([]byte, error) { return []byte(st), nil }
		m.check(ctx)
		if m.sharing != nil || !m.cfg.Running {
			t.Fatal("published in another account")
		}
	}
	must(t, m.stop())
	if m.start(ctx, defaultPort, false) == nil {
		t.Fatal("switched silently")
	}
	must(t, m.start(ctx, defaultPort, true))
	if m.cfg.Host != "nA" || m.cfg.Owner != 1000 {
		t.Fatal("old trust carried over")
	}
}

func TestLiveUnshareAndRevocationSurviveRestart(t *testing.T) {
	ctx := t.Context()
	file := filepath.Join(t.TempDir(), "settings.json")
	m := restored(t, file)
	first, second := t.TempDir(), t.TempDir()
	keep := filepath.Join(first, "private.txt")
	must(t, os.WriteFile(keep, []byte("never delete"), 0600))
	must(t, m.addFolder(first, true))
	must(t, m.start(ctx, 8787, false))
	s := m.sharing.remote
	id := s.shares[0].ID
	must(t, m.addFolder(second, true))
	other := s.shares[1].ID
	must(t, m.permission(id, true, false))
	if !s.shares[0].Upload {
		t.Fatal("live change not applied")
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for range 10 {
				invoke(s, "GET", "/api/list?share="+id, "", nil)
				invoke(s, "GET", "/api/device", "", nil)
			}
		})
	}
	w := control(t, m, "remove", map[string]string{"id": id})
	wg.Wait()
	if w.Code != 200 || m.sharing == nil || len(s.shares) != 1 {
		t.Fatal(w.Body.String())
	}
	for _, route := range []string{"file", "list", "archive", "upload", "folder"} {
		method := "GET"
		if route == "upload" || route == "folder" {
			method = "POST"
		}
		if w = invoke(s, method, "/api/"+route+"?share="+id+"&path=private.txt&name=bad", "", nil); w.Code != 404 {
			t.Fatal(route, w.Code)
		}
	}
	if invoke(s, "GET", "/api/list?share="+other, "", nil).Code != 200 {
		t.Fatal("other share interrupted")
	}
	b, err := os.ReadFile(keep)
	must(t, err)
	if string(b) != "never delete" {
		t.Fatal("modified user's data")
	}
	m.shutdown()
	m = restored(t, file)
	m.check(ctx)
	if len(m.cfg.Folders) != 1 || m.sharing == nil || m.sharing.remote.shares[0].ID != other {
		t.Fatal("revived old share")
	}
	addr := m.sharing.addr
	must(t, m.remove(other))
	if m.cfg.Running || len(m.cfg.Folders) != 0 || m.sharing != nil {
		t.Fatal("last removal didn't stop the service")
	}
	if conn, err := net.DialTimeout("tcp", addr, time.Second); err == nil {
		conn.Close()
		t.Fatal("port left open")
	}
	m.shutdown()
	m = restored(t, file)
	m.check(ctx)
	if m.sharing != nil || len(m.cfg.Folders) != 0 {
		t.Fatal("last removal didn't persist")
	}
	must(t, m.addFolder(first, true))
	if id == m.cfg.Folders[0].ID {
		t.Fatal("new share re-used revoked ID")
	}
}

func TestSettingsCorruptionReplacementAndWriteFailure(t *testing.T) {
	ctx := t.Context()
	data := t.TempDir()
	file := filepath.Join(data, "settings.json")
	m := restored(t, file)
	if m.addFolder(data, true) == nil {
		t.Fatal("published settings")
	}
	first, second := t.TempDir(), t.TempDir()
	must(t, m.addFolder(first, true))
	must(t, m.addFolder(second, true))
	must(t, m.start(ctx, 8787, false))
	m.shutdown()
	old := first + "-replaced"
	must(t, os.Rename(first, old))
	t.Cleanup(func() { _ = os.Rename(old, first) })
	must(t, os.Mkdir(first, 0700))
	m = restored(t, file)
	m.check(ctx)
	if m.sharing == nil || len(m.sharing.remote.shares) != 1 || m.sharing.remote.shares[0].source != second {
		t.Fatal("replacement directory was shared")
	}
	m.shutdown()
	must(t, os.WriteFile(file, []byte(`{"version":1,"running":true}`), 0600))
	if _, err := readSettings(file); err == nil {
		t.Fatal("accepted corrupt settings")
	}
	m = restored(t, filepath.Join(data, "other.json"))
	m.file = filepath.Join(file, "unwritable.json")
	if m.addFolder(first, true) == nil || len(m.cfg.Folders) != 0 {
		t.Fatal("reported unsaved setting as saved")
	}
}

func TestUnshareInterruptsStalledTransfer(t *testing.T) {
	m := restored(t, filepath.Join(t.TempDir(), "settings.json"))
	first := t.TempDir()
	must(t, m.addFolder(first, true))
	must(t, m.addFolder(t.TempDir(), true))
	id := m.cfg.Folders[0].ID
	must(t, m.permission(id, true, false))
	must(t, m.start(t.Context(), defaultPort, false))
	s := m.sharing.remote
	socket, err := net.DialTimeout("tcp", m.sharing.addr, 3*time.Second)
	must(t, err)
	defer socket.Close()
	must(t, socket.SetDeadline(time.Now().Add(8*time.Second)))
	_, err = fmt.Fprintf(socket, "POST /api/upload?share=%s&name=incomplete.bin HTTP/1.1\r\nHost: %s\r\nX-PrivateFiles: 1\r\nContent-Length: 1000000\r\n\r\nhello", id, m.sharing.addr)
	must(t, err)
	wait := func(want bool) {
		t.Helper()
		for end := time.Now().Add(4 * time.Second); time.Now().Before(end); {
			entries, err := os.ReadDir(first)
			must(t, err)
			pending := false
			for _, e := range entries {
				if e.Name() == "incomplete.bin" {
					t.Fatal("uncommitted upload was published")
				}
				if stagingName(e.Name()) {
					pending = true
				}
			}
			if pending == want {
				return
			}
			time.Sleep(15 * time.Millisecond)
		}
		t.Fatalf("staged transfer present, expected %v", want)
	}
	wait(true)
	must(t, m.remove(id))
	if _, err = io.ReadFull(socket, make([]byte, 1)); err == nil {
		t.Fatal("socket was not closed")
	}
	wait(false)
	if invoke(s, "GET", "/api/device", "", nil).Code != 200 {
		t.Fatal("other shares went offline")
	}
	// Staging cleanup precedes the deferred activity write. Wait for that
	// write before the test removes the settings directory.
	deadline := time.Now().Add(4 * time.Second)
	for {
		events := m.events(nil, false)
		if len(events) > 0 {
			e := events[0]
			if e.Action != "upload" || e.Name != "incomplete.bin" || e.Status < 400 {
				t.Fatalf("unexpected interrupted upload record: %+v", e)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("interrupted upload was not logged")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPriorReleaseRequiresExplicitStart(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.json")
	m := restored(t, file)
	must(t, m.addFolder(t.TempDir(), false))
	must(t, m.start(t.Context(), defaultPort, false))
	m.shutdown()
	old := m.cfg.clone()
	old.Version = 1
	old.LegacyPeers = []trustedPeer{{ID: "nPhone", Name: "phone", IP: "100.80.11.22"}}
	must(t, writeSettings(file, old))
	m = restored(t, file)
	m.check(t.Context())
	if m.cfg.Running || m.sharing != nil || len(m.cfg.Folders) != 1 || m.cfg.Folders[0].ID != old.Folders[0].ID || len(m.cfg.LegacyPeers) > 0 {
		t.Fatal("unexpected automatic widening of access or folder loss")
	}
	must(t, m.start(t.Context(), defaultPort, false))
	if m.sharing == nil || m.state(t.Context())["pin"] != nil || strings.Contains(m.sharing.url(), "#") {
		t.Fatal("invalid access address")
	}
	if w := control(t, m, "invite", map[string]bool{"enabled": true}); w.Code != 404 {
		t.Fatal("legacy pairing option still active")
	}
	m.shutdown()
	m = restored(t, file)
	m.check(t.Context())
	if m.sharing == nil {
		t.Fatal("new settings did not auto resume")
	}
}

func TestRejectLiveRootReplacement(t *testing.T) {
	m, dir, id := testDesktop(t)
	other := filepath.Join(t.TempDir(), "other")
	must(t, os.Mkdir(other, 0700))
	must(t, m.addFolder(other, false))
	must(t, m.start(t.Context(), defaultPort, false))
	stamp := time.Unix(1700000000, 0)
	must(t, os.Chtimes(other, stamp, stamp))
	m.check(t.Context())
	if m.sharing.remote.shares[1].Changed != stamp.UnixMilli() {
		t.Fatal("stale root time")
	}
	if e := os.Rename(dir, dir+"-moved"); e != nil {
		t.Skip("system locks open directories")
	}
	must(t, os.Mkdir(dir, 0700))
	m.check(t.Context())
	if m.sharing == nil || len(m.sharing.remote.shares) != 1 || m.sharing.remote.shares.find(id) != nil {
		t.Fatal("replaced root remained visible")
	}
	if state := m.state(t.Context()); state["shares"].([]folderView)[0].Available {
		t.Fatal("replacement appeared available")
	}
	if w := invoke(m.sharing.remote, "GET", "/api/list?share="+id, "", nil); w.Code != 404 {
		t.Fatal("access after replacement", w.Code)
	}
}
