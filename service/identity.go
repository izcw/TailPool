package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/netip"
	"runtime"
	"strings"
	"time"
)

// Never use the preview data, an environment-supplied IP, or a LAN address
// as a fallback. The desktop client asks the already running tailscaled.
type cliFunc func(ctx context.Context, args ...string) ([]byte, error)

type device struct {
	Alias   string `json:"alias,omitempty"`
	Machine string `json:"machine"`
	Name    string `json:"name"`
	IP      string `json:"ip"`
	Owner   uint64 `json:"-"`
	ID      string `json:"-"`
}

// Only these public status codes and instructions go to the local panel.
// Do not forward the CLI output, account name, or a pending sign-in URL.
type tailscaleIssue struct {
	code    string
	message string
}

func (e *tailscaleIssue) Error() string { return e.message }

var (
	errNoCLI    = &tailscaleIssue{"missing", "未检测到 Tailscale。请先安装并登录，然后刷新。"}
	errOffline  = &tailscaleIssue{"offline", "Tailscale 尚未连接。请检查本机 Tailscale 服务，然后刷新。"}
	errSignIn   = &tailscaleIssue{"login", "Tailscale 尚未登录。请在本机打开 Tailscale 并登录，然后刷新。"}
	errStopped  = &tailscaleIssue{"stopped", "Tailscale 已断开。请在 Tailscale 中重新连接，然后刷新。"}
	errStarting = &tailscaleIssue{"starting", "Tailscale 正在连接，请稍候。"}
	errApproval = &tailscaleIssue{"approval", "这台设备正在等待 Tailscale 网络管理员批准。"}
)
var errIdentity = errors.New("无法确认设备所属账号。请使用个人账号登录，暂不支持带标签的设备。")
var tail4 = netip.MustParsePrefix("100.64.0.0/10")

func status(ctx context.Context, run cliFunc) (device, error) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	b, err := run(ctx, "status", "--json", "--peers=false")
	if errors.Is(err, errNoCLI) {
		return device{}, errNoCLI
	}
	if err != nil {
		return device{}, errOffline
	}
	var st struct {
		BackendState string
		TailscaleIPs []string
		Self         *struct {
			ID           string
			HostName     string
			OS           string
			DNSName      string
			UserID       uint64
			Tags         []string
			TailscaleIPs []string
		}
	}
	if json.Unmarshal(b, &st) != nil {
		return device{}, errors.New("无法识别 Tailscale 状态。请确认客户端已更新。")
	}
	switch st.BackendState {
	case "NeedsLogin":
		return device{}, errSignIn
	case "NeedsMachineAuth":
		return device{}, errApproval
	case "Stopped":
		return device{}, errStopped
	case "Starting":
		return device{}, errStarting
	case "Running":
		if st.Self == nil {
			return device{}, errOffline
		}
	default:
		return device{}, errOffline
	}
	s := st.Self
	if s.ID == "" || s.UserID == 0 || len(s.Tags) > 0 {
		return device{}, errIdentity
	}
	name := s.HostName
	if name == "" {
		name, _, _ = strings.Cut(s.DNSName, ".")
	}
	if name == "" {
		name = localMachine()
	}
	for _, addr := range append(st.TailscaleIPs, s.TailscaleIPs...) {
		ip, err := netip.ParseAddr(addr)
		if err == nil && tail4.Contains(ip) {
			machine := normalizeMachine(s.OS, name)
			if machine == "" {
				machine = localMachine()
			}
			return device{Machine: machine, IP: ip.String(), Name: name, Owner: s.UserID, ID: s.ID}, nil
		}
	}
	return device{}, errors.New("未找到 Tailscale IPv4 地址，请检查 Tailscale 的连接状态。")
}

func (d device) sameIdentity(x device) bool {
	return d.IP == x.IP && d.Owner == x.Owner && d.ID == x.ID
}

// Use only the socket address. Never trust a forwarded header or a browser's
// assertion about the connected node. No admin API key or second login.
func verifyPeer(ctx context.Context, run cliFunc, owner uint64, addr string) (trustedPeer, bool) {
	remote, err := netip.ParseAddrPort(addr)
	if err != nil || !tail4.Contains(remote.Addr()) || remote.Port() == 0 || owner == 0 {
		return trustedPeer{}, false
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	body, err := run(ctx, "whois", "--json", remote.String())
	if err != nil {
		return trustedPeer{}, false
	}
	var who struct {
		UserProfile *struct{ ID uint64 }
		Node        *struct {
			User     uint64
			StableID string
			Name     string
			Tags     []string
		}
	}
	if json.Unmarshal(body, &who) != nil || who.UserProfile == nil || who.Node == nil ||
		who.UserProfile.ID != owner || who.Node.User != owner || who.Node.StableID == "" || len(who.Node.Tags) > 0 {
		return trustedPeer{}, false
	}
	name, _, _ := strings.Cut(who.Node.Name, ".")
	if name == "" {
		name = remote.Addr().String()
	}
	return trustedPeer{ID: who.Node.StableID, Name: name, IP: remote.Addr().String()}, true
}

func localMachine() string {
	if runtime.GOOS == "darwin" {
		return "mac"
	}
	return runtime.GOOS
}
