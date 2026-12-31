package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestClipboardSharedUntilStopped(t *testing.T) {
	_, s := seed(t)
	s.m.control = randomToken(32)
	const route = "/api/clipboard"
	const local = "library/local/clipboard"
	const msg = `{"action":"send","text":"  提纲\nhttps://example.org/#共享 <a> " }`
	if w := invoke(s, "POST", route, msg, nil, func(r *http.Request) { r.RemoteAddr = "100.77.3.6:1212" }); w.Code != 403 {
		t.Fatal("unverified sender", w.Code)
	}
	if w := invoke(s, "POST", route, msg, nil, func(r *http.Request) { r.Header.Del("X-PrivateFiles") }); w.Code != 403 {
		t.Fatal("forged request", w.Code)
	}
	if w := invoke(s, "POST", route, msg, nil); w.Code != 200 {
		t.Fatal(w.Body)
	}
	if w := localRequest(s.m, "GET", local, "", false, nil); w.Code != 401 {
		t.Fatal(w.Body)
	}
	w := localRequest(s.m, "GET", local, "", true, nil)
	if w.Code != 200 || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
		t.Fatal(w.Code)
	}
	var b clipBoard
	must(t, json.Unmarshal(w.Body.Bytes(), &b))
	if len(b.Items) != 1 || b.Items[0].Text != "  提纲\nhttps://example.org/#共享 <a> " || b.Rev == "" {
		t.Fatal(b)
	}
	if w := invoke(s, "GET", route+"?rev="+b.Rev, "", nil); !strings.Contains(w.Body.String(), "unchanged") {
		t.Fatal(w.Body)
	}
	if w := invoke(s, "POST", route, `{"action":"clear","rev":"stale"}`, nil); w.Code != 409 || len(s.board.Items) != 1 {
		t.Fatal(w.Body)
	}
	if w := invoke(s, "POST", route, `{"action":"remove","id":"`+b.Items[0].ID+`"}`, nil); w.Code != 200 || len(s.board.Items) != 0 {
		t.Fatal(w.Body)
	}
	invoke(s, "POST", route, msg, nil)
	if w := invoke(s, "POST", route, `{"action":"clear","rev":"`+s.board.Rev+`"}`, nil); w.Code != 200 || len(s.board.Items) != 0 {
		t.Fatal(w.Body)
	}
	invoke(s, "POST", route, msg, nil)
	s.m.shutdown()
	if len(s.board.Items) != 0 {
		t.Fatal("retained after stop")
	}
	if w := localRequest(s.m, "GET", local, "", true, nil); w.Code == 200 {
		t.Fatal("inactive board accessible")
	}
}
func TestClipboardCapacityAndExpiry(t *testing.T) {
	var b clipBoard
	now := time.Now()
	for _, bad := range []string{"", "\n  ", strings.Repeat("🗒", clipBytes/4+1), "\x00"} {
		if b.change(clipChange{Action: "send", Text: bad}, now) == "" {
			t.Fatal("invalid accepted")
		}
	}
	for i := 0; i < clipLimit+5; i++ {
		if b.change(clipChange{Action: "send", Text: "test"}, now.Add(time.Duration(i)*time.Second)) != "" {
			t.Fatal(i)
		}
	}
	if len(b.Items) != clipLimit || b.Items[clipLimit-1].At != now.Add(5*time.Second).UnixMilli() {
		t.Fatal("limit failed")
	}
	rev := b.Rev
	b.expire(now.Add(clipLifetime + 5*time.Second))
	if b.Rev == rev || len(b.Items) != clipLimit-1 {
		t.Fatal("cutoff failed")
	}
	b.expire(now.Add(clipLifetime + time.Minute))
	if len(b.Items) != 0 {
		t.Fatal("expired content retained")
	}
}

func TestOneHourClipboardExpiry(t *testing.T) {
	start := time.Unix(1700000000, 0)
	b := clipBoard{Rev: "before"}
	b.prepend(clip{ID: "first", Text: "message", At: start.UnixMilli()})
	b.prepend(clip{ID: "second", Name: "image.png", At: start.Add(20 * time.Minute).UnixMilli(), data: []byte{1}})
	for _, elapsed := range []time.Duration{30 * time.Minute, time.Hour - time.Millisecond} {
		b.expire(start.Add(elapsed))
		if len(b.Items) != 2 || b.Rev != "before" {
			t.Fatal("premature expiration", elapsed)
		}
	}
	b.expire(start.Add(time.Hour))
	if len(b.Items) != 1 || b.Items[0].ID != "second" || b.Rev == "before" {
		t.Fatal("wrong expiration boundary")
	}
	b.expire(start.Add(80 * time.Minute))
	if len(b.Items) != 0 {
		t.Fatal("expired attachment remains")
	}
}
