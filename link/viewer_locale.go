package main

import (
	_ "embed"
	"encoding/json"
	"net/http"
	"sync"
)

// 에셋 보기 번역 사전 {언어:{한국어 원문:번역}} — tools/i18n-keys.cjs 가 web/src/locales 에서 만든다
//
//go:embed viewer-locales.json
var viewerLocalesJSON []byte

var viewerLocales = sync.OnceValue(func() map[string]json.RawMessage {
	m := map[string]json.RawMessage{}
	json.Unmarshal(viewerLocalesJSON, &m)
	return m
})

// locale.json?l=en → 그 언어 사전, 모르는 언어(ko 포함)는 {}
func serveViewerLocale(w http.ResponseWriter, r *http.Request) {
	b, ok := viewerLocales()[r.URL.Query().Get("l")]
	if !ok {
		b = json.RawMessage("{}")
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Write(b)
}
