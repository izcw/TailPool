package main

import (
	"strconv"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	getSystemTimes       = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetSystemTimes")
	globalMemoryStatusEx = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalMemoryStatusEx")
)

func readCounters() counters {
	var c counters
	var idle, kernel, user uint64
	if ok, _, _ := getSystemTimes.Call(uintptr(unsafe.Pointer(&idle)), uintptr(unsafe.Pointer(&kernel)), uintptr(unsafe.Pointer(&user))); ok != 0 && kernel >= idle {
		// GetSystemTimes counts idle ticks in kernel time.
		c.total = kernel + user
		c.busy = c.total - idle
	}
	var memory struct {
		length, load     uint32
		total, available uint64
		pagingAndVirtual [5]uint64
	}
	memory.length = uint32(unsafe.Sizeof(memory))
	if ok, _, _ := globalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&memory))); ok != 0 {
		c.memory = usage(memory.total, memory.available)
	}
	if dir, err := windows.GetSystemDirectory(); err == nil {
		var free, total uint64
		if windows.GetDiskFreeSpaceEx(u16(dir), nil, &total, &free) == nil {
			c.disk = usage(total, free)
		}
	}
	var table *windows.MibIfTable2
	if windows.GetIfTable2Ex(windows.MibIfTableNormal, &table) == nil && table != nil {
		defer windows.FreeMibTable(unsafe.Pointer(table))
		c.links = make(map[string]traffic)
		for _, row := range unsafe.Slice(&table.Table[0], table.NumEntries) {
			// Ignore software loopback, tunnels and filter interfaces so
			// traffic over a VPN isn't counted again at the tunnel layer.
			if row.Type == 24 || row.Type == 131 || row.TunnelType != 0 ||
				row.InterfaceAndOperStatusFlags&2 != 0 || row.OperStatus != windows.IfOperStatusUp {
				continue
			}
			c.links[strconv.FormatUint(row.InterfaceLuid, 10)] = traffic{row.InOctets, row.OutOctets}
		}
	}
	return c
}
