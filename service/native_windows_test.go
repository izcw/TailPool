package main

import (
	"os"
	"runtime"
	"testing"
	"time"
	"unsafe"
)

// Explicit, interactive Windows smoke test. Only close a picker owned by this
// test process, never another application's dialog.
func TestWindowsWidgets(t *testing.T) {
	if os.Getenv("PF_NATIVE_TEST") != "1" {
		t.Skip("requires a Windows desktop")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	var opened bool
	wnd := newTray(u16("PrivateFiles.Windows.Controller.Test"), func() { opened = true }, &manager{})
	if wnd == 0 {
		t.Fatal("tray was not created")
	}
	user32.NewProc("SendMessageW").Call(wnd, msgReopen, 0, 0)
	if !opened {
		t.Fatal("tray action did not fire")
	}
	destroyWindow.Call(wnd)
	t.Log("created, reopened and removed tray")
	result := make(chan bool, 1)
	go func() {
		proc := user32.NewProc("GetWindowThreadProcessId")
		timeout := time.Now().Add(14 * time.Second)
		for time.Now().Before(timeout) {
			time.Sleep(100 * time.Millisecond)
			hwnd, _, _ := findWindow.Call(0, uintptr(unsafe.Pointer(u16("选择本机文件夹"))))
			if hwnd == 0 {
				continue
			}
			var pid uint32
			proc.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
			if int(pid) != os.Getpid() {
				continue
			}
			postMessage.Call(hwnd, wmClose, 0, 0)
			result <- true
			return
		}
		result <- false
	}()
	outcome := make(chan error, 1)
	go func() { _, err := chooseDirectory(); outcome <- err }()
	select {
	case err := <-outcome:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("picker timeout")
	}
	if !<-result {
		t.Fatal("picker did not appear")
	}
	t.Log("opened and cancelled the native Windows folder picker")
}
