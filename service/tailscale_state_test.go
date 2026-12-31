package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Status is the only CLI operation involved in detecting an existing session.
// Login and any reauthentication remain in the installed Tailscale client.
func TestTailscaleSessionStates(t *testing.T) {
	for _, tc := range []struct {
		name, state, issue string
		failure            error
	}{
		{"not-installed", "", "missing", errNoCLI},
		{"service-not-running", "", "offline", errors.New("failed to connect to local tailscaled")},
		{"signed-out", "NeedsLogin", "login", nil},
		{"waiting-for-approval", "NeedsMachineAuth", "approval", nil},
		{"disconnected", "Stopped", "stopped", nil},
		{"connecting", "Starting", "starting", nil},
		{"signed-in", "Running", "", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m, _, id := testDesktop(t)
			m.run = func(_ context.Context, args ...string) ([]byte, error) {
				if strings.Join(args, " ") != "status --json --peers=false" {
					t.Fatalf("unexpected CLI command: %v", args)
				}
				st := strings.Replace(sampleStatus, "Running", tc.state, 1)
				return []byte(strings.Replace(st, "{", `{"AuthURL":"https://example.invalid/pending-login",`, 1)), tc.failure
			}
			w := localRequest(m, http.MethodGet, "manage/state?check=1", "", true, nil)
			var state struct {
				Active, Pending                  bool
				TailscaleIssue, Offline, URL, QR string
				Device                           *device
			}
			must(t, json.Unmarshal(w.Body.Bytes(), &state))
			if w.Code != 200 || state.Active || state.Pending || state.TailscaleIssue != tc.issue || state.URL != "" || state.QR != "" || strings.Contains(w.Body.String(), "pending-login") {
				t.Fatalf("unexpected local state for %s", tc.name)
			}
			if tc.issue != "" {
				if state.Device != nil || state.Offline == "" {
					t.Fatal("offering sharing on an unavailable session")
				}
				response := control(t, m, "start", map[string]int{"port": defaultPort})
				if response.Code != 409 || m.cfg.Running || m.sharing != nil {
					t.Fatal("started without a usable Tailscale connection")
				}
				if res := localRequest(m, http.MethodGet, "library/local/list?share="+id, "", true, nil); res.Code != 200 {
					t.Fatal("local files became unavailable")
				}
			} else if state.Offline != "" || state.Device == nil || state.Device.IP != testIP {
				t.Fatal("did not reuse the running session")
			}
		})
	}
}

func TestTailscaleRefreshRespectsIdentityAndManualStop(t *testing.T) {
	file := filepath.Join(t.TempDir(), "profile", "settings.json")
	m := restored(t, file)
	must(t, m.addFolder(t.TempDir(), false))
	must(t, m.start(t.Context(), defaultPort, false))
	m.shutdown()
	m = restored(t, file)
	client := sampleStatus
	m.run = func(_ context.Context, args ...string) ([]byte, error) {
		if strings.Join(args, " ") != "status --json --peers=false" {
			t.Fatalf("unexpected CLI command: %v", args)
		}
		return []byte(client), nil
	}
	check := func(active, pending bool, issue string) {
		t.Helper()
		w := localRequest(m, http.MethodGet, "manage/state?check=1", "", true, nil)
		var got struct {
			Active, Pending         bool
			TailscaleIssue, URL, QR string
		}
		must(t, json.Unmarshal(w.Body.Bytes(), &got))
		if w.Code != 200 || got.Active != active || got.Pending != pending || got.TailscaleIssue != issue || (got.URL != "") != active || (got.QR != "") != active {
			t.Fatalf("unexpected state: active=%v, pending=%v, issue=%q", got.Active, got.Pending, got.TailscaleIssue)
		}
	}
	check(true, false, "")
	client = strings.Replace(sampleStatus, "Running", "Stopped", 1)
	check(false, true, "stopped")
	client = strings.Replace(sampleStatus, "Running", "NeedsLogin", 1)
	check(false, true, "login")
	client = strings.Replace(sampleStatus, "123456789000001", "99", 1)
	check(false, true, "")
	client = sampleStatus
	check(true, false, "")
	must(t, m.stop())
	check(false, false, "")
	b, err := os.ReadFile(file)
	must(t, err)
	if strings.Contains(string(b), "AuthURL") || strings.Contains(string(b), m.control) {
		t.Fatal("saved a login credential")
	}
}
