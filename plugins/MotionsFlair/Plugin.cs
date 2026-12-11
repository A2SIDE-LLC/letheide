// Motions 그림 모션에 연출을 더하는 플러그인: 배경 어둡게, 화면 번쩍임, 타격 정지, 외곽광, 잔상.
// Motions 를 고치지 않고 SidecarSyncBehavior.Update 뒤에 붙어서, 캐릭터 폴더의 flair.json 을 읽어 동작한다.
//
// flair.json (motion_appearances/<이름>/ 또는 custom_motions/<외형ID>/ 에 둔다):
// {
//   "glow": { "color": "#8c99ff", "alpha": 0.6, "width": 0.035 },          스킬 중 캐릭터 둘레 빛
//   "afterimage": { "speed": 7, "color": "#7380ff", "alpha": 0.55, "every": 0.025, "fade": 0.38 },
//   "cues": [                                                               at 은 코인 길이에 대한 비율
//     { "motion": "S3", "coin": 0, "at": 0.0,  "dim": 0.55, "dur": 0.12 },  배경 밝기(1=원래)로 dur 초 동안
//     { "motion": "S3", "coin": 0, "at": 0.31, "flash": 0.35, "hitstop": 0.06 }
//     { "motion": "S3", "coin": 1, "at": 0.0,  "whip": 0.9 }   컷 전환 회색 덮개(실시간 1/6초에 걷힘)
//   ],
//   "dimOrder": -30000,                                                     어둡게 판의 정렬 순서(캐릭터 레이어 기준)
//   "attach": [                                                             무기에 붙는 소품 (아래 설명)
//     { "folder": "props/ring", "motion": "S7", "along": 0.45, "align": true },
//     { "prefab": "tip_spark", "motion": "S3", "coin": 2, "at": 0.4, "dur": 0.3, "along": 1 }
//   ]
// }
//
// attach: 원작처럼 이펙트가 무기를 따라가게 한다. 무기 위치는 모션 폴더(motions/<폴더>/weapon.json)의
//   "keys": { "<그림 파일>": { "a":[x,y] 손잡이, "b":[x,y] 끝 } } (그림 픽셀, 왼쪽 위 0,0 — IDE [무기 감기] 와 같은 파일).
//   점이 없는 프레임은 앞뒤로 찍힌 프레임 사이(gap 프레임 이하, 기본 3)만 고르게 채우고, 그 밖·"off" 목록 프레임에선 숨긴다.
//   소품: folder(PNG 프레임 폴더) | sprite(PNG 한 장) | prefab(번들 프리팹, CharacterVFX 와 같은 번들) — 경로는 캐릭터 폴더 기준.
//   motion: 모션 폴더 이름(S3_2 처럼) 또는 기본 이름(S3 이면 S3·S3_1·S3_2 모두). coin, at(코인 비율부터), dur(초, 0 = 그 코인 끝까지).
//   along: 손잡이→끝 비율(0~1), align: 무기 각도로 돌리기, rotate: 더 돌릴 각도, offset: [무기 방향, 수직] 유닛,
//   scale, layer·order(안 주면 캐릭터 그림 바로 앞), ppu(sprite 한 장일 때, 안 주면 캐릭터 그림과 같은 픽셀 크기). 좌우 뒤집기(MotionsFacing)도 따라간다.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using BepInEx;
using BepInEx.Unity.IL2CPP;
using HarmonyLib;
using Motions;
using UnityEngine;

namespace MotionsFlair;

[BepInPlugin("letheide.MotionsFlair", "MotionsFlair", "1.1.5")]
[BepInDependency("Limi.Motions")]
public class Plugin : BasePlugin
{
    internal static BepInEx.Logging.ManualLogSource Logger;

    public override void Load()
    {
        Logger = Log;
        Flair.LoadAll(Path.Combine(Paths.PluginPath, "Lethe", "mods"));
        new Harmony("letheide.MotionsFlair").PatchAll(typeof(Plugin));
        Log.LogInfo($"MotionsFlair loaded ({Flair.Configs.Count} appearance(s) with flair.json)");
    }

    [HarmonyPatch(typeof(SidecarSyncBehavior), "Update")]
    [HarmonyPostfix]
    private static void AfterUpdate(SidecarSyncBehavior __instance)
    {
        try { Flair.Step(__instance); }
        catch (Exception e) { Flair.Fail(e); }
    }
}

internal class Cue
{
    public string Motion;
    public int Coin = -1;
    public double At;
    public float Dim = -1, Dur = 0.15f, Flash, Hitstop, Whip;
}

