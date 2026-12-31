package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func redirect(info fs.FileInfo) bool {
	if info.Mode()&fs.ModeSymlink != 0 {
		return true
	}
	data, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return ok && data.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0
}
func localVolume(file string) bool {
	vol := filepath.VolumeName(file)
	if len(vol) != 2 || vol[1] != ':' {
		return false
	}
	typ := windows.GetDriveType(u16(vol + "\\"))
	return typ == windows.DRIVE_FIXED || typ == windows.DRIVE_REMOVABLE
}
func u16(s string) *uint16 { v, _ := windows.UTF16PtrFromString(s); return v }

// Use the installed service location or the OS' Program Files directory.
// Never execute a namesake from the share, Downloads, the cwd or a web form.
func installedCLI() string {
	var dirs []string
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\Tailscale`, registry.QUERY_VALUE)
	if err == nil {
		cmd, _, _ := k.GetStringValue("ImagePath")
		_ = k.Close()
		if expanded, e := registry.ExpandString(cmd); e == nil {
			cmd = expanded
		}
		args, _ := windows.DecomposeCommandLine(cmd)
		if len(args) > 0 && strings.EqualFold(filepath.Base(args[0]), "tailscaled.exe") {
			dirs = append(dirs, filepath.Dir(args[0]))
		}
	}
	for _, known := range []*windows.KNOWNFOLDERID{windows.FOLDERID_ProgramFiles, windows.FOLDERID_ProgramFilesX86} {
		if dir, err := windows.KnownFolderPath(known, 0); err == nil {
			dirs = append(dirs, filepath.Join(dir, "Tailscale"))
		}
	}
	for _, dir := range dirs {
		candidate := filepath.Join(dir, "tailscale.exe")
		if !filepath.IsAbs(candidate) || !localVolume(candidate) {
			continue
		}
		if f, err := os.Stat(candidate); err == nil && f.Mode().IsRegular() {
			return candidate
		}
	}
	return ""
}
func tailscaleCLI(ctx context.Context, args ...string) ([]byte, error) {
	exe := installedCLI()
	if exe == "" {
		return nil, errNoCLI
	}
	c := exec.CommandContext(ctx, exe, args...)
	c.Dir = filepath.Dir(exe)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	return c.Output()
}

// IFileOpenDialog runs in its own STA so the network server, tray menu and
// the browser can keep responding while the shell picker is open.
type comObject struct{ vtable *[32]uintptr }

//go:uintptrescapes
func (obj *comObject) call(slot int, args ...uintptr) uint32 {
	argv := append([]uintptr{uintptr(unsafe.Pointer(obj))}, args...)
	result, _, _ := syscall.SyscallN(obj.vtable[slot], argv...)
	runtime.KeepAlive(obj)
	return uint32(result)
}

// Avoid Explorer restoring a stale network location or enumerating Quick
// Access before the first paint. Only seed with a local profile directory.
// Failure to resolve it must not prevent use of the normal system picker.
func startPickerLocally(dialog *comObject) {
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) || !localVolume(home) {
		return
	}
	iid, _ := windows.GUIDFromString("{43826D1E-E718-42EE-BC55-A1E261C37BFE}") // IShellItem
	var folder *comObject
	name := u16(home)
	hr, _, _ := shell32.NewProc("SHCreateItemFromParsingName").Call(
		uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&folder)))
	runtime.KeepAlive(name)
	if int32(hr) < 0 || folder == nil {
		return
	}
	defer folder.call(2)
	dialog.call(12, uintptr(unsafe.Pointer(folder))) // IFileDialog::SetFolder
}

func chooseDirectory() (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); err != nil && err != syscall.Errno(1) {
		return "", err
	}
	defer windows.CoUninitialize()
	cls, _ := windows.GUIDFromString("{DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7}")
	iid, _ := windows.GUIDFromString("{D57C7288-D4AD-4768-BE02-9D969532D960}")
	create := windows.NewLazySystemDLL("ole32.dll").NewProc("CoCreateInstance")
	var dialog *comObject
	hr, _, _ := create.Call(uintptr(unsafe.Pointer(&cls)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&dialog)))
	if int32(hr) < 0 || dialog == nil {
		return "", fmt.Errorf("CoCreateInstance HRESULT %#x", hr)
	}
	defer dialog.call(2)
	const pickFolders = 0x20 | 0x40 | 0x800 | 0x08 | 0x02000000
	if dialog.call(9, pickFolders) != 0 {
		return "", errors.New("IFileDialog::SetOptions failed")
	}
	startPickerLocally(dialog)
	title := u16("选择本机文件夹")
	dialog.call(17, uintptr(unsafe.Pointer(title)))
	runtime.KeepAlive(title)
	code := dialog.call(3, 0)
	if code == 0x800704c7 {
		return "", nil
	}
	if int32(code) < 0 {
		return "", fmt.Errorf("IFileDialog::Show HRESULT %#x", code)
	}
	var item *comObject
	if dialog.call(20, uintptr(unsafe.Pointer(&item))) != 0 || item == nil {
		return "", errors.New("IFileDialog::GetResult failed")
	}
	defer item.call(2)
	var path *uint16
	if item.call(5, 0x80058000, uintptr(unsafe.Pointer(&path))) != 0 || path == nil {
		return "", errors.New("IShellItem::GetDisplayName failed")
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(path))
	return windows.UTF16PtrToString(path), nil
}

func directoryID(f *os.File) (string, error) {
	var info windows.ByHandleFileInformation
	err := windows.GetFileInformationByHandle(windows.Handle(f.Fd()), &info)
	runtime.KeepAlive(f)
	if err != nil {
		return "", err
	}
	if info.FileIndexHigh == 0 && info.FileIndexLow == 0 {
		return "", errors.New("missing directory identity")
	}
	return fmt.Sprintf("%08x:%08x%08x", info.VolumeSerialNumber, info.FileIndexHigh, info.FileIndexLow), nil
}

// Pass a native item identifier to the shell. No command-line parsing or
// invoking a file association (including downloaded executables/shortcuts).
func revealFile(path string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); err != nil && err != syscall.Errno(1) {
		return err
	}
	defer windows.CoUninitialize()
	var item unsafe.Pointer
	parse := shell32.NewProc("SHParseDisplayName")
	selectItem := shell32.NewProc("SHOpenFolderAndSelectItems")
	if parse.Find() != nil || selectItem.Find() != nil {
		return errors.New("missing shell API")
	}
	p := u16(path)
	hr, _, _ := parse.Call(uintptr(unsafe.Pointer(p)), 0, uintptr(unsafe.Pointer(&item)), 0, 0)
	runtime.KeepAlive(p)
	if int32(hr) < 0 || item == nil {
		return fmt.Errorf("SHParseDisplayName HRESULT %#x", hr)
	}
	defer windows.CoTaskMemFree(item)
	hr, _, _ = selectItem.Call(uintptr(item), 0, 0, 0)
	if int32(hr) < 0 {
		return fmt.Errorf("SHOpenFolderAndSelectItems HRESULT %#x", hr)
	}
	return nil
}

func defaultDownloadPath() string {
	dir, err := windows.KnownFolderPath(windows.FOLDERID_Downloads, windows.KF_FLAG_DONT_VERIFY)
	if err != nil || !filepath.IsAbs(dir) || !localVolume(dir) {
		return ""
	}
	return filepath.Join(dir, "TailPool")
}
