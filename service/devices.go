package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// The network roster is read from the signed-in client. No ports are
// scanned. Only the desktop user can select a node and its application port.
type linkedDevice struct {
	Route   string `json:"route,omitempty"`
	Alias   string `json:"alias,omitempty"`
	ID      string `json:"id"`
	Name    string `json:"name"`
	Address string `json:"address"`
	Machine string `json:"machine"`
	Port    int    `json:"port"`
	Online  bool   `json:"online"`
}
type serverLink struct {
	linkedDevice
	Owner uint64 `json:"owner"`
	Host  string `json:"host"`
}
type linkRequest struct {
	ID   string `json:"id"`
	Port int    `json:"port"`
}
type deviceBook struct {
	mu      sync.Mutex
	checked time.Time
	host    device
	nodes   []linkedDevice
	clients map[string]*http.Client
}

func validLinks(links []serverLink) bool {
	if len(links) > 64 {
		return false
	}
	ids := map[string]bool{}
	for _, item := range links {
		ip, err := netip.ParseAddr(item.Address)
		if !validAlias(item.Alias) || err != nil || !tail4.Contains(ip) || item.Owner == 0 || item.Host == "" || !validNode(item.ID) || item.Port < 1024 || item.Port > 65535 || ids[item.ID] {
			return false
		}
		ids[item.ID] = true
	}
	return true
}

// Presentation order is independent of connection targets and aliases.
// Newly linked devices without a position are appended by the client.
func validDeviceOrder(ids []string, links []serverLink) bool {
	if len(ids) > len(links)+1 || !slices.Contains(ids, "host") {
		return false
	}
	allowed := map[string]bool{"host": true}
	for _, link := range links {
		allowed[link.ID] = true
	}
	for _, id := range ids {
		if !allowed[id] {
			return false
		}
		delete(allowed, id)
	}
	return true
}

func (m *manager) orderDevices(ids []string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !validDeviceOrder(ids, m.cfg.Links) {
		return errors.New("设备列表已更改，请刷新后重试。")
	}
	next := m.cfg.clone()
	next.DeviceOrder = slices.Clone(ids)
	return m.saveLocked(next)
}

