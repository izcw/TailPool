package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

type partReply struct {
	receipt
	Offset int64    `json:"offset"`
	Hashes []string `json:"hashes"`
	Digest string   `json:"digest"`
	Code   string   `json:"code"`
}

func (d receiver) partRequest(ctx context.Context, query string, f *os.File, off, n int64) (partReply, int) {
	origin := peerOrigin(d.peer)
	var reply partReply
	var body io.Reader
	if n > 0 {
		body = io.NewSectionReader(f, off, n)
	}
	req, err := http.NewRequestWithContext(ctx, "POST", origin+"/api/upload-part?"+query, body)
	if err != nil {
		return reply, 400
	}
	req.ContentLength = n
	req.Header.Set("Origin", origin)
	req.Header.Set("X-PrivateFiles", "1")
	req.Header.Set("Content-Type", "application/octet-stream")
	resp, err := d.client.Do(req)
	if err != nil {
		return reply, 503
	}
	defer resp.Body.Close()
	// At most 2048 SHA-256 strings for the 16 GiB limit.
	const limit = 192 << 10
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) > limit || json.Unmarshal(data, &reply) != nil {
		return partReply{}, 502
	}
	return reply, resp.StatusCode
}

// Retry the same offset, including when the response was lost after the
// receiver accepted it. A complete response is required even for commit.
func (d receiver) partRetry(ctx context.Context, q url.Values, f *os.File, off, n int64) (partReply, int) {
	query := q.Encode()
	for attempt := 0; ; attempt++ {
		try, stop := context.WithTimeout(ctx, 3*time.Minute)
		reply, status := d.partRequest(try, query, f, off, n)
		stop()
		if attempt >= 5 || !(status == 408 || status == 429 || status == 502 || status == 503 || status == 504 || status == 409 && reply.Code == "busy") {
			return reply, status
		}
		select {
		case <-ctx.Done():
			return partReply{}, 503
		case <-time.After((500 * time.Millisecond) << attempt):
		}
	}
}

func failedPart(status int, code string) sendResult {
	switch {
	case status == http.StatusInsufficientStorage:
		return receiverFull()
	case status == 403 || status == 404:
		return sendResult{status: 403, message: "接收目录不可用或已取消写入权限。"}
	case status == 409 && code == "exists":
		return sendResult{status: 409, message: "目标位置已有同名文件，已跳过。"}
	case status == 409:
		return sendResult{status: 409, message: "文件或续传进度有变化，已停止传输。"}
	case status == 503 || status == 408 || status == 504:
		return sendResult{status: 503, message: "传输中断，请检查接收目录。24 小时内重试可从已校验位置继续。"}
	}
	return sendResult{status: 502, message: "未收到正确的分段确认，请检查接收目录。"}
}

func (d receiver) sendParts(ctx context.Context, in sendRequest, source string, f *os.File, st os.FileInfo, progress *progressReader) sendResult {
	rev := itemRevision(st)
	// Bind a resumed transfer to this source, version and destination. Re-read
	// each skipped piece locally so matching timestamps alone are never trusted.
	key, _ := json.Marshal([]any{source, rev, in})
	sum := sha256.Sum256(key)
	name := filepath.Base(in.Path)
	q := url.Values{"share": {in.DestShare}, "path": {in.DestPath}, "name": {name}, "total": {strconv.FormatInt(in.Size, 10)}, "id": {hex.EncodeToString(sum[:16])}, "step": {"check"}}
	reply, status := d.partRetry(ctx, q, nil, 0, 0)
	if status != 200 {
		return failedPart(status, reply.Code)
	}
	old := reply.Hashes
	if len(old) > int((in.Size+partBytes-1)/partBytes) || reply.Offset != min(int64(len(old))*partBytes, in.Size) {
		return failedPart(502, "")
	}
	abort := func() {
		c, stop := context.WithTimeout(context.Background(), 3*time.Second)
		defer stop()
		q.Set("step", "abort")
		d.partRequest(c, q.Encode(), nil, 0, 0)
	}
	changed := func() sendResult {
		abort()
		return sendResult{status: 409, message: "源文件已更改，请刷新后重试。"}
	}
	manifest := sha256.New()
	for off := int64(0); off < in.Size; off += partBytes {
		if ctx.Err() != nil {
			abort()
			return failedPart(503, "")
		}
		n := min(partBytes, in.Size-off)
		h := sha256.New()
		if size, err := io.Copy(h, io.NewSectionReader(f, off, n)); err != nil || size != n {
			return changed()
		}
		hash := hex.EncodeToString(h.Sum(nil))
		io.WriteString(manifest, hash)
		if off < reply.Offset {
			if old[off/partBytes] != hash {
				return changed()
			}
		} else {
			q.Set("step", "part")
			q.Set("offset", strconv.FormatInt(off, 10))
			q.Set("digest", hash)
			result, code := d.partRetry(ctx, q, f, off, n)
			if code != 200 || result.Offset != off+n || result.Digest != hash {
				if ctx.Err() != nil {
					abort()
				}
				return failedPart(code, result.Code)
			}
		}
		progress.sent.Store(off + n)
	}
	now, err := f.Stat()
	if err != nil || itemRevision(now) != rev {
		return changed()
	}
	if ctx.Err() != nil {
		abort()
		return failedPart(503, "")
	}
	q.Set("step", "commit")
	q.Del("offset")
	q.Set("digest", hex.EncodeToString(manifest.Sum(nil)))
	result, status := d.partRetry(ctx, q, nil, 0, 0)
	if status != 201 || !result.OK || result.Name != name || result.Size == nil || *result.Size != in.Size {
		return failedPart(status, result.Code)
	}
	return sendResult{receipt: result.receipt, status: 201}
}
