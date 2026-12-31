package main

import (
	"encoding/binary"
	"strconv"
	"sync"
	"syscall"
	"unsafe"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

// Bind libSystem once. Keep one send right for process lifetime, not one
// per sample. Avoid spawning top / vm_stat and parsing localized output.
var machStatistics = sync.OnceValue(func() func(int32) []uint32 {
	self, e1 := purego.Dlsym(purego.RTLD_DEFAULT, "mach_host_self")
	stats, e2 := purego.Dlsym(purego.RTLD_DEFAULT, "host_statistics")
	if e1 != nil || e2 != nil {
		return nil
	}
	var hostSelf func() uint32
	var hostStats func(uint32, int32, *uint32, *uint32) int32
	purego.RegisterFunc(&hostSelf, self)
	purego.RegisterFunc(&hostStats, stats)
	host := hostSelf()
	return func(flavor int32) []uint32 {
		var result [32]uint32
		count := uint32(len(result))
		if hostStats(host, flavor, &result[0], &count) != 0 || count > uint32(len(result)) {
			return nil
		}
		return result[:count]
	}
})

func readCounters() counters {
	c := counters{disk: systemDisk(), links: darwinTraffic()}
	if sample := machStatistics(); sample != nil {
		const hostVMInfo, hostCPULoadInfo = 2, 3
		if ticks := sample(hostCPULoadInfo); len(ticks) >= 4 {
			c.busy = uint64(ticks[0]) + uint64(ticks[1]) + uint64(ticks[3])
			c.total = c.busy + uint64(ticks[2])
		}
		if vm := sample(hostVMInfo); len(vm) >= 4 {
			total, _ := unix.SysctlUint64("hw.memsize")
			// Estimate available memory from free and inactive pages.
			c.memory = usage(total, (uint64(vm[0])+uint64(vm[2]))*uint64(unix.Getpagesize()))
		}
	}
	return c
}

func darwinTraffic() map[string]traffic {
	data, err := syscall.RouteRIB(unix.NET_RT_IFLIST2, 0)
	if err != nil {
		return nil
	}
	links := make(map[string]traffic)
	for len(data) >= 4 {
		n := int(binary.NativeEndian.Uint16(data))
		if n < 4 || n > len(data) {
			break
		}
		if data[3] == unix.RTM_IFINFO2 && n >= unix.SizeofIfMsghdr2 {
			m := (*unix.IfMsghdr2)(unsafe.Pointer(&data[0]))
			if m.Flags&(unix.IFF_LOOPBACK|unix.IFF_POINTOPOINT) == 0 && m.Flags&unix.IFF_UP != 0 {
				links[strconv.Itoa(int(m.Index))] = traffic{m.Data.Ibytes, m.Data.Obytes}
			}
		}
		data = data[n:]
	}
	return links
}
