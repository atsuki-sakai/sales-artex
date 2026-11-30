package desk

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMaaiProxyRejectsCrossOriginAndPlainHTTP(t *testing.T) {
	app := requireSameOrigin(maaiProxy(maaiPort))
	for _, tc := range []struct {
		origin string
		want   int
	}{
		{"https://example.com", http.StatusForbidden},
		{"http://localhost:8787", http.StatusUpgradeRequired},
	} {
		req := httptest.NewRequest("GET", "http://localhost:8787/api/maai", nil)
		req.Header.Set("Origin", tc.origin)
		res := httptest.NewRecorder()
		app(res, req)
		if res.Code != tc.want {
			t.Errorf("origin %s returned %d, want %d", tc.origin, res.Code, tc.want)
		}
	}
}

func TestMaaiProxyWebSocketUpgradeAndStream(t *testing.T) {
	upstreamDone := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(upstreamDone)
		if r.Method != "GET" || r.URL.RequestURI() != "/api/maai" ||
			r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" || r.Header.Get("Origin") != "" {
			t.Errorf("unexpected request to MaAI: %s %s", r.Method, r.URL.RequestURI())
			http.Error(w, "unexpected request", http.StatusBadRequest)
			return
		}
		conn, buffer, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
		fmt.Fprint(buffer, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
		if err := buffer.Flush(); err != nil {
			t.Error(err)
			return
		}
		payload := make([]byte, 4)
		if _, err := io.ReadFull(buffer, payload); err != nil {
			t.Error(err)
			return
		}
		if _, err := conn.Write(payload); err != nil {
			t.Error(err)
		}
	}))
	defer upstream.Close()
	_, port, err := net.SplitHostPort(strings.TrimPrefix(upstream.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	app := httptest.NewServer(requireSameOrigin(maaiProxy(port)))
	defer app.Close()

	req, err := http.NewRequest("GET", app.URL+"/api/maai?ignored=1", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", app.URL)
	req.Header.Set("Connection", "keep-alive, Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Cookie", "test=omitted")
	req.Header.Set("Authorization", "Bearer omitted")
	conn, err := net.DialTimeout("tcp", req.URL.Host, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		conn.Close()
		select {
		case <-upstreamDone:
		case <-time.After(3 * time.Second):
			t.Error("upstream did not finish")
		}
	}()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	if err := req.Write(conn); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(conn)
	resp, err := http.ReadResponse(reader, req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("expected protocol upgrade, got %d", resp.StatusCode)
	}
	if _, err := conn.Write([]byte("ping")); err != nil {
		t.Fatal(err)
	}
	payload := make([]byte, 4)
	if _, err := io.ReadFull(reader, payload); err != nil {
		t.Fatal(err)
	}
	if string(payload) != "ping" {
		t.Fatalf("unexpected payload %q", payload)
	}
}
