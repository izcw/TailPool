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

// One sampler per machine. A short lease keeps the last minute continuous
// during navigation, with no polling from hidden tabs or idle clients.
type resourceSampler struct {
	gpu        gpuCounter
	gpuPending bool
	lastGPU    *float64
	mu         sync.Mutex
	last       counters
	data       resources
	history    []resources
	until      time.Time
	timer      *time.Timer
}

func (s *resourceSampler) current() resources {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sampleLocked()
}

func (s *resourceSampler) sampleLocked() resources {
	if time.Since(s.last.at) >= time.Second {
		next := readCounters()
		next.at = time.Now()
		s.data = measure(s.last, next)
		// Driver initialization (PDH on Windows, ioreg on macOS) can take
		// seconds. Do not hold the sampling lock or block CPU, RAM and disk.
		if !s.last.at.IsZero() && next.at.Sub(s.last.at) < 15*time.Second {
			s.data.GPU = s.lastGPU
		}
		if !s.gpuPending {
			s.gpuPending = true
			go func() {
				v := s.gpu.read()
				s.mu.Lock()
				s.lastGPU = v
				s.gpuPending = false
				s.mu.Unlock()
			}()
		}
		s.last = next
		s.history = append(s.history, s.data)
		for len(s.history) > 61 || s.history[0].At < s.data.At-60000 {
			s.history = s.history[1:]
		}
	}
	return s.data
}

type resourceReport struct {
	resources
	History []resources `json:"history,omitempty"`
}

func (s *resourceSampler) report(history string) resourceReport {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := resourceReport{resources: s.sampleLocked()}
	if history == "1" || history == "0" {
		s.until = time.Now().Add(time.Minute)
		if s.timer == nil {
			s.timer = time.AfterFunc(time.Second, s.tick)
		}
		if history == "1" {
			out.History = append([]resources(nil), s.history...)
		}
	}
	return out
}

func (s *resourceSampler) tick() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !time.Now().Before(s.until) {
		s.timer = nil
		return
	}
	s.sampleLocked()
	s.timer.Reset(time.Second)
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
