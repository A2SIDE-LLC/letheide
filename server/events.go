package main

// 작업공간 이벤트: AI(MCP)·연결 프로그램이 한 일을 열려 있는 화면에 바로 알린다 (SSE).

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

type Event struct {
	Kind string `json:"kind"`           // tool | file | mods
	Tool string `json:"tool,omitempty"` // MCP 도구 이름
	Text string `json:"text,omitempty"` // 사람이 읽을 요약
	Path string `json:"path,omitempty"` // 바뀐 파일 (모드 폴더 기준)
	Op   string `json:"op,omitempty"`   // write | delete
	By   string `json:"by,omitempty"`   // ai | build
	OK   bool   `json:"ok"`
	T    int64  `json:"t"`
}

type eventHub struct {
	mu   sync.Mutex
	subs map[chan Event]struct{}
}

func (h *eventHub) publish(e Event) {
	if e.T == 0 {
		e.T = time.Now().UnixMilli()
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.subs {
		select {
		case c <- e:
		default: // 느린 화면은 건너뛴다
		}
	}
}

func (h *eventHub) subscribe() (chan Event, func()) {
	c := make(chan Event, 64)
	h.mu.Lock()
	if h.subs == nil {
		h.subs = map[chan Event]struct{}{}
	}
	h.subs[c] = struct{}{}
	h.mu.Unlock()
	return c, func() {
		h.mu.Lock()
		delete(h.subs, c)
		h.mu.Unlock()
	}
}

func (ws *Workspace) fileEvent(path, op, by string) {
	ws.events.publish(Event{Kind: "file", Path: strings.TrimPrefix(path, "/"), Op: op, By: by, OK: true})
}

// toolSummary 는 도구 인자에서 화면에 보여 줄 짧은 설명을 만든다
func toolSummary(a args) string {
	var parts []string
	for _, k := range []string{"path", "dir", "mod", "name", "kind", "id", "query", "folder", "topic"} {
		if v := a.str(k); v != "" {
			if len(v) > 80 {
				v = v[:80] + "…"
			}
			parts = append(parts, v)
		}
	}
	return strings.Join(parts, " · ")
}

func serveEvents(ws *Workspace, w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "스트리밍을 못 해요", 500)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	c, done := ws.events.subscribe()
	defer done()
	fmt.Fprint(w, "retry: 3000\n\n")
	fl.Flush()
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			fmt.Fprint(w, ": ping\n\n")
		case e := <-c:
			b, _ := json.Marshal(e)
			fmt.Fprintf(w, "data: %s\n\n", b)
		}
		fl.Flush()
	}
}
