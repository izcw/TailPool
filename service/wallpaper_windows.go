package main

import (
	"context"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var systemParametersInfo = user32.NewProc("SystemParametersInfoW")

func systemWallpaper(context.Context) string {
	if path, ok := primaryWallpaper(); ok && (path == "" || wallpaperFile(path) != nil) {
		return path
	}
	// Without Explorer's desktop service, read the user's persisted value
	// each time. SPI_GETDESKWALLPAPER may still be the value cached when a
	// long-running tray process started. An empty value is a solid colour.
	key, err := registry.OpenKey(registry.CURRENT_USER, `Control Panel\Desktop`, registry.QUERY_VALUE)
	if err == nil {
		path, _, err := key.GetStringValue("WallPaper")
		key.Close()
		if err == nil {
			return path
		}
	}
	const spiGetDeskWallpaper = 0x0073
	buf := make([]uint16, 32768)
	ok, _, _ := systemParametersInfo.Call(spiGetDeskWallpaper, uintptr(len(buf)), uintptr(unsafe.Pointer(&buf[0])), 0)
	if ok != 0 {
		return windows.UTF16ToString(buf)
	}
	return ""
}

// IDesktopWallpaper resolves the current slide and supports different images
// on each monitor. Windows defines the primary monitor's origin as (0,0).
// Use the per-user fallback when Explorer has no COM service.
func primaryWallpaper() (string, bool) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); err != nil && err != syscall.Errno(1) {
		return "", false
	}
	defer windows.CoUninitialize()
	cls, _ := windows.GUIDFromString("{C2CF3110-460E-4FC1-B9D0-8A1C0C9CC4BD}")
	iid, _ := windows.GUIDFromString("{B92B56A9-8B55-4E14-9A89-0199BBB6F93B}")
	create := windows.NewLazySystemDLL("ole32.dll").NewProc("CoCreateInstance")
	var desktop *comObject
	hr, _, _ := create.Call(uintptr(unsafe.Pointer(&cls)), 0, 5, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&desktop)))
	if int32(hr) < 0 || desktop == nil {
		return "", false
	}
	defer desktop.call(2)
	const (
		getWallpaper              = 4
		getMonitorDevicePathAt    = 5
		getMonitorDevicePathCount = 6
		getMonitorRect            = 7
	)
	var count uint32
	if desktop.call(getMonitorDevicePathCount, uintptr(unsafe.Pointer(&count))) != 0 {
		return "", false
	}
	for i := uint32(0); i < count; i++ {
		var id *uint16
		if desktop.call(getMonitorDevicePathAt, uintptr(i), uintptr(unsafe.Pointer(&id))) != 0 || id == nil {
			continue
		}
		var bounds windows.Rect
		ok := desktop.call(getMonitorRect, uintptr(unsafe.Pointer(id)), uintptr(unsafe.Pointer(&bounds))) == 0
		if !ok || bounds.Left != 0 || bounds.Top != 0 || bounds.Right <= 0 || bounds.Bottom <= 0 {
			windows.CoTaskMemFree(unsafe.Pointer(id))
			continue
		}
		var file *uint16
		status := desktop.call(getWallpaper, uintptr(unsafe.Pointer(id)), uintptr(unsafe.Pointer(&file)))
		windows.CoTaskMemFree(unsafe.Pointer(id))
		if file != nil {
			defer windows.CoTaskMemFree(unsafe.Pointer(file))
		}
		if status != 0 || file == nil {
			return "", false
		}
		return windows.UTF16PtrToString(file), true
	}
	return "", false
}