internal class Config
{
    public bool Glow;
    public Color GlowColor = new(0.55f, 0.6f, 1f, 1f);
    public float GlowAlpha = 0.6f, GlowWidth = 0.035f;
    public bool Afterimage;
    public Color GhostColor = new(0.45f, 0.5f, 1f, 1f);
    public float GhostSpeed = 7f, GhostAlpha = 0.55f, GhostEvery = 0.025f, GhostFade = 0.38f;
    public int DimOrder = -30000;
    public List<Cue> Cues = new();
    public List<Attach> Attaches = new();
    public string Dir;                                                   // 캐릭터 폴더
    public readonly Dictionary<string, Weapon> Weapons = new(StringComparer.OrdinalIgnoreCase); // 모션 폴더 이름 → weapon.json
}

internal class Attach
{
    public PropEntry Prop;
    public string Sprite;
    public float Ppu;   // 0 = 캐릭터 그림과 같은 픽셀 크기
    public string Motion;
    public int Coin = -1;
    public double At, Dur;
    public float Along = 0.5f, Rotate;
    public bool Align = true;
    public Vector2 Offset;
}

internal class Weapon
{
    public readonly Dictionary<string, (Vector2 a, Vector2 b)> Keys = new();
    public readonly HashSet<string> Off = new();
    public int Gap = 3;
}

/// <summary>사이드카 하나에 붙은 소품 하나</summary>
internal class AttachLive
{
    public GameObject Go;
    public SpriteMotion Art;
    public SpriteRenderer Renderer;
    public int Frame = -1;
    public double Age;
    public bool Shown;
}

/// <summary>한 캐릭터(사이드카)마다의 진행 상태</summary>
internal class State
{
    public string Motion;
    public int Coin = -2;
    public double LastFrac = -1;
    public readonly HashSet<Cue> Fired = new();
    public SpriteRenderer Glow;
    public Vector3 LastPos;
    public bool HasPos;
    public float GhostWait;
    public bool WasActive;
    public readonly Dictionary<Attach, AttachLive> Attached = new();
    public readonly Dictionary<Attach, double> ShownAt = new();
}

internal static class Flair
{
    public static readonly Dictionary<string, Config> Configs = new();
    static readonly Dictionary<IntPtr, State> states = new();
    static readonly Dictionary<IntPtr, Sprite> silhouettes = new();
    static readonly List<SpriteRenderer> ghosts = new();
    static bool failed;

    // 화면 전체 효과(한 번에 하나의 스킬만 재생되므로 전역)
    static SpriteRenderer dimR, flashR;
    static float dimNow = 1, dimFrom = 1, dimTo = 1, dimT = -1, dimDur;
    static float flashNow, whipNow;
    static SpriteRenderer whipR;
    static float hitstopUntil = -1, savedScale = 1;
    static Sprite white;

    public static void Fail(Exception e)
    {
        if (failed) return;
        failed = true;
        Plugin.Logger.LogError($"MotionsFlair: {e}");
    }

    // ---------- 설정 읽기 ----------

    public static void LoadAll(string modsRoot)
    {
        if (!Directory.Exists(modsRoot)) return;
        foreach (var mod in Directory.GetDirectories(modsRoot))
        {
            string name = Path.GetFileName(mod);
            if (name.StartsWith("DISABLED_") || name.StartsWith("FULLDISABLED_")) continue;
            var apps = Path.Combine(mod, "motion_appearances");
            if (Directory.Exists(apps))
                foreach (var dir in Directory.GetDirectories(apps))
                    TryLoad(Path.Combine(dir, "flair.json"), AppearanceRegistry.Prefix + Path.GetFileName(dir));
            var customs = Path.Combine(mod, "custom_motions");
            if (Directory.Exists(customs))
                foreach (var dir in Directory.GetDirectories(customs))
                    TryLoad(Path.Combine(dir, "flair.json"), Path.GetFileName(dir));
        }
    }

    static void TryLoad(string file, string appearanceID)
    {
        if (!File.Exists(file)) return;
        try
        {
            var cfg = Configs[appearanceID] = Parse(File.ReadAllText(file));
            cfg.Dir = Path.GetDirectoryName(file);
            if (cfg.Attaches.Count > 0) LoadWeapons(cfg);
            Plugin.Logger.LogInfo($"flair: {appearanceID} ← {file} ({cfg.Cues.Count} cue, {cfg.Attaches.Count} attach, weapon.json {cfg.Weapons.Count})");
        }
        catch (Exception e) { Plugin.Logger.LogError($"flair: {file} 읽기 실패: {e.Message}"); }
    }

