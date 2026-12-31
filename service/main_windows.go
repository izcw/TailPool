package main

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The control page is local to the current Windows desktop. A login launch
// starts in the tray, with the same saved settings as an interactive launch.
func main() {
	runtime.LockOSThread()
	if _, err := fs.Stat(assets, "index.html"); err != nil {
		alert("此程序缺少网页资源，请使用完整的发布版本。")
		return
	}
	atLogin := len(os.Args) == 2 && os.Args[1] == loginFlag
	class := u16("PrivateFiles.Windows.Controller.1")
	if wnd, _, _ := findWindow.Call(uintptr(unsafe.Pointer(class)), 0); wnd != 0 {
		if !atLogin {
			postMessage.Call(wnd, msgReopen, 0, 0)
		}
		return
	}
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); err == nil {
		defer windows.CoUninitialize()
	}
	ln, err := exactListener("127.0.0.1", 0)
	if err != nil {
		alert("无法打开本机管理页，请检查本机网络设置。")
		return
	}
	defer ln.Close()
	data, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, 0)
	if err != nil || data == "" {
		alert("无法找到当前 Windows 用户的本地设置目录，未启动共享。")
		return
	}
	file := filepath.Join(data, "PrivateFiles", "settings.json")
	cfg, err := readSettings(file)
	if err != nil {
		alert("无法读取共享设置，已阻止自动共享。请检查权限或在退出程序后将此文件改名并重新设置。\r\n\r\n" + file)
		return
	}
	m := &manager{defaultDownloads: defaultDownloadPath(), control: randomToken(32), run: tailscaleCLI, browse: chooseDirectory, listen: exactListener, file: file, cfg: cfg, login: loginSetting}
	defer m.shutdown()
	lifetime, done := context.WithCancel(context.Background())
	defer done()
	url := "http://" + ln.Addr().String() + "/manage#control=" + m.control
	open := func() {
		if err := windows.ShellExecute(0, u16("open"), u16(url), nil, nil, windows.SW_SHOWNORMAL); err != nil {
			alert("无法启动默认浏览器。请按 Ctrl+C 复制此对话框，再将下列本机地址粘贴到浏览器。请勿转发管理地址。\r\n\r\n" + url)
		}
	}
	window := newTray(class, open, m)
	if window == 0 {
		alert("无法创建 Windows 托盘图标，请在桌面会话中重新运行。")
		return
	}
	m.exit = func() { postMessage.Call(window, wmClose, 0, 0) }
	admin := server(guard(ln.Addr().String(), true, m))
	go func() {
		if err := admin.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			m.exit()
		}
	}()
	go m.maintain(lifetime)
	if !atLogin {
		open()
	}
	var msg message
	for {
		ret, _, _ := getMessage.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
		translateMessage.Call(uintptr(unsafe.Pointer(&msg)))
		dispatchMessage.Call(uintptr(unsafe.Pointer(&msg)))
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = admin.Shutdown(ctx)
}
func alert(msg string) {
	_, _ = windows.MessageBox(0, u16(msg), u16("TailPool"), windows.MB_OK|windows.MB_ICONERROR)
}

var (
	user32           = windows.NewLazySystemDLL("user32.dll")
	shell32          = windows.NewLazySystemDLL("shell32.dll")
	findWindow       = user32.NewProc("FindWindowW")
	createWindow     = user32.NewProc("CreateWindowExW")
	destroyWindow    = user32.NewProc("DestroyWindow")
	postMessage      = user32.NewProc("PostMessageW")
	getMessage       = user32.NewProc("GetMessageW")
	translateMessage = user32.NewProc("TranslateMessage")
	dispatchMessage  = user32.NewProc("DispatchMessageW")
	defWindowProc    = user32.NewProc("DefWindowProcW")
	postQuitMessage  = user32.NewProc("PostQuitMessage")
	registerClass    = user32.NewProc("RegisterClassExW")
	registerMessage  = user32.NewProc("RegisterWindowMessageW")
	notifyIcon       = shell32.NewProc("Shell_NotifyIconW")
	extractIcon      = shell32.NewProc("ExtractIconExW")
)

const (
	wmClose   = 0x10
	wmDestroy = 2
	msgTray   = 0x8001
	msgReopen = 0x8002
)

