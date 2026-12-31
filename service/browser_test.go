package main

import (
	"context"
	"encoding/binary"
	"fmt"
	"image"
	"image/jpeg"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// This local-only test listener provides a synthetic peer address to the
// production handler. It is compiled into go test, never TailPool.exe.
type testListener struct{ net.Listener }
type testPeer struct{ net.Conn }

func (t testPeer) RemoteAddr() net.Addr { a, _ := net.ResolveTCPAddr("tcp4", phone); return a }
func (t testListener) Accept() (net.Conn, error) {
	c, err := t.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return testPeer{c}, nil
}
func TestBrowserFixture(t *testing.T) {
	if os.Getenv("PF_BROWSER_TEST") != "1" {
		t.Skip("Run explicitly for Playwright")
	}
	root := t.TempDir()
	share := filepath.Join(root, "共享资料")
	office := filepath.Join(share, "工作文档")
	if err := os.MkdirAll(office, 0700); err != nil {
		t.Fatal(err)
	}
	for _, sub := range []string{"照片", "视频", "下载"} {
		if err := os.Mkdir(filepath.Join(share, sub), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for src, dest := range map[string]string{"lake.jpg": "照片/湖畔.jpg", "report.pdf": "工作文档/报告.pdf", "waves.mp4": "视频/短片.mp4", "budget.xlsx": "工作文档/预算.xlsx"} {
		b, err := os.ReadFile(filepath.Join("..", "web", "public", "samples", src))
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(share, dest), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(office, "项目说明.txt"), []byte("Windows 文件夹测试 · TailPool"), 0600); err != nil {
		t.Fatal(err)
	}
	many := filepath.Join(share, "归档")
	must(t, os.Mkdir(many, 0700))
	for i := 0; i < 208; i++ {
		file := filepath.Join(many, fmt.Sprintf("R%03d.txt", i))
		must(t, os.WriteFile(file, []byte("entry"), 0600))
		stamp := time.Unix(1700000000, 0)
		must(t, os.Chtimes(file, stamp, stamp))
	}
	nextDir := filepath.Join(root, "手机收件箱")
	must(t, os.Mkdir(nextDir, 0700))
	downloadDir := filepath.Join(root, "保存到本机")
	must(t, os.Mkdir(downloadDir, 0700))
	pick := share
	system := filepath.Join(root, "本地磁盘")
	must(t, os.MkdirAll(filepath.Join(system, "Users", "Studio", "Documents"), 0700))
	if os.Getenv("PF_GALLERY") == "1" {
		pick = nextDir
	}

	var boundPort int
	done := make(chan struct{}, 1)
	login := false
	m := &manager{cfg: defaults(), file: filepath.Join(root, ".privatefiles", "settings.json"),
		diskRoots: func() []diskRoot { return []diskRoot{{Name: "C:", path: system}, {Name: "D:", path: share}} },
		login: func(set *bool) (bool, error) {
			if set != nil {
				login = *set
			}
			return login, nil
		},
		run: previewCLI, control: randomToken(32), exit: func() {
			select {
			case done <- struct{}{}:
			default:
			}
		},
		browse: func() (string, error) {
			current := pick
			if pick == share {
				pick = nextDir
			} else {
				pick = downloadDir
			}
			return current, nil
		},
		reveal: func(path string) error {
			if path != filepath.Join(downloadDir, "Windows-PC", "项目说明.txt") {
				return fmt.Errorf("test fixture received unexpected reveal path")
			}
			_, err := os.Stat(path)
			return err
		},
		listen: func(ip string, port int) (net.Listener, error) {
			ln, err := exactListener("127.0.0.1", boundPort)
			if err != nil {
				return nil, err
			}
			boundPort = ln.Addr().(*net.TCPAddr).Port
			return testListener{ln}, nil
		},
	}
	defer m.shutdown()
	fixtureWallpapers(t, m, root)
	if os.Getenv("PF_GALLERY") == "1" {
		gallery(t, m, root)
		fmt.Println("PF_PHONE=" + m.sharing.url())
	}
	ln, err := exactListener("127.0.0.1", 0)
	if err != nil {
		t.Fatal(err)
	}
	host := ln.Addr().String()
	server := server(guard(host, true, m))
	defer server.Shutdown(context.Background())
	go server.Serve(ln)
	fmt.Printf("PF_CONTROL=http://%s/manage#control=%s\n", host, m.control)
	select {
	case <-done:
	case <-time.After(20 * time.Minute):
		t.Fatal("fixture timed out")
	}
}

// No browser test reads the interactive user's actual wallpaper or tries to
// contact the synthetic peers. Changing this test-only file drives the same
// cache, HTTP handlers and polling as the real desktop setting.
func fixtureWallpapers(t *testing.T, m *manager, root string) {
	t.Helper()
	path := filepath.Join(root, "TranscodedWallpaper")
	must(t, os.WriteFile(path, wallpaperSample(t, "lake"), 0600))
	m.wallpaper.source = func(context.Context) string { return path }
	fmt.Println("PF_WALLPAPER=" + path)
	mac := filepath.Join(root, "Mac.jpg")
	must(t, os.WriteFile(mac, wallpaperSample(t, "forest"), 0600))
	_, nodes, err := m.roster(t.Context(), true)
	must(t, err)
	m.devices.clients = map[string]*http.Client{}
	var recipient http.RoundTripper
	if os.Getenv("PF_GALLERY") == "1" {
		_, _, recipient = demoReceiver(t)
	}
	for _, node := range nodes {
		mock := &manager{}
		mock.wallpaper.source = func(context.Context) string {
			if node.Machine == "mac" {
				return mac
			}
			return ""
		}
		key := fmt.Sprintf("%s@%s:%d", node.ID, node.Address, node.Port)
		m.devices.clients[key] = &http.Client{Transport: testTransport(func(req *http.Request) (*http.Response, error) {
			w := httptest.NewRecorder()
			if recipient != nil && node.ID == "nMac" && req.URL.Path != "/api/wallpaper" {
				return recipient.RoundTrip(req)
			}
			if req.URL.RequestURI() != "/api/wallpaper" || req.Method != "GET" {
				problem(w, 503, "No external connections in test fixture.")
			} else {
				mock.serveWallpaper(w, req, nil)
			}
			return w.Result(), nil
		})}
	}
}

func previewCLI(ctx context.Context, args ...string) ([]byte, error) {
	if args[0] != "status" {
		return fixtureCLI(ctx, args...)
	}
	b := strings.ReplaceAll(sampleStatus, testIP, "100.86.12.15")
	b = strings.Replace(b, `"HostName":"Studio"`, `"HostName":"Windows-PC","OS":"windows"`, 1)
	if len(args) == 2 {
		b = strings.TrimSuffix(b, "}") + `,"Peer":{
         "mac":{"ID":"nMac","OS":"macOS","HostName":"MacBook Pro","UserID":123456789000001,"TailscaleIPs":["100.92.16.20"],"Online":true},
         "linux":{"ID":"nLinux","OS":"linux","HostName":"Linux Server","UserID":123456789000001,"TailscaleIPs":["100.68.24.32"],"Online":true},
         "nas":{"ID":"nNas","OS":"linux","HostName":"Home NAS","UserID":123456789000001,"TailscaleIPs":["100.78.22.16"],"Online":false},
         "studio":{"ID":"nStudio","OS":"macOS","HostName":"Mac Studio","UserID":123456789000001,"TailscaleIPs":["100.95.18.43"],"Online":true},
         "desk":{"ID":"nDesk","OS":"windows","HostName":"Office-PC","UserID":123456789000001,"TailscaleIPs":["100.89.32.10"],"Online":false},
         "phone":{"ID":"nPhone","OS":"iOS","HostName":"iPhone","UserID":123456789000001,"TailscaleIPs":["100.80.11.22"],"Online":true}
      }}`
	}
	return []byte(b), nil
}
func gallery(t *testing.T, m *manager, dir string) {
	t.Helper()
	stamp := func(path, day string) {
		value, err := time.Parse("2006-01-02 15:04 -0700", "2026-12-"+day+" +0800")
		must(t, err)
		must(t, os.Chtimes(path, value, value))
	}
	for index, item := range []struct {
		name, date string
		write      bool
	}{
		{"工作资料", "28 15:30", true}, {"照片", "28 12:08", true}, {"电影", "26 19:42", false}, {"软件", "25 09:16", false}, {"下载", "28 10:24", true},
	} {
		folder := filepath.Join(dir, item.name)
		must(t, os.Mkdir(folder, 0700))
		if index == 1 && os.Getenv("PF_MEDIA_BENCH") == "1" {
			stressPhotos(t, folder)
		}
		if index == 0 {
			must(t, os.Mkdir(filepath.Join(folder, "项目"), 0700))
			stamp(filepath.Join(folder, "项目"), "22 18:35")
		}
		for _, f := range []struct {
			folder           int
			file, name, date string
		}{
			{0, "report.pdf", "项目报告.pdf", "28 15:30"},
			{0, "", "会议纪要.txt", "27 14:20"},
			{0, "budget.xlsx", "项目预算.xlsx", "26 16:40"},
			{1, "lake.jpg", "湖畔清晨.jpg", "28 12:08"},
			{1, "sunset.jpg", "海边日落.jpg", "26 18:25"},
			{1, "alpine.jpg", "远山.jpg", "22 11:06"},
			{1, "forest.jpg", "清晨森林.jpg", "20 07:11"},
			{1, "waves.mp4", "海浪.mp4", "19 12:05"},
			{2, "waves.mp4", "海岸短片.mp4", "19 19:42"},
			{4, "sailboat.glb", "模型.glb", "27 16:04"},
			{4, "archive.zip", "设计素材.zip", "28 10:24"},
		} {
			if f.folder != index {
				continue
			}
			data := []byte("会议纪要\n\n周三上午 10:00\n\n本周重点\n• 整理项目资料和归档文件\n• 核对各设备的共享权限\n• 验证大尺寸照片、视频的预览效果\n")
			if f.file != "" {
				var err error
				data, err = os.ReadFile(filepath.Join("..", "web", "public", "samples", f.file))
				must(t, err)
			}
			if f.file == "lake.jpg" {
				data = photoWithTags(data, binary.LittleEndian)
			}
			path := filepath.Join(folder, f.name)
			must(t, os.WriteFile(path, data, 0600))
			stamp(path, f.date)
		}
		if index == 4 {
			motionFixture(t, folder)
			must(t, os.Mkdir(filepath.Join(folder, "归档"), 0700))
			for _, name := range []string{"清单.txt", "计划.txt", "预算.txt", "README.md", "预览.html", "表格.xlsx", "文档.pdf", "福船.blend", "色板.psd", "配乐.flac", "参数.json"} {
				must(t, os.WriteFile(filepath.Join(folder, name), []byte("TailPool "+name), 0600))
			}
		}
		stamp(folder, item.date)
		must(t, m.addFolder(folder, false))
		if item.write {
			must(t, m.permission(m.cfg.Folders[index].ID, true, true))
		}
	}
	for _, id := range []string{"nMac", "nLinux", "nNas"} {
		must(t, m.changeLink(t.Context(), linkRequest{ID: id, Port: defaultPort}, false))
	}
	must(t, m.start(t.Context(), defaultPort, false))
}

// Deterministic camera-size JPEGs without embedded thumbnails. Only used
// by the optional browser timing test on the local test listener.
func stressPhotos(t *testing.T, folder string) {
	t.Helper()
	for _, spec := range []struct {
		w, h  int
		name  string
		count int
	}{
		{3000, 2000, "Photo", 12}, {8064, 6048, "Large", 2},
	} {
		pic := image.NewGray(image.Rect(0, 0, spec.w, spec.h))
		seed := uint32(9001)
		for i := range pic.Pix {
			seed = 1664525*seed + 1013904223
			pic.Pix[i] = byte(seed >> 24)
		}
		a := filepath.Join(folder, spec.name+"-01.jpg")
		f, err := os.Create(a)
		must(t, err)
		must(t, jpeg.Encode(f, pic, &jpeg.Options{Quality: 92}))
		must(t, f.Close())
		for j := 2; j <= spec.count; j++ {
			must(t, os.Link(a, filepath.Join(folder, fmt.Sprintf("%s-%02d.jpg", spec.name, j))))
		}
	}
}
