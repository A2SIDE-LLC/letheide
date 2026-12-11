// 적 초상화: Lethe 는 인격 초상화(profile_)만 바꿔 준다. custom_sprites/enemyportrait_<sdPortrait 또는 ID>.png 가 있으면
// 적 초상화도 그 그림으로 준다 (이벤트가 끝나 게임에서 빠진 적 초상화를 되살릴 때). 그림이 없으면 원래대로.
using System;
using HarmonyLib;
using UnityEngine;

namespace LetheHotEnums;

static class EnemyPortraits
{
    public static void Patch(Harmony h)
    {
        var t = typeof(UnitStaticData);
        h.Patch(AccessTools.Method(t, "GetPortraitSprite", Type.EmptyTypes), prefix: new HarmonyMethod(typeof(EnemyPortraits), nameof(Sync)));
        h.Patch(AccessTools.Method(t, "GetThumbnailSprite", Type.EmptyTypes), prefix: new HarmonyMethod(typeof(EnemyPortraits), nameof(Sync)));
        h.Patch(AccessTools.Method(t, "GetProfileSprite", new[] { typeof(bool) }), prefix: new HarmonyMethod(typeof(EnemyPortraits), nameof(Sync)));
        h.Patch(AccessTools.Method(t, "GetPortraitSpriteAsync"), prefix: new HarmonyMethod(typeof(EnemyPortraits), nameof(Async)));
    }

    static Sprite Find(UnitStaticData d)
    {
        if (d == null) return null;
        var key = d.SdPortrait;
        if (string.IsNullOrEmpty(key) || key == "0") key = d.ID.ToString();
        return Lethe.Patches.Texture.LoadSpriteFromFile("enemyportrait_" + key);
    }

    static bool Sync(UnitStaticData __instance, ref Sprite __result)
    {
        try
        {
            var s = Find(__instance);
            if (s == null) return true;
            __result = s;
            return false;
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"적 초상화 찾기 실패: {e.Message}");
            return true;
        }
    }

    static bool Async(UnitStaticData __instance, Il2CppSystem.Action<Sprite> onLoadAsset)
    {
        try
        {
            var s = Find(__instance);
            if (s == null) return true;
            onLoadAsset?.Invoke(s);
            return false;
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"적 초상화 찾기 실패: {e.Message}");
            return true;
        }
    }
}
