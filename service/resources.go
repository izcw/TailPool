package main

import (
	"math"
	"runtime"
	"sync"
	"time"
)

// The API only exports aggregate counters. No process list, volume names,
// interface identifiers or addresses are exposed to another computer.
type capacity struct {
	Used  uint64 `json:"used"`
	Total uint64 `json:"total"`
}

func usage(total, free uint64) *capacity {
	if total == 0 || free > total {
		return nil
	}
	return &capacity{Used: total - free, Total: total}
}

type traffic struct {
	Receive uint64 `json:"receive"`
	Send    uint64 `json:"send"`
}

type counters struct {
	at           time.Time
	total, busy  uint64
	memory, disk *capacity
	links        map[string]traffic
}

type resources struct {
	GPU     *float64  `json:"gpu"`
	Threads int       `json:"threads"`
	At      int64     `json:"at"`
	CPU     *float64  `json:"cpu"`
	Memory  *capacity `json:"memory"`
	Disk    *capacity `json:"disk"`
	Network *traffic  `json:"network"`
}

func measure(prev, now counters) resources {
	r := resources{Threads: runtime.NumCPU(), At: now.at.UnixMilli(), Memory: now.memory, Disk: now.disk}
	d := now.at.Sub(prev.at)
	// The first reading and visits after a long idle period have no useful
	// rate yet. Null distinguishes warming up or unavailable from genuine 0.
	if prev.at.IsZero() || d <= 0 || d > 15*time.Second {
		return r
	}
	if prev.total > 0 && now.total > prev.total && now.busy >= prev.busy {
		total, used := now.total-prev.total, now.busy-prev.busy
		if used <= total {
			pct := math.Round(1000*float64(used)/float64(total)) / 10
			r.CPU = &pct
		}
	}
	var delta traffic
	valid := false
	for key, cur := range now.links {
		old, ok := prev.links[key]
		if !ok || cur.Receive < old.Receive || cur.Send < old.Send {
			continue // interface appeared or reset, skip its first interval
		}
		valid = true
		delta.Receive += cur.Receive - old.Receive
		delta.Send += cur.Send - old.Send
	}
	if valid {
		r.Network = &traffic{
			Receive: uint64(math.Round(float64(delta.Receive) / d.Seconds())),
			Send:    uint64(math.Round(float64(delta.Send) / d.Seconds())),
		}
	}
	return r
}

// All open clients share a single sample per second. No background sampler
// runs when there is no dashboard open. Never hold manager.mu for OS calls.
type resourceSampler struct {
	gpu  gpuCounter
	mu   sync.Mutex
	last counters
	data resources
}

func (s *resourceSampler) current() resources {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Since(s.last.at) >= time.Second {
		next := readCounters()
		next.at = time.Now()
		s.data = measure(s.last, next)
		s.data.GPU = s.gpu.read()
		s.last = next
	}
	return s.data
}

// Several drivers report one counter per physical engine rather than a
// single GPU load. Report the busiest engine, never the sum of engines.
func gpuPercent(value float64) *float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 100 {
		return nil
	}
	pct := math.Round(value*10) / 10
	return &pct
}
