package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

const transferStream = "application/x-ndjson"

type flushWriter struct{ w http.ResponseWriter }

func (f flushWriter) Write(b []byte) (int, error) {
	n, err := f.w.Write(b)
	if err == nil {
		err = http.NewResponseController(f.w).Flush()
	}
	return n, err
}

// Destinations are resolved on the sending machine. The browser never
// supplies a URL, HTTP headers, port, or absolute path for a transfer.
type receiver struct {
	peer   linkedDevice
	client *http.Client
}

func (m *manager) receiver(ctx context.Context, id string, remote *sharedServer) (receiver, error) {
	if !validNode(id) {
		return receiver{}, fs.ErrInvalid
	}
	peer, client, err := m.resolveTarget(ctx, id, remote, true)
	return receiver{peer, client}, err
}

var errConnect = errors.New("无法连接接收设备，请检查对方是否开启共享。")

func (d receiver) query(ctx context.Context, op string, q url.Values, body any, result any) error {
	var payload io.Reader
	method := "GET"
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return err
		}
		method, payload = "POST", bytes.NewReader(data)
	}
	origin := peerOrigin(d.peer)
	req, err := http.NewRequestWithContext(ctx, method, origin+"/api/"+op, payload)
	if err != nil {
		return err
	}
	req.URL.RawQuery = q.Encode()
	req.Header.Set("X-PrivateFiles", "1")
	if payload != nil {
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return errConnect
	}
	defer resp.Body.Close()
	if (resp.StatusCode != 200 && !(op == "folder" && resp.StatusCode == 201)) || json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(result) != nil {
		return errConnect
	}
	return nil
}

type writableRoot struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func (d receiver) roots(ctx context.Context) ([]writableRoot, bool, error) {
	var info struct {
		Device     device      `json:"device"`
		Shares     []shareInfo `json:"shares"`
		PartUpload bool        `json:"partUpload"`
	}
	if err := d.query(ctx, "device", nil, nil, &info); err != nil || info.Device.IP != d.peer.Address {
		return nil, false, errConnect
	}
	out := []writableRoot{}
	for _, s := range info.Shares {
		if s.Upload && s.ID != "" && len(s.ID) <= 128 && s.Name != "" {
			out = append(out, writableRoot{s.ID, s.Name})
		}
	}
	return out, info.PartUpload, nil
}
func canReceive(shares []writableRoot, id string) bool {
	for _, s := range shares {
		if id == s.ID {
			return true
		}
	}
	return false
}
func validDestination(folder string) bool {
	if folder == "" {
		return true
	}
	if len(folder) > 16384 || !fs.ValidPath(folder) {
		return false
	}
	for part := range strings.SplitSeq(folder, "/") {
		if !component(part) {
			return false
		}
	}
	return true
}

