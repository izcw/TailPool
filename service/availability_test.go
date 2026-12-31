package main

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestPeerAvailability(t *testing.T) {
	m, _, _ := testDesktop(t)
	m.run = previewCLI
	host, _, err := m.roster(t.Context(), true)
	must(t, err)
	roots := m.cfg.openSaved()
	defer roots.close()
	s := m.newShared(host, roots)
	m.sharing = &active{remote: s, web: server(s)}
	var reply string
	calls := 0
	rt := testTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Method != "GET" || req.URL.String() != "http://100.92.16.20:8787/api/device" || req.Header.Get("X-PrivateFiles-Control") != "" {
			t.Fatal("unexpected status request", req.Method, req.URL)
		}
		return &http.Response{Request: req, StatusCode: 200, Body: io.NopCloser(strings.NewReader(reply))}, nil
	})
	m.devices.clients = map[string]*http.Client{"nMac@100.92.16.20:8787": {Transport: rt}}
	for _, c := range []struct {
		query, body, state string
		count              int
	}{
		{"nNas", "", "offline", 0},
		{"nPhone", "", "offline", 0},
		{"nMac&port=1234", `{"device":{"ip":"100.92.16.20"},"shares":[]}`, "empty", 1},
		{"nMac", `{"device":{"ip":"100.92.16.20"},"shares":[{"name":"personal-file-name"}]}`, "available", 2},
		{"nMac", `{"device":{"ip":"100.68.24.32"},"shares":[]}`, "unavailable", 3},
		{"nMac", "unavailable", "unavailable", 4},
	} {
		reply = c.body
		w := invoke(s, "GET", "/api/availability?target="+c.query, "", nil)
		var state struct{ State string }
		must(t, json.Unmarshal(w.Body.Bytes(), &state))
		if w.Code != 200 || state.State != c.state || calls != c.count || strings.Contains(w.Body.String(), "personal-file-name") {
			t.Fatalf("%s got HTTP %d, %d calls, %s", c.query, w.Code, calls, w.Body.String())
		}
	}
}
