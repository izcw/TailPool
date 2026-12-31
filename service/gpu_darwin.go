package main

import (
	"context"
	"os/exec"
	"regexp"
	"strconv"
	"time"
)

type gpuCounter struct{}

var gpuUsage = regexp.MustCompile(`"Device Utilization %"\s*=\s*([0-9]+)`)

// Drivers that publish IOAccelerator performance statistics expose GPU
// load here without requiring root, powermetrics or a helper installation.
func (gpuCounter) read() *float64 {
	ctx, cancel := context.WithTimeout(context.Background(), 800*time.Millisecond)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/sbin/ioreg", "-r", "-c", "IOAccelerator", "-l", "-d", "1", "-w", "0", "-k", "PerformanceStatistics").Output()
	if err != nil {
		return nil
	}
	var peak *float64
	for _, match := range gpuUsage.FindAllSubmatch(out, -1) {
		if v, e := strconv.ParseFloat(string(match[1]), 64); e == nil {
			if pct := gpuPercent(v); pct != nil && (peak == nil || *pct > *peak) {
				peak = pct
			}
		}
	}
	return peak
}
