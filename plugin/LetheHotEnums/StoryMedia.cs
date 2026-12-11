// 커스텀 스토리에 내 그림·영상: 모드 custom_story_media/<이름>.png|mp4|webm 을 effect.json 에서 "!custom_<이름>" 으로 쓴다.
//   "cg": "!custom_<이름>:FadeIn"   — 원작 CG 칸과 같은 형식. 게임은 모르는 이름이면 빈 그림으로 CG 를 켜므로, 켠 직후 내 그림을 끼운다
//   "bg": "!custom_<이름>"          — 게임은 모르는 배경이면 아예 건너뛴다. 배경 설정 뒤에 배경 오브젝트에 직접 넣는다
//   "video": "!custom_<이름>"       — 게임 영상 창은 게임 안 영상만 튼다. 창은 그대로 쓰고 재생은 파일 주소로 직접, 끝나면 스토리를 넘긴다
// Lethe 는 스토리 그림·영상을 지원하지 않는다 (10-29 확인: SetCGData → StartEffect(sprite=null), BgModel.Get 안 불림, Video.SetDataOpen 만 불림)
using System;
using System.Collections.Generic;
using System.IO;
using HarmonyLib;
using Il2CppInterop.Runtime.InteropTypes.Arrays;
using Lethe;
using StorySystem;
using UnityEngine;
using UnityEngine.Video;

namespace LetheHotEnums;

