package main

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

// 에셋 보기의 locale.json 이 언어별 사전을 주는지 (게임·포트 없이 ServeHTTP 만)
func TestViewerLocale(t *testing.T) {
	v := &assetView{addr: "127.0.0.1:1", tok: "tok"}
	get := func(l string) map[string]string {
		req := httptest.NewRequest("GET", "http://127.0.0.1:1/a/tok/locale.json?l="+l, nil)
		rec := httptest.NewRecorder()
		v.ServeHTTP(rec, req)
		if rec.Code != 200 {
			t.Fatalf("%s: 상태 %d", l, rec.Code)
		}
		var m map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
			t.Fatalf("%s: %v", l, err)
		}
		return m
	}
	for l, want := range map[string]string{"en": "Asset viewer", "ja": "アセットビューア", "zh": "资源查看器", "es": "Visor de recursos", "ru": "Просмотр ресурсов"} {
		m := get(l)
		if m["에셋 보기"] != want {
			t.Errorf("%s: 에셋 보기 = %q", l, m["에셋 보기"])
		}
		if len(m) < 300 {
			t.Errorf("%s: 키 %d 개뿐", l, len(m))
		}
		if m["셰이더 %v"] == "" { // 게임 플러그인(C#) 메시지
			t.Errorf("%s: C# 키 없음", l)
		}
	}
	if m := get("ko"); len(m) != 0 {
		t.Errorf("ko 는 빈 사전이어야 함: %d", len(m))
	}
	if m := get("xx"); len(m) != 0 {
		t.Errorf("모르는 언어는 빈 사전이어야 함: %d", len(m))
	}
}