type point struct{ X, Y int32 }
type message struct {
	Window         uintptr
	Msg            uint32
	WParam, LParam uintptr
	Time           uint32
	Point          point
	Private        uint32
}
type windowClass struct {
	Size, Style                        uint32
	Proc                               uintptr
	ClsExtra, WinExtra                 int32
	Instance, Icon, Cursor, Background uintptr
	MenuName, ClassName                *uint16
	IconSmall                          uintptr
}
type notifyData struct {
	Size                uint32
	Window              uintptr
	ID, Flags, Callback uint32
	Icon                uintptr
	Tip                 [128]uint16
	State, Mask         uint32
	Info                [256]uint16
	Version             uint32
	Title               [64]uint16
	InfoFlags           uint32
	Guid                windows.GUID
	Balloon             uintptr
}

func newTray(class *uint16, open func(), m *manager) uintptr {
	var instance windows.Handle
	if err := windows.GetModuleHandleEx(windows.GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, nil, &instance); err != nil {
		return 0
	}
	restart, _, _ := registerMessage.Call(uintptr(unsafe.Pointer(u16("TaskbarCreated"))))
	var n notifyData
	shell := func(action uintptr) bool {
		ok, _, _ := notifyIcon.Call(action, uintptr(unsafe.Pointer(&n)))
		return ok != 0
	}
	proc := windows.NewCallback(func(hwnd uintptr, msg uint32, w, l uintptr) uintptr {
		switch msg {
		case msgReopen:
			open()
		case msgTray:
			switch l {
			case 0x0202:
				open()
			case 0x0205:
				switch trayCommand(hwnd) {
				case 1:
					open()
				case 2:
					if err := m.stop(); err != nil {
						alert(err.Error())
					}
				case 3:
					postMessage.Call(hwnd, wmClose, 0, 0)
				}
			}
		case wmClose:
			destroyWindow.Call(hwnd)
		case wmDestroy:
			shell(2)
			postQuitMessage.Call(0)
		default:
			if restart != 0 && msg == uint32(restart) {
				shell(0)
				return 0
			}
			result, _, _ := defWindowProc.Call(hwnd, uintptr(msg), w, l)
			return result
		}
		return 0
	})
	wc := windowClass{Proc: proc, ClassName: class, Instance: uintptr(instance)}
	wc.Size = uint32(unsafe.Sizeof(wc))
	if ok, _, _ := registerClass.Call(uintptr(unsafe.Pointer(&wc))); ok == 0 {
		return 0
	}
	hwnd, _, _ := createWindow.Call(0, uintptr(unsafe.Pointer(class)), uintptr(unsafe.Pointer(u16("TailPool"))), 0, 0, 0, 0, 0, 0, 0, uintptr(instance), 0)
	if hwnd == 0 {
		return 0
	}
	n.Window = hwnd
	n.Flags = 1 | 2 | 4
	n.Size = uint32(unsafe.Sizeof(n))
	n.Callback = msgTray
	n.ID = 1
	exe, _ := os.Executable()
	extractIcon.Call(uintptr(unsafe.Pointer(u16(exe))), 0, 0, uintptr(unsafe.Pointer(&n.Icon)), 1)
	if n.Icon == 0 {
		n.Icon, _, _ = user32.NewProc("LoadIconW").Call(0, 32512)
	}
	tip, _ := windows.UTF16FromString("TailPool · 打开管理页")
	copy(n.Tip[:], tip)
	if !shell(0) {
		destroyWindow.Call(hwnd)
		return 0
	}
	return hwnd
}
func trayCommand(hwnd uintptr) uintptr {
	menu, _, _ := user32.NewProc("CreatePopupMenu").Call()
	if menu == 0 {
		return 0
	}
	defer user32.NewProc("DestroyMenu").Call(menu)
	add := user32.NewProc("AppendMenuW")
	for idx, label := range []string{"打开管理页", "停止共享", "退出 TailPool"} {
		if idx == 2 {
			add.Call(menu, 0x800, 0, 0)
		}
		add.Call(menu, 0, uintptr(idx+1), uintptr(unsafe.Pointer(u16(label))))
	}
	var p point
	user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&p)))
	user32.NewProc("SetForegroundWindow").Call(hwnd)
	cmd, _, _ := user32.NewProc("TrackPopupMenu").Call(menu, 0x100|0x2, uintptr(p.X), uintptr(p.Y), 0, hwnd, 0)
	postMessage.Call(hwnd, 0, 0, 0)
	return cmd
}
