package main

import (
	"os"
	"strconv"
	"strings"
)

func readCounters() counters {
	var c counters
	cpu, _ := os.ReadFile("/proc/stat")
	mem, _ := os.ReadFile("/proc/meminfo")
	net, _ := os.ReadFile("/proc/net/dev")
	c.total, c.busy = procCPU(string(cpu))
	c.memory = procMemory(string(mem))
	c.links = procTraffic(string(net))
	c.disk = systemDisk()
	return c
}

func procCPU(stat string) (uint64, uint64) {
	line, _, _ := strings.Cut(stat, "\n")
	fields := strings.Fields(line)
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0
	}
	// user, nice, system, idle, iowait, irq, softirq, steal. Both guest
	// counters are already included in user/nice.
	var total, idle uint64
	for i, field := range fields[1:min(len(fields), 9)] {
		n, err := strconv.ParseUint(field, 10, 64)
		if err != nil {
			return 0, 0
		}
		total += n
		if i == 3 || i == 4 {
			idle += n
		}
	}
	return total, total - idle
}

func procMemory(mem string) *capacity {
	var total, free uint64
	var haveFree bool
	for line := range strings.Lines(mem) {
		key, val, _ := strings.Cut(line, ":")
		if key != "MemTotal" && key != "MemAvailable" {
			continue
		}
		fields := strings.Fields(val)
		if len(fields) != 2 || fields[1] != "kB" {
			return nil
		}
		kb, err := strconv.ParseUint(fields[0], 10, 54)
		if err != nil {
			return nil
		}
		if key == "MemTotal" {
			total = kb * 1024
		} else {
			free = kb * 1024
			haveFree = true
		}
		if total > 0 && haveFree {
			return usage(total, free)
		}
	}
	return nil
}

func procTraffic(dev string) map[string]traffic {
	links := make(map[string]traffic)
	for line := range strings.Lines(dev) {
		name, fields, ok := strings.Cut(line, ":")
		name = strings.TrimSpace(name)
		if !ok || name == "" || name == "lo" || strings.HasPrefix(name, "tailscale") ||
			strings.HasPrefix(name, "tun") || strings.HasPrefix(name, "veth") || strings.HasPrefix(name, "docker") || strings.HasPrefix(name, "br-") {
			continue
		}
		parts := strings.Fields(fields)
		if len(parts) < 9 {
			continue
		}
		rx, e1 := strconv.ParseUint(parts[0], 10, 64)
		tx, e2 := strconv.ParseUint(parts[8], 10, 64)
		if e1 == nil && e2 == nil {
			links[name] = traffic{rx, tx}
		}
	}
	return links
}
