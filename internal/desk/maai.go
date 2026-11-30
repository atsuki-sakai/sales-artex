package desk

import (
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"
)

const maaiPort = "8790"

func maaiProxy(port string) http.HandlerFunc {
	// /api/maai only accepts a local WebSocket and always uses the same
	// loopback service. The sidecar limits each frame and its input queue.
	upstream := &url.URL{Scheme: "http", Host: net.JoinHostPort("127.0.0.1", port)}
	connections := make(chan struct{}, 4)
	proxy := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(upstream)
			r.Out.URL.Path = "/api/maai"
			r.Out.URL.RawPath = ""
			r.Out.URL.RawQuery = ""
			r.Out.URL.ForceQuery = false
			r.Out.Header.Del("Cookie")
			r.Out.Header.Del("Authorization")
			// Origin was checked by requireSameOrigin before proxying.
			r.Out.Header.Del("Origin")
		},
		Transport: &http.Transport{
			DialContext:            (&net.Dialer{Timeout: time.Second}).DialContext,
			DisableKeepAlives:      true,
			ResponseHeaderTimeout:  2 * time.Second,
			MaxResponseHeaderBytes: 8192,
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "MaAI に接続できませんでした", http.StatusBadGateway)
		},
	}
	return func(w http.ResponseWriter, r *http.Request) {
		if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") ||
			!headerContainsToken(r.Header.Values("Connection"), "upgrade") {
			http.Error(w, "WebSocket 接続が必要です", http.StatusUpgradeRequired)
			return
		}
		if r.ContentLength != 0 {
			http.Error(w, "WebSocket の接続形式を確認してください", http.StatusBadRequest)
			return
		}
		select {
		case connections <- struct{}{}:
			defer func() { <-connections }()
		default:
			http.Error(w, "MaAI の同時接続数が上限に達しました", http.StatusServiceUnavailable)
			return
		}
		proxy.ServeHTTP(w, r)
	}
}

func headerContainsToken(values []string, token string) bool {
	for _, value := range values {
		for _, field := range strings.Split(value, ",") {
			if strings.EqualFold(strings.TrimSpace(field), token) {
				return true
			}
		}
	}
	return false
}
