package main

import (
	"path/filepath"
	"slices"
	"testing"
)

func TestDeviceOrderSurvivesRestart(t *testing.T) {
	file := filepath.Join(t.TempDir(), "profile", "settings.json")
	m := restored(t, file)
	cfg := m.cfg.clone()
	for i, id := range []string{"nA", "nB"} {
		cfg.Links = append(cfg.Links, serverLink{linkedDevice: linkedDevice{ID: id, Name: id, Address: []string{"100.90.20.31", "100.90.20.32"}[i], Port: 8787}, Host: "nHost", Owner: 33})
	}
	m.mu.Lock()
	err := m.saveLocked(cfg)
	m.mu.Unlock()
	must(t, err)
	order := []string{"nB", "host", "nA"}
	update := func(ids []string) int { return control(t, m, "order", fields{"ids": ids}).Code }
	if update(order) != 200 {
		t.Fatal("save order")
	}
	for _, bad := range [][]string{nil, {"host", "host"}, {"host", "nOther"}, {"nA", "nB"}} {
		if update(bad) == 200 {
			t.Fatal("invalid order accepted", bad)
		}
	}
	m.shutdown()
	m = restored(t, file)
	if !slices.Equal(m.cfg.DeviceOrder, order) || !slices.Equal(m.cfg.Links, cfg.Links) {
		t.Fatal("wrong order or changed connections", m.cfg)
	}
	if res := control(t, m, "unlink", fields{"id": "nB"}); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	if !slices.Equal(m.cfg.DeviceOrder, order[1:]) {
		t.Fatal("removed ID retained", m.cfg.DeviceOrder)
	}
}
