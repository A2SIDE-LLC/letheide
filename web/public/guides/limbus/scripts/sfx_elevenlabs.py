# ElevenLabs 효과음 뽑기: python sfx_elevenlabs.py <개수> [종류…]
# 키는 환경변수 ELEVENLABS_API_KEY (각자 자기 키). 결과는 ./sfx_out/<종류>_<번호>.mp3
# 종류·문구는 아래 P 를 스킬에 맞게 고쳐 쓴다 (예시는 초승달 칼 이상 S3).
import json, os, sys, urllib.request
KEY = os.environ.get("ELEVENLABS_API_KEY") or sys.exit("ELEVENLABS_API_KEY 환경변수를 넣어 주세요")
OUT = "sfx_out"; os.makedirs(OUT, exist_ok=True)
N = int(sys.argv[1]) if len(sys.argv) > 1 else 3
P = {
 "charge":   (1.5, "anime katana: rising shimmering magical energy charge, soft crystalline hum building up, moonlight"),
 "whoosh":   (1.0, "fast katana sword slash whoosh, sharp air cut, anime fighting game"),
 "hit":      (1.0, "katana blade slash impact hitting enemy, crisp metallic slice with punchy thud, anime fighting game"),
 "jump":     (1.0, "character leaps high into the air, powerful quick whoosh upward, anime"),
 "moonfall": (1.5, "giant glowing crescent moon blade falling from the sky, descending magical whoosh, anime ultimate attack"),
 "land":     (2.5, "massive magical crescent blade slams the ground, deep boom explosion with shimmering sparkle tail, anime ultimate attack"),
 "sheath":   (1.0, "katana sliding back into its scabbard ending with a crisp clack, samurai, close up"),
}
only = sys.argv[2:] or list(P)
for name in only:
    sec, text = P[name]
    for i in range(1, N + 1):
        req = urllib.request.Request("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128",
            data=json.dumps({"text": text, "duration_seconds": sec, "prompt_influence": 0.5}).encode(),
            headers={"xi-api-key": KEY, "Content-Type": "application/json"})
        try:
            b = urllib.request.urlopen(req, timeout=120).read()
        except urllib.error.HTTPError as e:
            print(name, i, "오류", e.code, e.read()[:300]); sys.exit(1)
        open(f"{OUT}/{name}_{i}.mp3", "wb").write(b); print(name, i, len(b))
