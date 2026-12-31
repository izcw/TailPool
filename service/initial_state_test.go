package main

import (
	"context"
	"testing"
)

func TestInitialStateDoesNotBlockOnCLI(t *testing.T) {
	calls := 0
	m := &manager{run: func(context.Context, ...string) ([]byte, error) {
		calls++
		return nil, errNoCLI
	}}
	initial := m.readState(t.Context(), true)
	if calls != 0 || initial["active"] != false || initial["probing"] != true || initial["device"] != nil {
		t.Fatal("initial state ran the CLI or reported an unverified identity")
	}
	verified := m.state(t.Context())
	if calls != 1 || verified["probing"] != nil || verified["offline"] == nil || verified["active"] != false {
		t.Fatal("full state must still probe Tailscale, report errors and keep sharing disabled")
	}
}
