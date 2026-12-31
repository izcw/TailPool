package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type gpuCounter struct{}

func (gpuCounter) read() *float64 {
	var peak *float64
	consider := func(text string) {
		value, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
		if err != nil {
			return
		}
		if pct := gpuPercent(value); pct != nil && (peak == nil || *pct > *peak) {
			peak = pct
		}
	}
	paths, _ := filepath.Glob("/sys/class/drm/card[0-9]*/device/gpu_busy_percent")
	for _, path := range paths {
		if data, err := os.ReadFile(path); err == nil {
			consider(string(data))
		}
	}
	if _, err := os.Stat("/proc/driver/nvidia/version"); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 800*time.Millisecond)
		defer cancel()
		out, err := exec.CommandContext(ctx, "/usr/bin/nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits").Output()
		if err == nil {
			for line := range strings.Lines(string(out)) {
				consider(line)
			}
		}
	}
	return peak
}
