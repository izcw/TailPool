package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestResourceRates(t *testing.T) {
	prev := counters{at: time.Now(), total: 500, busy: 100, links: map[string]traffic{"one": {1000, 200}, "reset": {900, 900}}}
	now := counters{at: prev.at.Add(2 * time.Second), total: 900, busy: 180, links: map[string]traffic{"one": {1200, 800}, "reset": {50, 60}, "new": {9000, 9000}}}
	r := measure(prev, now)
	if r.CPU == nil || *r.CPU != 20 || r.Network == nil || *r.Network != (traffic{100, 300}) {
		t.Fatalf("bad deltas %+v", r)
	}
	for _, p := range []counters{{}, now, {at: prev.at.Add(-time.Minute), total: 500, busy: 90}, {at: prev.at, total: 990, busy: 20}} {
		if r := measure(p, now); r.CPU != nil || r.Network != nil {
			t.Fatal("stale counters", r)
		}
	}
	if usage(0, 0) != nil || usage(3, 9) != nil || usage(7, 2).Used != 5 {
		t.Fatal("capacity")
	}
}

func TestResourceSnapshot(t *testing.T) {
	var s resourceSampler
	first := s.current()
	if first.CPU != nil || first.Network != nil || first.Memory == nil || first.Disk == nil || first.Memory.Total == 0 || first.Disk.Total == 0 {
		t.Fatalf("incomplete system counters %+v", first)
	}
	// Simulate expiration, then check all readers see one fresh snapshot.
	s.last.at = s.last.at.Add(-2 * time.Second)
	s.last.total, s.last.busy = 1, 0
	var wg sync.WaitGroup
	var results [16]resources
	for i := range results {
		wg.Go(func() { results[i] = s.current() })
	}
	wg.Wait()
	for _, current := range results {
		if current != results[0] || current.CPU == nil || *current.CPU < 0 || *current.CPU > 100 {
			t.Fatalf("concurrent sample %+v", current)
		}
	}
}

func TestResourceAccess(t *testing.T) {
	_, s := seed(t)
	path := "/api/resources"
	w := invoke(s, "GET", path, "", nil)
	if w.Code != 200 || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
		t.Fatal(w.Code, w.Body.String())
	}
	var data map[string]any
	must(t, json.Unmarshal(w.Body.Bytes(), &data))
	if len(data) != 7 || data["threads"] == nil || data["at"] == nil || data["memory"] == nil || data["disk"] == nil || data["network"] != nil || data["cpu"] != nil {
		t.Fatal("unexpected resource data", data)
	}
	if w := invoke(s, "GET", path, "", nil, func(r *http.Request) { r.RemoteAddr = "100.80.11.30:5199"; r.Header.Set("X-Forwarded-For", phone) }); w.Code != 403 {
		t.Fatal("unrecognized peer", w.Code)
	}
	if w := invoke(s, "POST", path, "{}", nil); w.Code < 400 {
		t.Fatal("unexpected write", w.Code)
	}
	s.m.sharing = nil
	if w := invoke(s, "GET", path, "", nil); w.Code != 503 {
		t.Fatal("inactive", w.Code)
	}
	m, _, _ := testDesktop(t)
	local := "library/local/resources"
	if w := localRequest(m, "GET", local, "", false, nil); w.Code != 401 {
		t.Fatal("local secret required", w.Code)
	}
	if w := localRequest(m, "GET", local, "", true, nil); w.Code != 200 {
		t.Fatal("local", w.Code)
	}
	if w := localRequest(m, "POST", local, "{}", true, nil); w.Code != 405 {
		t.Fatal("post", w.Code)
	}
	m.run = previewCLI
	must(t, m.changeLink(t.Context(), linkRequest{"nMac", 8787}, false))
	_, client, err := m.linkedTarget(t.Context(), "nMac")
	must(t, err)
	client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "http://100.92.16.20:8787/api/resources" || r.Header.Get("X-PrivateFiles-Control") != "" || r.Header.Get("Cookie") != "" {
			t.Fatal("peer authorization", r.URL)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"cpu":27}`))}, nil
	})
	if w := localRequest(m, "GET", "library/nMac/resources", "", true, nil); w.Code != 200 || w.Body.String() != `{"cpu":27}` {
		t.Fatal("peer", w.Code, w.Body.String())
	}
}

func TestInspectorSamples(t *testing.T) {
	m, dir, id := testDesktop(t)
	route := "library/local/metadata?share=" + id + "&path=notes.txt"
	if w := localRequest(m, "GET", route, "", true, nil); strings.Contains(w.Body.String(), "draft") {
		t.Fatal("sample must be explicit")
	}
	for _, entry := range []struct{ input, want string }{
		{"<b>test</b>\r\n你好", "<b>test</b>\r\n你好"},
		{strings.Repeat("你", 1200), strings.Repeat("你", 682)},
		{"bin\x00ary", ""},
	} {
		must(t, os.WriteFile(filepath.Join(dir, "notes.txt"), []byte(entry.input), 0600))
		w := localRequest(m, "GET", route+"&sample=1", "", true, nil)
		var body struct {
			Sample  string
			Created int64
			Lines   int
		}
		must(t, json.Unmarshal(w.Body.Bytes(), &body))
		if w.Code != 200 || body.Sample != entry.want || body.Created < 0 || body.Created > time.Now().Add(time.Minute).UnixMilli() {
			t.Fatal("invalid sample", w.Code, body)
		}
		if strings.Contains(entry.input, "<b>") && body.Lines != 2 {
			t.Fatal("line counting", body)
		}
	}
}