    static Config Parse(string text)
    {
        var c = new Config();
        using var doc = JsonDocument.Parse(text, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
        var root = doc.RootElement;
        if (root.TryGetProperty("glow", out var g))
        {
            c.Glow = true;
            c.GlowColor = Col(g, "color", c.GlowColor);
            c.GlowAlpha = F(g, "alpha", c.GlowAlpha);
            c.GlowWidth = F(g, "width", c.GlowWidth);
        }
        if (root.TryGetProperty("afterimage", out var a))
        {
            c.Afterimage = true;
            c.GhostColor = Col(a, "color", c.GhostColor);
            c.GhostSpeed = F(a, "speed", c.GhostSpeed);
            c.GhostAlpha = F(a, "alpha", c.GhostAlpha);
            c.GhostEvery = F(a, "every", c.GhostEvery);
            c.GhostFade = F(a, "fade", c.GhostFade);
        }
        c.DimOrder = (int)F(root, "dimOrder", c.DimOrder);
        if (root.TryGetProperty("cues", out var cues))
            foreach (var e in cues.EnumerateArray())
                c.Cues.Add(new Cue
                {
                    Motion = e.TryGetProperty("motion", out var m) ? m.GetString() : null,
                    Coin = (int)F(e, "coin", -1),
                    At = F(e, "at", 0),
                    Dim = F(e, "dim", -1),
                    Dur = F(e, "dur", 0.15f),
                    Flash = F(e, "flash", 0),
                    Hitstop = F(e, "hitstop", 0),
                    Whip = F(e, "whip", 0),
                });
        if (root.TryGetProperty("attach", out var att))
            foreach (var e in att.EnumerateArray())
            {
                var at = new Attach
                {
                    Prop = new PropEntry
                    {
                        folder = Str(e, "folder"),
                        prefab = Str(e, "prefab"),
                        layer = Str(e, "layer"),
                        order = (int)F(e, "order", 0),
                        scale = F(e, "scale", 1),
                        front = !e.TryGetProperty("front", out var fr) || fr.ValueKind != JsonValueKind.False,
                    },
                    Sprite = Str(e, "sprite"),
                    Ppu = F(e, "ppu", 0),
                    Motion = Str(e, "motion"),
                    Coin = (int)F(e, "coin", -1),
                    At = F(e, "at", 0),
                    Dur = F(e, "dur", 0),
                    Along = F(e, "along", 0.5f),
                    Align = !e.TryGetProperty("align", out var al) || al.ValueKind != JsonValueKind.False,
                    Rotate = F(e, "rotate", 0),
                };
                if (e.TryGetProperty("offset", out var o) && o.ValueKind == JsonValueKind.Array && o.GetArrayLength() >= 2)
                    at.Offset = new Vector2((float)o[0].GetDouble(), (float)o[1].GetDouble());
                if (at.Prop.folder == null && at.Prop.prefab == null && at.Sprite == null)
                {
                    Plugin.Logger.LogError("flair: attach 에 folder·sprite·prefab 이 없어 건너뜀");
                    continue;
                }
                c.Attaches.Add(at);
            }
        return c;
    }

    static string Str(JsonElement e, string key)
        => e.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    static void LoadWeapons(Config cfg)
    {
        var motions = Path.Combine(cfg.Dir, "motions");
        if (!Directory.Exists(motions)) return;
        foreach (var dir in Directory.GetDirectories(motions))
        {
            var file = Path.Combine(dir, "weapon.json");
            if (!File.Exists(file)) continue;
            try
            {
                var w = new Weapon();
                using var doc = JsonDocument.Parse(File.ReadAllText(file), new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
                var root = doc.RootElement;
                if (root.TryGetProperty("keys", out var keys))
                    foreach (var k in keys.EnumerateObject())
                        if (k.Value.TryGetProperty("a", out var a) && k.Value.TryGetProperty("b", out var b))
                            w.Keys[k.Name] = (new Vector2((float)a[0].GetDouble(), (float)a[1].GetDouble()), new Vector2((float)b[0].GetDouble(), (float)b[1].GetDouble()));
                if (root.TryGetProperty("off", out var off))
                    foreach (var x in off.EnumerateArray()) w.Off.Add(x.GetString());
                if (root.TryGetProperty("fx", out var fx)) w.Gap = Math.Max(1, (int)F(fx, "gap", 3));
                cfg.Weapons[Path.GetFileName(dir)] = w;
            }
            catch (Exception e) { Plugin.Logger.LogError($"flair: {file} 읽기 실패: {e.Message}"); }
        }
    }

    static float F(JsonElement e, string key, float def)
        => e.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Number ? (float)v.GetDouble() : def;

    static Color Col(JsonElement e, string key, Color def)
        => e.TryGetProperty(key, out var v) && ColorUtility.TryParseHtmlString(v.GetString(), out var c) ? c : def;

    // ---------- 매 프레임 ----------

    public static void Step(SidecarSyncBehavior sync)
    {
        if (failed) return;
        float dt = Time.unscaledDeltaTime;
        StepGlobal(dt);

        var id = sync.Appearance?.charInfo?.appearanceID;
        if (id == null || !Configs.TryGetValue(id, out var cfg)) return;
        if (!states.TryGetValue(sync.Pointer, out var st)) states[sync.Pointer] = st = new State();

        bool active = sync.IsModdedSkillActive && sync.SandboxRenderer != null;
        if (!active)
        {
            if (st.WasActive) EndSkill(st);
            return;
        }
        st.WasActive = true;

        // 코인이 바뀌거나 시간이 되감기면 새 판
        string motion = sync.CurrentMotion.ToString();
        double total = sync.ActionTimebase();
        double frac = total > 0 && sync.MasterDirector != null ? sync.MasterDirector.time / total : 0;
        if (motion != st.Motion || sync.CurrentCoin != st.Coin || frac < st.LastFrac - 0.05)
        {
            st.Motion = motion; st.Coin = sync.CurrentCoin; st.Fired.Clear(); st.HasPos = false; st.ShownAt.Clear();
        }
        st.LastFrac = frac;

        foreach (var cue in cfg.Cues)
        {
            if (st.Fired.Contains(cue) || frac < cue.At) continue;
            if (cue.Motion != null && !string.Equals(cue.Motion, motion, StringComparison.OrdinalIgnoreCase)) continue;
            if (cue.Coin >= 0 && cue.Coin != sync.CurrentCoin) continue;
            st.Fired.Add(cue);
            Fire(cue, sync, cfg);
        }

        var sand = sync.SandboxRenderer;
        if (cfg.Attaches.Count > 0) StepAttach(st, sync, cfg, id, motion, frac);
        if (cfg.Glow) StepGlow(st, sand, cfg);
        if (cfg.Afterimage) StepGhosts(st, sand, cfg, dt);
    }

    static void Fire(Cue cue, SidecarSyncBehavior sync, Config cfg)
    {
        if (cue.Dim >= 0)
        {
            EnsureOverlays(sync.SandboxRenderer, cfg);
            dimFrom = dimNow; dimTo = cue.Dim; dimT = 0; dimDur = Mathf.Max(0.01f, cue.Dur);
        }
        if (cue.Flash > 0)
        {
            EnsureOverlays(sync.SandboxRenderer, cfg);
            flashNow = Mathf.Max(flashNow, cue.Flash);
        }
        if (cue.Whip > 0)
        {
            EnsureOverlays(sync.SandboxRenderer, cfg);
            whipNow = Mathf.Max(whipNow, cue.Whip);
        }
        if (cue.Hitstop > 0)
        {
            if (hitstopUntil < 0) savedScale = Time.timeScale;
            hitstopUntil = Time.unscaledTime + cue.Hitstop;
            Time.timeScale = savedScale * 0.03f;
        }
    }

    static void EndSkill(State st)
    {
        st.WasActive = false;
        st.Fired.Clear(); st.Motion = null; st.Coin = -2; st.ShownAt.Clear();
        foreach (var live in st.Attached.Values) Hide(live);
        if (st.Glow != null) st.Glow.enabled = false;
        if (dimTo != 1) { dimFrom = dimNow; dimTo = 1; dimT = 0; dimDur = 0.35f; }
    }

    static void StepGlobal(float dt)
    {
        // 한 프레임에 사이드카 수만큼 불리므로 같은 프레임 중복 진행을 막는다
        if (Time.frameCount == lastFrame) return;
        lastFrame = Time.frameCount;

        if (hitstopUntil >= 0 && Time.unscaledTime >= hitstopUntil)
        {
            Time.timeScale = savedScale;
            hitstopUntil = -1;
        }
        if (dimT >= 0)
        {
            dimT += dt;
            float k = Mathf.Clamp01(dimT / dimDur);
            dimNow = Mathf.Lerp(dimFrom, dimTo, 1 - (1 - k) * (1 - k));
            if (k >= 1) dimT = -1;
        }
        flashNow = Mathf.Max(0, flashNow - dt * 7f);
        whipNow = Mathf.Max(0, whipNow - Time.unscaledDeltaTime * 6f);
        var cam = Camera.main;
        if (dimR != null) { dimR.color = new Color(0.01f, 0.01f, 0.04f, 1 - dimNow); dimR.enabled = dimNow < 0.999f; Cover(dimR, cam); }
        if (flashR != null) { flashR.color = new Color(0.85f, 0.88f, 1f, flashNow); flashR.enabled = flashNow > 0.001f; Cover(flashR, cam); }
        // 컷 전환: 원작 컷 사이의 흐린 회색 한두 프레임 (카메라가 휙 넘어가는 느낌)
        if (whipR != null) { whipR.color = new Color(0.42f, 0.41f, 0.40f, Mathf.Min(1, whipNow)); whipR.enabled = whipNow > 0.001f; Cover(whipR, cam); }

        for (int i = ghosts.Count - 1; i >= 0; i--)
        {
            var g = ghosts[i];
            if (g == null) { ghosts.RemoveAt(i); continue; }
            var c = g.color; c.a -= dt * fadeRate[i];
            if (c.a <= 0) { UnityEngine.Object.Destroy(g.gameObject); ghosts.RemoveAt(i); fadeRate.RemoveAt(i); continue; }
            g.color = c;
        }
    }
    static int lastFrame = -1;
    static readonly List<float> fadeRate = new();

    // 화면을 덮는 판: 카메라 앞에 두고 시야보다 크게
    static void Cover(SpriteRenderer r, Camera cam)
    {
        if (!r.enabled || cam == null) return;
        var t = r.transform;
        float d = cam.orthographic ? 10f : Mathf.Max(cam.nearClipPlane * 4f, 3f);
        t.position = cam.transform.position + cam.transform.forward * d;
        t.rotation = cam.transform.rotation;
        float h = cam.orthographic ? cam.orthographicSize * 2f : 2f * d * Mathf.Tan(cam.fieldOfView * 0.5f * Mathf.Deg2Rad);
        t.localScale = new Vector3(h * cam.aspect * 1.3f, h * 1.3f, 1);
    }

    static Sprite White()
    {
        if (white != null) return white;
        var tex = new Texture2D(4, 4, TextureFormat.RGBA32, false);
        var px = new Color32[16];
        for (int i = 0; i < 16; i++) px[i] = new Color32(255, 255, 255, 255);
        tex.SetPixels32(px); tex.Apply();
        white = Sprite.Create(tex, new Rect(0, 0, 4, 4), new Vector2(0.5f, 0.5f), 4);
        white.hideFlags = HideFlags.DontUnloadUnusedAsset;
        tex.hideFlags = HideFlags.DontUnloadUnusedAsset;
        return white;
    }

    static void EnsureOverlays(SpriteRenderer chr, Config cfg)
    {
        if (dimR == null)
        {
            // 캐릭터와 같은 정렬 레이어의 맨 뒤 = 맵 위, 캐릭터·이펙트 아래
            dimR = MakeQuad("MotionsFlair.Dim", chr);
            dimR.sortingLayerID = chr.sortingLayerID;
            dimR.sortingOrder = cfg.DimOrder;
            Plugin.Logger.LogInfo($"flair: dim on layer '{SortingLayer.IDToName(chr.sortingLayerID)}' order {cfg.DimOrder} (character order {chr.sortingOrder})");
        }
        if (flashR == null)
        {
            flashR = MakeQuad("MotionsFlair.Flash", chr);
            var layers = SortingLayer.layers;
            flashR.sortingLayerID = layers[layers.Length - 1].id;   // 가장 앞 레이어
            flashR.sortingOrder = 32000;
        }
        if (whipR == null)
        {
            whipR = MakeQuad("MotionsFlair.Whip", chr);
            var layers = SortingLayer.layers;
            whipR.sortingLayerID = layers[layers.Length - 1].id;
            whipR.sortingOrder = 31999;
        }
    }

    static SpriteRenderer MakeQuad(string name, SpriteRenderer like)
    {
        var go = new GameObject(name);
        var r = go.AddComponent<SpriteRenderer>();
        r.sprite = White();
        r.sharedMaterial = like.sharedMaterial;
        r.enabled = false;
        return r;
    }

    // ---------- 외곽광: 그림 모양만 딴 흰 실루엣을 살짝 크게 뒤에 깐다 ----------

    static void StepGlow(State st, SpriteRenderer sand, Config cfg)
    {
        if (st.Glow == null)
        {
            var go = new GameObject("MotionsFlair.Glow");
            go.transform.SetParent(sand.transform, false);
            st.Glow = go.AddComponent<SpriteRenderer>();
            st.Glow.sharedMaterial = sand.sharedMaterial;
        }
        var g = st.Glow;
        g.enabled = true;
        g.sprite = Silhouette(sand.sprite);
        g.flipX = sand.flipX;
        g.sortingLayerID = sand.sortingLayerID;
        g.sortingOrder = sand.sortingOrder - 1;
        g.transform.localScale = new Vector3(1 + cfg.GlowWidth, 1 + cfg.GlowWidth * 0.6f, 1);
        // 발밑 기준으로 커지면 위만 두꺼워지므로 살짝 내린다
        g.transform.localPosition = new Vector3(0, -0.01f, 0.01f);
        var c = cfg.GlowColor; c.a = cfg.GlowAlpha * Mathf.Lerp(1.4f, 1f, dimNow);
        g.color = c;
    }

    static Sprite Silhouette(Sprite s)
    {
        if (s == null) return null;
        if (silhouettes.TryGetValue(s.Pointer, out var cached) && cached != null) return cached;
        var src = s.texture;
        Sprite made = null;
        try
        {
            var r = s.textureRect;
            var px = src.GetPixels32(0);
            int w = src.width;
            int rw = (int)r.width, rh = (int)r.height, rx = (int)r.x, ry = (int)r.y;
            var outPx = new Color32[rw * rh];
            for (int y = 0; y < rh; y++)
                for (int x = 0; x < rw; x++)
                    outPx[y * rw + x] = new Color32(255, 255, 255, px[(ry + y) * w + rx + x].a);
            var tex = new Texture2D(rw, rh, TextureFormat.RGBA32, false);
            tex.SetPixels32(outPx); tex.Apply();
            tex.hideFlags = HideFlags.DontUnloadUnusedAsset;
            var piv = new Vector2(s.pivot.x / rw, s.pivot.y / rh);
            made = Sprite.Create(tex, new Rect(0, 0, rw, rh), piv, s.pixelsPerUnit);
            made.hideFlags = HideFlags.DontUnloadUnusedAsset;
        }
        catch (Exception e)
        {
            Plugin.Logger.LogWarning($"flair: 외곽광용 그림을 못 만듦(읽기 불가 텍스처?): {e.Message}");
        }
        silhouettes[s.Pointer] = made;
        return made;
    }

    // ---------- 잔상: 빠르게 움직이면 지금 그림을 복사해 남기고 서서히 지운다 ----------

    static void StepGhosts(State st, SpriteRenderer sand, Config cfg, float dt)
    {
        var p = sand.transform.position;
        float v = st.HasPos && Time.deltaTime > 0 ? (p - st.LastPos).magnitude / Time.deltaTime : 0;
        st.LastPos = p; st.HasPos = true;
        st.GhostWait -= dt;
        if (v < cfg.GhostSpeed || st.GhostWait > 0 || sand.sprite == null) return;
        st.GhostWait = cfg.GhostEvery;

        var go = new GameObject("MotionsFlair.Ghost");
        go.transform.position = p;
        go.transform.rotation = sand.transform.rotation;
        go.transform.localScale = sand.transform.lossyScale;
        var g = go.AddComponent<SpriteRenderer>();
        g.sprite = sand.sprite;
        g.flipX = sand.flipX;
        g.sharedMaterial = sand.sharedMaterial;
        g.sortingLayerID = sand.sortingLayerID;
        g.sortingOrder = sand.sortingOrder - 2;
        var c = cfg.GhostColor; c.a = cfg.GhostAlpha;
        g.color = c;
        ghosts.Add(g);
        fadeRate.Add(cfg.GhostAlpha / Mathf.Max(0.05f, cfg.GhostFade));
    }

    // ---------- 무기에 붙는 소품 ----------

    // 그림(Sprite) → 어느 모션 폴더의 몇 번째 프레임인지. Motions 가 읽어 둔 그림을 한 번 훑어 만든다
    static readonly Dictionary<IntPtr, (string folder, SpriteMotion motion, int index)> frameOf = new();
    static float indexedAt = -10;

    // Motions 는 전투마다 그림을 새로 읽으므로(그림 객체가 바뀜), 모르는 그림이 나오면 다시 훑는다 (1초에 한 번까지)
    static void IndexFrames(string appearanceID)
    {
        if (Time.realtimeSinceStartup - indexedAt < 1) return;
        indexedAt = Time.realtimeSinceStartup;
        frameOf.Clear();
        foreach (var kv in MotionData.SpriteMotions)
        {
            if (kv.Key.AppearanceID != appearanceID || kv.Value?.Sprites == null) continue;
            var folder = kv.Key.Motion.ToString() + (kv.Key.Index > 0 ? "_" + kv.Key.Index : "");
            for (int i = 0; i < kv.Value.Sprites.Length; i++)
                if (kv.Value.Sprites[i] != null) frameOf[kv.Value.Sprites[i].Pointer] = (folder, kv.Value, i);
        }
    }

    static bool MotionMatches(string want, string folder)
    {
        if (want == null) return true;
        if (string.Equals(want, folder, StringComparison.OrdinalIgnoreCase)) return true;
        var (name, _) = SpriteMotionSpec.ParseFolderName(folder);
        return string.Equals(want, name, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>프레임 i 의 무기 두 점(그림 픽셀). 찍은 프레임이 아니면 앞뒤 찍힌 프레임 사이(gap 이하)만 채운다</summary>
    static bool PointsAt(Weapon w, SpriteMotion m, int i, out Vector2 a, out Vector2 b)
    {
        a = b = default;
        var name = m.Sprites[i].name;
        if (w.Off.Contains(name)) return false;
        if (w.Keys.TryGetValue(name, out var own)) { a = own.a; b = own.b; return true; }
        int lo = -1, hi = -1;
        for (int j = i - 1; j >= 0; j--) if (w.Keys.ContainsKey(m.Sprites[j].name)) { lo = j; break; }
        for (int j = i + 1; j < m.Sprites.Length; j++) if (w.Keys.ContainsKey(m.Sprites[j].name)) { hi = j; break; }
        if (lo < 0 || hi < 0 || hi - lo > w.Gap + 1) return false;
        var A = w.Keys[m.Sprites[lo].name];
        var B = w.Keys[m.Sprites[hi].name];
        float k = (i - lo) / (float)(hi - lo);
        a = Vector2.Lerp(A.a, B.a, k); b = Vector2.Lerp(A.b, B.b, k);
        return true;
    }

    /// <summary>그림 픽셀(왼쪽 위 0,0) → 월드 좌표. 뒤집기(flipX)·캐릭터 크기·회전 모두 반영</summary>
    static Vector3 PixelToWorld(SpriteRenderer r, Vector2 px)
    {
        var s = r.sprite;
        float ppu = s.pixelsPerUnit;
        var local = new Vector3((px.x - s.pivot.x) / ppu, (s.rect.height - px.y - s.pivot.y) / ppu, 0);
        if (r.flipX) local.x = -local.x;
        if (r.flipY) local.y = -local.y;
        return r.transform.TransformPoint(local);
    }

    static void StepAttach(State st, SidecarSyncBehavior sync, Config cfg, string appearanceID, string motion, double frac)
    {
        var sand = sync.SandboxRenderer;
        (string folder, SpriteMotion motion, int index) fr = default;
        bool known = sand.sprite != null && frameOf.TryGetValue(sand.sprite.Pointer, out fr);
        if (!known && sand.sprite != null)
        {
            IndexFrames(appearanceID);
            known = frameOf.TryGetValue(sand.sprite.Pointer, out fr);
        }
        Weapon w = null;
        if (known) cfg.Weapons.TryGetValue(fr.folder, out w);

        foreach (var at in cfg.Attaches)
        {
            st.Attached.TryGetValue(at, out var live);
            bool show = w != null && MotionMatches(at.Motion, fr.folder)
                && (at.Coin < 0 || at.Coin == sync.CurrentCoin) && frac >= at.At;
            if (show && at.Dur > 0)
            {
                if (!st.ShownAt.TryGetValue(at, out var t0)) st.ShownAt[at] = t0 = Time.time;
                show = Time.time - t0 <= at.Dur;
            }
            Vector2 pa = default, pb = default;
            if (show) show = PointsAt(w, fr.motion, fr.index, out pa, out pb);
            if (!show) { if (live != null) Hide(live); continue; }

            if (live == null || live.Go == null) st.Attached[at] = live = Build(at, cfg, appearanceID, sand);
            if (live?.Go == null) continue;

            var A = PixelToWorld(sand, pa);
            var B = PixelToWorld(sand, pb);
            var dir = B - A;
            var u = dir.sqrMagnitude > 1e-8f ? dir.normalized : Vector3.right;
            var v = new Vector3(-u.y, u.x, 0);
            var t = live.Go.transform;
            t.position = Vector3.Lerp(A, B, at.Along) + u * at.Offset.x + v * at.Offset.y;
            float ang = (at.Align ? Mathf.Atan2(u.y, u.x) * Mathf.Rad2Deg : 0) + at.Rotate * (sand.flipX ? -1 : 1);
            t.rotation = Quaternion.Euler(0, 0, ang);
            if (!live.Shown)
            {
                if (logged.Add(at)) Plugin.Logger.LogInfo($"flair: t{Time.realtimeSinceStartup:0.00} attach {at.Prop.folder ?? at.Sprite ?? at.Prop.prefab} 표시 — {fr.folder} {fr.motion.Sprites[fr.index].name} 위치 {t.position} 무기 {A}→{B} 캐릭터 {sand.transform.position} 크기 {sand.transform.lossyScale} 레이어 {SortingLayer.IDToName(sand.sortingLayerID)}/{sand.sortingOrder} 오브젝트층 {sand.gameObject.layer} 소품 {live.Go.transform.lossyScale}");
                live.Shown = true; live.Age = 0; live.Frame = -1;
                live.Go.SetActive(true);
                PropLoader.ActivatePrefab(live.Go, at.Prop);
            }
            live.Age += Time.deltaTime;
            if (live.Art != null) PropLoader.Advance(live.Art, live.Renderer, live.Age, ref live.Frame);
        }
    }

    static readonly HashSet<Attach> logged = new();

    static void Hide(AttachLive live)
    {
        if (live.Go != null && live.Shown) live.Go.SetActive(false);
        live.Shown = false;
    }

    static AttachLive Build(Attach at, Config cfg, string appearanceID, SpriteRenderer sand)
    {
        var live = new AttachLive();
        try
        {
            if (at.Sprite != null)
            {
                // ppu 를 안 정하면 캐릭터 그림과 같은 픽셀 크기 (그림 1px = 캐릭터 그림 1px)
                float ppu = at.Ppu > 0 ? at.Ppu : sand.sprite.pixelsPerUnit / Mathf.Max(0.01f, Mathf.Abs(sand.transform.lossyScale.x));
                var sp = LoadSprite(Path.Combine(cfg.Dir, at.Sprite), ppu);
                if (sp == null) return live;
                live.Go = new GameObject("MotionsFlair.Attach");
                live.Renderer = live.Go.AddComponent<SpriteRenderer>();
                live.Renderer.sprite = sp;
                live.Go.transform.localScale = Vector3.one * (float)at.Prop.scale;
                PropLoader.ApplySorting(live.Go, at.Prop);
            }
            else
            {
                if (at.Prop.folder != null)
                {
                    var key = appearanceID + "/" + at.Prop.folder;
                    if (!MotionData.PropArt.ContainsKey(key))
                    {
                        var art = SpriteMotionLoader.Build(Path.Combine(cfg.Dir, at.Prop.folder), "attach " + at.Prop.folder);
                        if (art == null) return live;
                        MotionData.PropArt[key] = art;
                    }
                }
                live.Go = PropLoader.Build(appearanceID, at.Prop, null, Vector3.zero, out live.Art, out live.Renderer);
            }
            if (live.Go != null)
            {
                // 레이어·순서를 안 정했으면 캐릭터 그림 바로 앞. 그림 소품은 캐릭터와 같은 재질로 그린다
                foreach (var r in live.Go.GetComponentsInChildren<Renderer>(true))
                {
                    if (string.IsNullOrEmpty(at.Prop.layer)) r.sortingLayerID = sand.sortingLayerID;
                    if (at.Prop.order == 0) r.sortingOrder = sand.sortingOrder + 1;
                }
                if (live.Renderer != null) live.Renderer.sharedMaterial = sand.sharedMaterial;
                // 전투 카메라는 캐릭터 레이어만 그린다 — 새 오브젝트는 Default(0) 라서 안 보였다
                foreach (var tr in live.Go.GetComponentsInChildren<Transform>(true)) tr.gameObject.layer = sand.gameObject.layer;
                live.Go.SetActive(false);
            }
        }
        catch (Exception e) { Plugin.Logger.LogError($"flair: attach 만들기 실패: {e.Message}"); }
        return live;
    }

    static readonly Dictionary<string, Sprite> sprites = new();

    static Sprite LoadSprite(string file, float ppu)
    {
        if (sprites.TryGetValue(file + "@" + ppu, out var cached)) return cached;
        Sprite sp = null;
        if (!File.Exists(file)) Plugin.Logger.LogError($"flair: attach 그림 없음: {file}");
        else
        {
            var tex = Lethe.Patches.PngDecoder.Load(File.ReadAllBytes(file));
            tex.hideFlags = HideFlags.DontUnloadUnusedAsset;
            sp = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0.5f), ppu);
            sp.hideFlags = HideFlags.DontUnloadUnusedAsset;
        }
        sprites[file + "@" + ppu] = sp;
        return sp;
    }
}
