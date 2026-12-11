// custom_maps: Lethe(Lethe.Patches.Maps)는 맵 목록(mapPresets)을 로비 화면이 처음 열릴 때만 만든다.
// 그래서 게임을 켠 뒤에 넣은 맵은 "Did not find map !custom_… in dictionary" 로 까맣게 나온다.
// 1) 8 키 새로고침 때 목록을 다시 만들고  2) 전투가 모르는 !custom_ 맵을 찾으면 그 자리에서 한 번 더 훑는다.
using System;
using System.Collections;
using HarmonyLib;

namespace LetheHotEnums;

static class CustomMaps
{
    static readonly System.Reflection.MethodInfo rebuild = AccessTools.Method(typeof(Lethe.Patches.Maps), "PostMainUILoad");
    static readonly System.Reflection.FieldInfo presets = AccessTools.Field(typeof(Lethe.Patches.Maps), "mapPresets");

    public static void Patch(Harmony h)
    {
        if (rebuild == null || presets == null) throw new Exception("Lethe 의 Maps 구조가 바뀌었어요");
        // Lethe 의 같은 자리 prefix 보다 먼저 돈다
        h.Patch(AccessTools.Method(typeof(BattleMapManager), "CreateBattleMapPreset"),
            prefix: new HarmonyMethod(typeof(CustomMaps), nameof(BeforeCreate)) { priority = Priority.First });
    }

    public static void Reload()
    {
        try
        {
            rebuild?.Invoke(null, null);
            Plugin.L.LogInfo($"custom_maps 맵 {Count()}개를 다시 읽었습니다");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"custom_maps 다시 읽기 실패: {e.Message}");
        }
    }

    static int Count() => presets?.GetValue(null) is ICollection c ? c.Count : -1;

    static void BeforeCreate(string mapName)
    {
        try
        {
            if (mapName == null || !mapName.StartsWith("!custom_")) return;
            if (presets.GetValue(null) is IDictionary d && d.Contains(mapName)) return;
            Plugin.L.LogInfo($"맵 {mapName} 이 목록에 없어서 custom_maps 를 다시 훑습니다");
            rebuild.Invoke(null, null);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"맵 다시 훑기 실패: {e.Message}");
        }
    }
}
