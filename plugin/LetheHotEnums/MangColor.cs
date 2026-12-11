// 망(望) 색 바꾸기: 원작 망은 외형 프리팹 안의 Fx_BaseFx_Mang (MangEffect_0..4 아래 Mang_F·Mang_B 스프라이트와 파티클)이고
// 색은 주황 (1, 0.62, 0.25) 으로 박혀 있다. 모드의 custom_mang/*.json 에 적은 색으로 바꿔 칠한다.
//   { "colors": [ { "unit": 10150, "color": "#b9a4ff" },
//                 { "appearance": "400012_VergiliusAppearance", "color": "#7fd0ff" } ] }
// 유닛(인격·적) ID 가 먼저, 없으면 외형 ID. 스킬이 망을 켤 때(OnSkillStart) 칠하므로 8 키 새로고침 뒤 다음 스킬부터 바로 바뀐다.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using HarmonyLib;
using Lethe.Utils;
using UnityEngine;

namespace LetheHotEnums;

static class MangColor
{
    static Dictionary<int, Color> byUnit = new();
    static Dictionary<string, Color> byAppearance = new(StringComparer.OrdinalIgnoreCase);
    static bool loaded;

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(CharacterAppearanceMangController), nameof(CharacterAppearanceMangController.OnSkillStart)),
            postfix: new HarmonyMethod(typeof(MangColor), nameof(AfterSkillStart)));
    }

    /// 모드 폴더를 다시 읽는다 (게임 시작 · 8 키 새로고침 때)
    public static void Reload()
    {
        var u = new Dictionary<int, Color>();
        var a = new Dictionary<string, Color>(StringComparer.OrdinalIgnoreCase);
        foreach (string path in ModManager.GetPathFilesByName("custom_mang"))
        {
            if (!path.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) continue;
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(path), new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
                if (!doc.RootElement.TryGetProperty("colors", out var list)) continue;
                foreach (var e in list.EnumerateArray())
                {
                    if (!e.TryGetProperty("color", out var cs) || !ColorUtility.TryParseHtmlString(cs.GetString(), out var c))
                    {
                        Plugin.L.LogWarning($"[망 색] {Path.GetFileName(path)}: color 가 #rrggbb 형식이 아니에요");
                        continue;
                    }
                    if (e.TryGetProperty("unit", out var id) && id.TryGetInt32(out var n)) u[n] = c;
                    else if (e.TryGetProperty("appearance", out var ap) && !string.IsNullOrEmpty(ap.GetString())) a[ap.GetString()] = c;
                }
            }
            catch (Exception ex)
            {
                Plugin.L.LogWarning($"[망 색] {Path.GetFileName(path)} 을 읽지 못했어요: {ex.Message}");
            }
        }
        byUnit = u;
        byAppearance = a;
        loaded = true;
        if (u.Count + a.Count > 0) Plugin.L.LogInfo($"[망 색] 유닛 {u.Count}개 · 외형 {a.Count}개");
    }

    static void AfterSkillStart(CharacterAppearanceMangController __instance)
    {
        try
        {
            if (!loaded) Reload();
            if (byUnit.Count + byAppearance.Count == 0) return;
            var unit = __instance.Appearance?._battleUnitView?._unitModel;
            if (unit == null) return;
            if (!byUnit.TryGetValue(unit.GetOriginUnitID(), out var color) && !byAppearance.TryGetValue(unit.GetAppearanceID() ?? "", out color)) return;
            foreach (var ctl in __instance.mangControllers)
            {
                if (ctl == null) continue;
                foreach (var go in ctl.mangList)
                {
                    if (go == null) continue;
                    foreach (var sr in go.GetComponentsInChildren<SpriteRenderer>(true))
                        sr.color = new Color(color.r, color.g, color.b, sr.color.a);
                    foreach (var ps in go.GetComponentsInChildren<ParticleSystem>(true))
                    {
                        var main = ps.main;
                        main.startColor = new ParticleSystem.MinMaxGradient(new Color(color.r, color.g, color.b, 1f));
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Plugin.L.LogWarning($"[망 색] 칠하지 못했어요: {ex.Message}");
        }
    }
}