func validNode(id string) bool {
	if id == "" || id == "local" || id == "host" || len(id) > 128 {
		return false
	}
	for _, c := range id {
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

type tsPeer struct {
	CurAddr, Relay            string
	ID, HostName, OS, DNSName string
	UserID                    uint64
	Tags                      []string
	TailscaleIPs              []string
	Online                    bool
}

func normalizeMachine(osName, hostname string) string {
	switch strings.ToLower(osName) {
	case "mac", "macos", "darwin":
		return "mac"
	case "windows":
		return "windows"
	case "linux", "freebsd":
		if strings.Contains(strings.ToLower(hostname), "nas") {
			return "nas"
		}
		return "linux"
	}
	return ""
}
func networkDevices(b []byte) (device, []linkedDevice, error) {
	var st struct {
		BackendState string
		Self         tsPeer
		Peer         map[string]tsPeer
		TailscaleIPs []string
	}
	if err := json.Unmarshal(b, &st); err != nil || st.BackendState != "Running" {
		return device{}, nil, errOffline
	}
	self := st.Self
	if self.UserID == 0 || len(self.Tags) > 0 || self.ID == "" {
		return device{}, nil, errIdentity
	}
	addr := func(ips []string) string {
		for _, a := range ips {
			if ip, err := netip.ParseAddr(a); err == nil && tail4.Contains(ip) {
				return ip.String()
			}
		}
		return ""
	}
	host := device{Name: self.HostName, IP: addr(append(st.TailscaleIPs, self.TailscaleIPs...)), Machine: localMachine(), Owner: self.UserID, ID: self.ID}
	if host.IP == "" {
		return device{}, nil, errOffline
	}
	out := make([]linkedDevice, 0)
	for _, p := range st.Peer {
		if p.ID == self.ID || !validNode(p.ID) || p.UserID != self.UserID || len(p.Tags) > 0 {
			continue
		}
		ip := addr(p.TailscaleIPs)
		machine := normalizeMachine(p.OS, p.HostName)
		if ip == "" || machine == "" || ip == host.IP {
			continue
		}
		name := p.HostName
		if name == "" {
			name, _, _ = strings.Cut(p.DNSName, ".")
		}
		if name == "" {
			name = ip
		}
		route := ""
		if p.Online && p.CurAddr != "" {
			route = "direct"
		} else if p.Online && p.Relay != "" {
			route = "relay"
		}
		out = append(out, linkedDevice{Route: route, ID: p.ID, Name: name, Address: ip, Machine: machine, Port: defaultPort, Online: p.Online})
	}
	slices.SortFunc(out, func(a, b linkedDevice) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	return host, out, nil
}
func (m *manager) roster(ctx context.Context, force bool) (device, []linkedDevice, error) {
	book := &m.devices
	book.mu.Lock()
	defer book.mu.Unlock()
	if !force && time.Since(book.checked) < 6*time.Second {
		return book.host, book.nodes, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	b, err := m.run(ctx, "status", "--json")
	if err != nil {
		book.checked = time.Time{}
		return device{}, nil, errOffline
	}
	host, nodes, err := networkDevices(b)
	if err != nil {
		book.checked = time.Time{}
		return device{}, nil, err
	}
	if !host.sameIdentity(book.host) {
		for _, c := range book.clients {
			c.CloseIdleConnections()
		}
		book.clients = nil
	}
	book.checked, book.host, book.nodes = time.Now(), host, nodes
	return host, nodes, nil
}

func (m *manager) showDevices(w http.ResponseWriter, r *http.Request, remote *sharedServer) {
	host, nodes, err := m.roster(r.Context(), r.URL.Query().Get("refresh") == "1")
	m.mu.Lock()
	if remote != nil && (err != nil || !remote.live() || !remote.device.sameIdentity(host)) {
		m.mu.Unlock()
		problem(w, 503, "设备列表暂时不可用。")
		return
	}
	links := slices.Clone(m.cfg.Links)
	order := slices.Clone(m.cfg.DeviceOrder)
	m.mu.Unlock()
	saved := make([]linkedDevice, 0)
	found := make([]linkedDevice, 0)
	for _, l := range links {
		if err == nil && (l.Owner != host.Owner || l.Host != host.ID) {
			continue
		}
		v := l.linkedDevice
		v.Online = false
		for _, node := range nodes {
			if node.ID == l.ID {
				v = node
				v.Port = l.Port
				v.Alias = l.Alias
				break
			}
		}
		saved = append(saved, v)
	}
	for _, node := range nodes {
		if !slices.ContainsFunc(saved, func(v linkedDevice) bool { return v.ID == node.ID }) {
			found = append(found, node)
		}
	}
	if remote != nil && r.URL.Query().Get("discover") != "1" {
		found = []linkedDevice{}
	}
	out := fields{"saved": saved, "found": found, "offline": err != nil}
	if remote == nil && len(order) > 0 {
		out["order"] = slices.DeleteFunc(order, func(id string) bool {
			return id != "host" && !slices.ContainsFunc(saved, func(v linkedDevice) bool { return v.ID == id })
		})
	}
	respond(w, 200, out)
}

func (m *manager) changeLink(ctx context.Context, in linkRequest, remove bool) error {
	var link serverLink
	if !remove {
		if in.Port < 1024 || in.Port > 65535 {
			return errors.New("请输入 1024 到 65535 之间的端口。")
		}
		host, nodes, err := m.roster(ctx, true)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(nodes, func(p linkedDevice) bool { return p.ID == in.ID })
		if i < 0 {
			return errors.New("找不到同账号下的这台 Tailscale 电脑，请刷新。")
		}
		link = serverLink{nodes[i], host.Owner, host.ID}
		link.Port, link.Online = in.Port, false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	next := m.cfg.clone()
	i := slices.IndexFunc(next.Links, func(p serverLink) bool { return p.ID == in.ID })
	switch {
	case remove && i < 0:
		return errors.New("设备已经移除。")
	case remove:
		next.Links = slices.Delete(next.Links, i, i+1)
		next.DeviceOrder = slices.DeleteFunc(next.DeviceOrder, func(id string) bool { return id == in.ID })
	case i >= 0:
		if next.Links[i].Owner == link.Owner && next.Links[i].Host == link.Host {
			link.Alias = next.Links[i].Alias
		}
		next.Links[i] = link
	default:
		next.Links = append(next.Links, link)
	}
	if err := m.saveLocked(next); err != nil {
		return err
	}
	interrupt(m.localJobs, "", in.ID, false)
	return nil
}

// Display labels are never used for authentication, dialing, file paths
// or device identity. Clearing a label restores the live Tailscale name.
func validAlias(name string) bool {
	return utf8.ValidString(name) && utf8.RuneCountInString(name) <= 40 && strings.TrimSpace(name) == name && !strings.ContainsFunc(name, func(r rune) bool {
		return unicode.IsControl(r) || r == '\u2028' || r == '\u2029' || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069)
	})
}
func (m *manager) renameDevice(id, name string) error {
	name = strings.TrimSpace(name)
	if !validAlias(name) {
		return errors.New("名称应为一行文字，最多 40 个字符。")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	next := m.cfg.clone()
	if id == "host" {
		next.Alias = name
	} else {
		n := slices.IndexFunc(next.Links, func(l serverLink) bool { return l.ID == id })
		if n < 0 {
			return errors.New("此设备已移除。")
		}
		next.Links[n].Alias = name
	}
	return m.saveLocked(next)
}

// An authenticated phone checks a saved device before leaving its current
// origin. Only return availability, never remote paths, names or a proxy URL.
// The current same-owner roster and desktop configuration determine the
// address and port. Neither is an input to this API.
func (m *manager) availability(w http.ResponseWriter, r *http.Request, remote *sharedServer) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	id := r.URL.Query().Get("target")
	if !validNode(id) {
		problem(w, 400, "设备无效。")
		return
	}
	d, err := m.receiver(ctx, id, remote)
	if err != nil {
		state := "offline"
		if ctx.Err() != nil {
			state = "unavailable"
		}
		respond(w, 200, map[string]any{"state": state})
		return
	}
	var status struct {
		Device          device      `json:"device"`
		Shares          []shareInfo `json:"shares"`
		FirstShareReady bool        `json:"firstShareReady"`
	}
	state := "unavailable"
	if d.query(ctx, "device", nil, nil, &status) == nil && status.Device.IP == d.peer.Address && status.Shares != nil {
		state = "available"
		if len(status.Shares) == 0 && !status.FirstShareReady {
			state = "empty"
		}
	}
	respond(w, 200, map[string]any{"state": state, "port": d.peer.Port, "ip": d.peer.Address})
}
