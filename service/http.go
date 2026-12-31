package main

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed all:ui
var embedded embed.FS
var assets, _ = fs.Sub(embedded, "ui")

func randomToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}
func equals(a, b string) bool {
	return a != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
func problem(w http.ResponseWriter, status int, msg string) {
	respond(w, status, map[string]string{"error": msg})
}
func bodyJSON(w http.ResponseWriter, r *http.Request, obj any) bool {
	ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if ct != "application/json" {
		problem(w, 415, "请求类型有误")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10))
	dec.DisallowUnknownFields()
	if dec.Decode(obj) != nil || dec.Decode(new(any)) != io.EOF {
		problem(w, 400, "请求格式有误")
		return false
	}
	return true
}
func peerIP(r *http.Request) string {
	a, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return ""
	}
	return a.Addr().Unmap().String()
}

// Separate listeners, Host checks and an exact Origin prevent a third-party
// site from directing its browser at either the file or the control API.
func guard(addr string, local bool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "private, no-store")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; font-src 'self' data: blob:; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:")
		ip, err := netip.ParseAddr(peerIP(r))
		if err != nil || (local && !ip.IsLoopback()) || (!local && !tail4.Contains(ip)) || r.Host != addr {
			problem(w, 403, "访问地址无效")
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" && r.Method != "POST" {
			problem(w, 405, "请求方式不支持")
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+addr {
				problem(w, 403, "来源无效")
				return
			}
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
				problem(w, 403, "请在 TailPool 中打开")
				return
			}
			if r.Method == "POST" && r.Header.Get("X-PrivateFiles") != "1" {
				problem(w, 403, "请求校验失败")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// Only embedded, content-hashed assets enter this cache. Never cache API
// responses or files from a share. A new executable gets its own cache.
var compressedAssets sync.Map // asset name -> func() []byte

func acceptsGzip(header http.Header) bool {
	for _, line := range header.Values("Accept-Encoding") {
		for coding := range strings.SplitSeq(line, ",") {
			name, params, err := mime.ParseMediaType(coding)
			if err != nil {
				continue
			}
			if !strings.EqualFold(name, "gzip") {
				continue
			}
			if quality, ok := params["q"]; ok {
				q, err := strconv.ParseFloat(quality, 64)
				return err == nil && q > 0 && q <= 1
			}
			return true
		}
	}
	return false
}

func gzipAsset(name string) []byte {
	if cached, ok := compressedAssets.Load(name); ok {
		return cached.(func() []byte)()
	}
	// The first concurrent requests share one compression pass. Open our
	// own reader so that its lifetime is independent of the request.
	encode := sync.OnceValue(func() []byte {
		// Service builds already contain the compressed entry script and stylesheet.
		if packed, err := fs.ReadFile(assets, ".gzip/"+name); err == nil {
			return packed
		}
		file, err := assets.Open(name)
		if err != nil {
			return nil
		}
		defer file.Close()
		var buf bytes.Buffer
		writer, _ := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
		_, err = io.Copy(writer, file)
		if writer.Close() != nil || err != nil {
			return nil
		}
		return buf.Bytes()
	})
	cached, _ := compressedAssets.LoadOrStore(name, encode)
	return cached.(func() []byte)()
}

func web(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		http.NotFound(w, r)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" || name == "manage" {
		name = "index.html"
	}
	if !fs.ValidPath(name) || strings.HasPrefix(name, ".") {
		http.NotFound(w, r)
		return
	}
	// Serve only files embedded at compile time, never a directory listing.
	file, err := assets.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	typ := map[string]string{
		".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
		".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8",
		".wasm": "application/wasm", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json",
	}[path.Ext(name)]
	if typ != "" {
		w.Header().Set("Content-Type", typ)
	}
	if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "private, max-age=86400, immutable")
		switch path.Ext(name) {
		case ".js", ".mjs", ".css", ".svg", ".wasm":
			w.Header().Add("Vary", "Accept-Encoding")
			// Byte ranges still address the original file.
			if info.Size() >= 4096 && r.Header.Get("Range") == "" && acceptsGzip(r.Header) {
				if packed := gzipAsset(name); len(packed) > 0 && int64(len(packed)) < info.Size() {
					w.Header().Set("Content-Encoding", "gzip")
					w.Header().Set("Content-Length", strconv.Itoa(len(packed)))
					http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(packed))
					return
				}
			}
		}
	}
	if seeker, ok := file.(io.ReadSeeker); ok {
		http.ServeContent(w, r, name, time.Time{}, seeker)
		return
	}
	data, err := io.ReadAll(file)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
}
func server(handler http.Handler) *http.Server {
	return &http.Server{ConnContext: requestSocket, Handler: handler, ReadHeaderTimeout: 6 * time.Second, IdleTimeout: 65 * time.Second, MaxHeaderBytes: 24 << 10}
}
func exactListener(ip string, port int) (net.Listener, error) {
	return net.Listen("tcp4", net.JoinHostPort(ip, fmt.Sprint(port)))
}
