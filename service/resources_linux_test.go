package main

import "testing"

func TestProcCounters(t *testing.T) {
	if total, busy := procCPU("cpu  1 2 3 80 5 3 4 2 9 1\ncpu0 2 3 4"); total != 100 || busy != 15 {
		t.Fatal(total, busy)
	}
	if total, _ := procCPU("cpu x 1 2 3"); total != 0 {
		t.Fatal(total)
	}
	if procMemory("MemTotal: 90 kB") == nil && procMemory("MemTotal: 90 kB\nMemAvailable: 98 kB") == nil {
		mem := procMemory("MemTotal: 90 kB\nMemAvailable: 35 kB")
		if mem == nil || mem.Total != 90*1024 || mem.Used != 55*1024 {
			t.Fatal(mem)
		}
	} else {
		t.Fatal("missing or inconsistent memory")
	}
	links := procTraffic("lo: 1 1 1 1 1 1 1 1 1\ntailscale0: 3 1 1 1 1 1 1 1 4\n  eth0: 100 2 0 0 0 0 0 0 30 2")
	if len(links) != 1 || links["eth0"] != (traffic{100, 30}) {
		t.Fatal(links)
	}
}
