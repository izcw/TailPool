package main

import (
	"math"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// WDDM exposes per-process per-engine utilization. Use the English counter
// API even on localized Windows installations. A missing provider (e.g. an
// older driver or Windows Server without a GPU) is an unavailable reading.
var (
	pdh        = windows.NewLazySystemDLL("pdh.dll")
	pdhOpen    = pdh.NewProc("PdhOpenQueryW")
	pdhAdd     = pdh.NewProc("PdhAddEnglishCounterW")
	pdhCollect = pdh.NewProc("PdhCollectQueryData")
	pdhRead    = pdh.NewProc("PdhGetFormattedCounterArrayW")
	pdhClose   = pdh.NewProc("PdhCloseQuery")
)

type gpuCounter struct {
	mu             sync.Mutex
	query, counter uintptr
	idle           *time.Timer
	retry, last    time.Time
}

func (g *gpuCounter) close() {
	if g.query != 0 {
		pdhClose.Call(g.query)
	}
	g.query, g.counter = 0, 0
}

func (g *gpuCounter) read() *float64 {
	g.mu.Lock()
	defer g.mu.Unlock()
	if time.Now().Before(g.retry) {
		return nil
	}
	initial := g.query == 0 || time.Since(g.last) > 15*time.Second
	if g.query == 0 {
		for _, proc := range []*windows.LazyProc{pdhOpen, pdhAdd, pdhCollect, pdhRead, pdhClose} {
			if proc.Find() != nil {
				g.retry = time.Now().Add(5 * time.Minute)
				return nil
			}
		}
		if result, _, _ := pdhOpen.Call(0, 0, uintptr(unsafe.Pointer(&g.query))); result != 0 {
			g.retry = time.Now().Add(time.Minute)
			return nil
		}
		path := u16(`\GPU Engine(*)\Utilization Percentage`)
		if result, _, _ := pdhAdd.Call(g.query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&g.counter))); result != 0 {
			g.close()
			g.retry = time.Now().Add(time.Minute)
			return nil
		}
	}
	if result, _, _ := pdhCollect.Call(g.query); result != 0 {
		g.close()
		g.retry = time.Now().Add(30 * time.Second)
		return nil
	}
	g.last = time.Now()
	if g.idle != nil {
		g.idle.Stop()
	}
	g.idle = time.AfterFunc(20*time.Second, func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		if time.Since(g.last) >= 20*time.Second {
			g.close()
		}
	})
	if initial {
		return nil
	}
	const moreData = 0x800007d2
	const formatDouble = 0x200
	var size, count uint32
	result, _, _ := pdhRead.Call(g.counter, formatDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&count)), 0)
	if uint32(result) != moreData || size == 0 || size > 8<<20 {
		return nil
	}
	buf := make([]byte, size)
	result, _, _ = pdhRead.Call(g.counter, formatDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&count)), uintptr(unsafe.Pointer(&buf[0])))
	type sample struct {
		name   *uint16
		status uint32
		value  float64
	}
	if result != 0 || uintptr(count) > uintptr(len(buf))/unsafe.Sizeof(sample{}) {
		return nil
	}
	engines := make(map[string]float64)
	for _, v := range unsafe.Slice((*sample)(unsafe.Pointer(&buf[0])), count) {
		if v.status > 1 || v.name == nil || math.IsNaN(v.value) || math.IsInf(v.value, 0) || v.value < 0 {
			continue
		}
		_, engine, ok := strings.Cut(windows.UTF16PtrToString(v.name), "_luid_")
		if !ok {
			continue
		}
		key, _, _ := strings.Cut(engine, "#")
		engines[key] += v.value
	}
	if len(engines) == 0 {
		return nil
	}
	var peak float64
	for _, v := range engines {
		peak = max(peak, v)
	}
	return gpuPercent(min(100, peak))
}