// Only return the folders needed by the picker. Never proxy the peer's
// arbitrary response or expose its administrative endpoint.
func (m *manager) destination(w http.ResponseWriter, r *http.Request, remote *sharedServer, op string) {
	if (op == "destination" && r.Method != "GET" && r.Method != "POST") || (op == "sent-states" && r.Method != "POST") {
		problem(w, 405, "请求方式无效。")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 18*time.Second)
	defer cancel()
	q := r.URL.Query()
	d, err := m.receiver(ctx, q.Get("target"), remote)
	if err != nil {
		problem(w, 503, "接收设备已离线或不属于当前账号。")
		return
	}
	if op == "sent-states" {
		var in struct {
			Items []transferQuery `json:"items"`
		}
		if !bodyJSON(w, r, &in) {
			return
		}
		if len(in.Items) > 100 {
			fileProblem(w, fs.ErrInvalid)
			return
		}
		for _, item := range in.Items {
			if item.Token != "" || item.Share == "" || !validDestination(item.Path) {
				fileProblem(w, fs.ErrInvalid)
				return
			}
		}
		var states []string
		if err := d.query(ctx, "transfer-states", nil, in, &states); err != nil || len(states) != len(in.Items) {
			problem(w, 503, errConnect.Error())
			return
		}
		respond(w, 200, states)
		return
	}
	shares, _, err := d.roots(ctx)
	if err != nil {
		problem(w, 503, err.Error())
		return
	}
	id := q.Get("share")
	if id == "" && r.Method == "POST" {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	if id == "" {
		respond(w, 200, map[string]any{"shares": shares})
		return
	}
	if !canReceive(shares, id) {
		problem(w, 403, "目标文件夹已移除或为只读。")
		return
	}
	path := q.Get("path")
	offset, _ := strconv.Atoi(q.Get("offset"))
	if !validDestination(path) || offset < 0 || offset > 100000 {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	if r.Method == "POST" {
		var in struct {
			Name string `json:"name"`
		}
		if !bodyJSON(w, r, &in) {
			return
		}
		if !component(in.Name) {
			fileProblem(w, fs.ErrInvalid)
			return
		}
		var result receipt
		args := url.Values{"share": {id}, "path": {path}, "name": {in.Name}}
		if e := d.query(ctx, "folder", args, struct{}{}, &result); e != nil || !result.OK || result.Name != in.Name {
			problem(w, 409, "无法新建接收目录，请检查同名项目、连接和写入权限。")
			return
		}
		respond(w, 201, map[string]bool{"ok": true})
		return
	}
	var page struct {
		Items  []row `json:"items"`
		Total  int   `json:"total"`
		Offset int   `json:"offset"`
	}
	args := url.Values{"share": {id}, "path": {path}, "sort": {"name"}, "offset": {strconv.Itoa(offset)}}
	if err := d.query(ctx, "list", args, nil, &page); err != nil {
		problem(w, 409, "无法打开目标目录，请检查共享后重试。")
		return
	}
	folders := []string{}
	for _, entry := range page.Items {
		if entry.Folder && component(entry.Name) {
			folders = append(folders, entry.Name)
		}
	}
	var next int
	// /list always sorts directories before regular files.
	if len(folders) == len(page.Items) && page.Offset > offset && page.Offset < page.Total {
		next = page.Offset
	}
	respond(w, 200, map[string]any{"folders": folders, "next": next})
}

type sendRequest struct {
	Path      string `json:"path"`
	Changed   int64  `json:"changed"`
	Size      int64  `json:"size"`
	Target    string `json:"target"`
	DestShare string `json:"destShare"`
	DestPath  string `json:"destPath"`
}
type receipt struct {
	Size     *int64 `json:"size,omitempty"`
	OK       bool   `json:"ok"`
	Name     string `json:"name"`
	Changed  int64  `json:"changed"`
	Identity string `json:"identity,omitempty"`
}
type sendResult struct {
	receipt
	status  int
	message string
}

func receiverFull() sendResult {
	return sendResult{status: http.StatusInsufficientStorage, message: "接收设备的目标磁盘空间不足，请释放空间后重试。"}
}

type progressReader struct {
	reader io.Reader
	sent   atomic.Int64
}

func (p *progressReader) Read(b []byte) (int, error) {
	n, err := p.reader.Read(b)
	p.sent.Add(int64(n))
	return n, err
}

func (d receiver) upload(ctx context.Context, in sendRequest, name string, reader *progressReader) sendResult {
	origin := peerOrigin(d.peer)
	req, err := http.NewRequestWithContext(ctx, "POST", origin+"/api/upload", reader)
	if err != nil {
		return sendResult{status: 400, message: "参数无效。"}
	}
	if in.Size == 0 {
		req.Body = http.NoBody
	}
	req.ContentLength = in.Size
	req.URL.RawQuery = url.Values{"share": {in.DestShare}, "path": {in.DestPath}, "name": {name}}.Encode()
	req.Header.Set("X-PrivateFiles", "1")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Origin", origin)
	req.Header.Set("Expect", "100-continue")
	resp, err := d.client.Do(req)
	if err != nil {
		return sendResult{status: 503, message: "传输中断，请检查两台设备的连接。"}
	}
	defer resp.Body.Close()
	var out receipt
	switch resp.StatusCode {
	case 201:
		// Require one complete receipt. A truncated HTTP response or trailing
		// data must not turn an uncertain delivery into a successful record.
		const maxReceipt = 16 << 10
		data, readErr := io.ReadAll(io.LimitReader(resp.Body, maxReceipt+1))
		if readErr == nil && len(data) <= maxReceipt && json.Unmarshal(data, &out) == nil &&
			out.OK && out.Name == name && (out.Size == nil || *out.Size == in.Size) && reader.sent.Load() == in.Size {
			return sendResult{receipt: out, status: 201}
		}
	case 409:
		var detail struct {
			Code string `json:"code"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 16384)).Decode(&detail)
		if detail.Code == "exists" {
			return sendResult{status: 409, message: "目标位置已有同名文件，已跳过。"}
		}
	case 403, 404:
		return sendResult{status: 403, message: "目标已关闭或没有写入权限。"}
	case http.StatusInsufficientStorage:
		return receiverFull()
	}
	return sendResult{status: 502, message: "接收设备未确认传输完成，请检查目标目录。"}
}

// Only byte counts and the receipt travel back to the controlling phone.
// The source streams directly to the receiving TailPool server, whose
// ordinary exclusive upload endpoint checks permissions and owns cleanup.
func (m *manager) sendToPeer(w http.ResponseWriter, r *http.Request, s share, remote *sharedServer) {
	var in sendRequest
	if !bodyJSON(w, r, &in) {
		return
	}
	if !validDestination(in.DestPath) || in.DestShare == "" || in.Size < 0 {
		fileProblem(w, fs.ErrInvalid)
		return
	}
	if in.Size > maxUpload {
		problem(w, 413, "单个文件不能超过 16 GiB。")
		return
	}
	src, err := s.resolve(in.Path, false)
	if err != nil {
		fileProblem(w, err)
		return
	}
	expected, err := s.dir.Lstat(src)
	if err != nil || !expected.Mode().IsRegular() || redirect(expected) {
		fileProblem(w, fs.ErrPermission)
		return
	}
	if expected.ModTime().UnixMilli() != in.Changed || expected.Size() != in.Size || staleRevision(r, s.dir, src, expected) {
		problem(w, 409, "源文件已变化，请刷新后重试。")
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	d, err := m.receiver(ctx, in.Target, remote)
	if err != nil {
		problem(w, 503, "接收设备已离线或不属于当前账号。")
		return
	}
	roots, parts, err := d.roots(ctx)
	if err != nil {
		problem(w, 503, err.Error())
		return
	}
	if !canReceive(roots, in.DestShare) {
		problem(w, 403, "目标文件夹已移除或为只读。")
		return
	}
	f, err := s.dir.Open(src)
	if err != nil {
		fileProblem(w, err)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !os.SameFile(st, expected) || st.Size() != in.Size || itemRevision(st) != itemRevision(expected) {
		problem(w, 409, "源文件已变化，请刷新后重试。")
		return
	}
	reader := &progressReader{reader: readSnapshot(f, st)}
	done := make(chan sendResult, 1)
	go func() {
		if parts && in.Size > partBytes {
			done <- d.sendParts(ctx, in, s.ID, f, st, reader)
			return
		}
		done <- d.upload(ctx, in, filepath.Base(src), reader)
	}()
	var events *json.Encoder
	var tick <-chan time.Time
	if r.Header.Get("Accept") == transferStream {
		w.Header().Set("Content-Type", transferStream)
		w.WriteHeader(200)
		events = json.NewEncoder(flushWriter{w})
		timer := time.NewTicker(350 * time.Millisecond)
		defer timer.Stop()
		tick = timer.C
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick:
			if events.Encode(map[string]int64{"sent": reader.sent.Load()}) != nil {
				return
			}
		case result := <-done:
			var body any = result.receipt
			if !result.OK {
				body = map[string]any{"status": result.status, "error": result.message}
			}
			if events != nil {
				_ = events.Encode(body)
			} else {
				respond(w, result.status, body)
			}
			return
		}
	}
}