static class StoryMedia
{
    const string Prefix = "!custom_";
    static readonly string[] Pics = { ".png" }; // Lethe 의 PngDecoder 로 읽는다 (게임의 ImageConversion.LoadImage 는 interop 에서 깨짐)
    static readonly string[] Vids = { ".mp4", ".webm" };

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(CGEffect), nameof(CGEffect.StartEffect), new[] { typeof(Sprite), typeof(StoryCGParameters) }), postfix: new HarmonyMethod(typeof(StoryMedia), nameof(AfterCG)));
        h.Patch(AccessTools.Method(typeof(StoryManager), nameof(StoryManager.SetBackground)), postfix: new HarmonyMethod(typeof(StoryMedia), nameof(AfterBackground)));
        h.Patch(AccessTools.Method(typeof(StoryVideoPlayerController), nameof(StoryVideoPlayerController.SetDataOpen)), prefix: new HarmonyMethod(typeof(StoryMedia), nameof(BeforeVideo)));
    }

    static bool Mine(string code) => code != null && code.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase);

    /// mods/*/custom_story_media/<이름>.<확장자> 중 처음 것 (꺼 둔 모드는 건너뜀)
    internal static string Find(string code, string[] exts)
    {
        var name = code.Substring(Prefix.Length).Trim();
        var mods = Path.Combine(Path.GetDirectoryName(LetheMain.EncounterConfig)!, "mods");
        if (!Directory.Exists(mods) || name.Length == 0) return null;
        foreach (var m in Directory.GetDirectories(mods))
        {
            var mn = Path.GetFileName(m);
            if (mn.StartsWith("DISABLED_") || mn.StartsWith("FULLDISABLED_")) continue;
            foreach (var e in exts)
            {
                var f = Path.Combine(m, "custom_story_media", name + e);
                if (File.Exists(f)) return f;
            }
        }
        return null;
    }

    static readonly Dictionary<string, (DateTime at, Sprite sp)> cache = new();

    static Sprite Load(string code)
    {
        var f = Find(code, Pics);
        if (f == null)
        {
            Plugin.L.LogWarning($"[스토리 그림] {code}: custom_story_media 에 그림이 없어요");
            return null;
        }
        var at = File.GetLastWriteTimeUtc(f);
        if (cache.TryGetValue(f, out var c) && c.at == at && c.sp != null) return c.sp;
        var tex = Lethe.Patches.PngDecoder.Load(File.ReadAllBytes(f));
        if (tex == null)
        {
            Plugin.L.LogWarning($"[스토리 그림] {f} 를 읽지 못했어요");
            return null;
        }
        tex.hideFlags = HideFlags.DontUnloadUnusedAsset;
        var sp = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0.5f), 100f);
        sp.hideFlags = HideFlags.DontUnloadUnusedAsset;
        sp.name = code;
        cache[f] = (at, sp);
        return sp;
    }

    // ── CG
    static void AfterCG(CGEffect __instance, StoryCGParameters parameters)
    {
        try
        {
            if (!Mine(parameters?.Code)) return;
            var sp = Load(parameters.Code);
            if (sp == null || __instance.img_cg == null) return;
            __instance.img_cg.sprite = sp;
            __instance.img_cg.enabled = true;
            Plugin.L.LogInfo($"[스토리 그림] CG {parameters.Code}");
        }
        catch (Exception e) { Plugin.L.LogWarning($"[스토리 그림] CG 실패: {e.Message}"); }
    }

    // ── 배경
    static void AfterBackground(Dialog dialog)
    {
        try
        {
            var bg = dialog?.BG;
            if (!Mine(bg)) return;
            var sp = Load(bg);
            if (sp == null) return;
            var model = new StoryBackgroundImages.Model(bg, new Il2CppReferenceArray<StoryBackgroundImages.SpriteModel>(new[] { new StoryBackgroundImages.SpriteModel(sp, 1f, 1f) }), 0f, 0.3f, StoryBackgroundImages.AnimationTypes.ON);
            var n = 0;
            foreach (var b in UnityEngine.Object.FindObjectsOfType<StoryBackgroundImages>())
            {
                if (!b.gameObject.activeInHierarchy) continue;
                b.SetBgImages(model, null);
                n++;
                break;
            }
            Plugin.L.LogInfo($"[스토리 그림] 배경 {bg} ({n}곳)");
        }
        catch (Exception e) { Plugin.L.LogWarning($"[스토리 그림] 배경 실패: {e}"); }
    }

    // ── 영상
    static StoryVideoPlayerController vcon;
    static DelegateEvent vclose;
    static float vstart = -1;

    static bool BeforeVideo(StoryVideoPlayerController __instance, string videoName, DelegateEvent openEvent, DelegateEvent closeEvent)
    {
        if (!Mine(videoName)) return true;
        try
        {
            var f = Find(videoName, Vids);
            if (f == null)
            {
                Plugin.L.LogWarning($"[스토리 영상] {videoName}: custom_story_media 에 영상이 없어요 — 건너뜀");
                closeEvent?.Invoke(); // 안 넘기면 스토리가 검은 화면에서 멈춘다
                return false;
            }
            __instance.gameObject.SetActive(true);
            if (__instance.canvasGroup_self != null) { __instance.canvasGroup_self.alpha = 1; __instance.canvasGroup_self.blocksRaycasts = true; }
            if (__instance.canvasGroup_front != null) __instance.canvasGroup_front.alpha = 0;
            var vp = __instance._videoPlayer;
            vp.source = VideoSource.Url;
            vp.url = f;
            vp.isLooping = false;
            vp.Play();
            openEvent?.Invoke();
            vcon = __instance;
            vclose = closeEvent;
            vstart = Time.realtimeSinceStartup;
            Plugin.L.LogInfo($"[스토리 영상] {videoName} ← {f}");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[스토리 영상] 실패: {e.Message}");
            closeEvent?.Invoke();
        }
        return false;
    }

    /// StoryPlay.Update 에서 부른다: 영상이 끝났거나(재생 시작 뒤 멈춤) 클릭·Esc 로 건너뛰면 닫고 스토리를 넘긴다
    internal static void Tick()
    {
        if (vcon == null) return;
        var vp = vcon._videoPlayer;
        var t = Time.realtimeSinceStartup - vstart;
        var done = t > 1.5f && (vp == null || (!vp.isPlaying && vp.isPrepared) || (!vp.isPlaying && t > 15f));
        var skip = t > 0.5f && (Input.GetMouseButtonDown(0) || Input.GetKeyDown(KeyCode.Escape));
        if (!done && !skip) return;
        try
        {
            vp?.Stop();
            if (vcon.canvasGroup_self != null) { vcon.canvasGroup_self.alpha = 0; vcon.canvasGroup_self.blocksRaycasts = false; }
            vcon.gameObject.SetActive(false);
            var c = vclose;
            vcon = null;
            vclose = null;
            c?.Invoke();
            Plugin.L.LogInfo(skip ? "[스토리 영상] 건너뜀" : "[스토리 영상] 끝");
        }
        catch (Exception e)
        {
            vcon = null;
            Plugin.L.LogWarning($"[스토리 영상] 닫기 실패: {e.Message}");
        }
    }
}
