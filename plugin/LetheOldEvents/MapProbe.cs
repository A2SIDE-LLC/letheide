// 임시 진단: 게임이 이벤트 지도를 열고 돌아올 때 어떤 함수를 어떤 값으로 부르는지 남긴다 (이야기 끝 → 지도 복귀 고치기용)
using System;
using System.Linq;
using System.Reflection;
using HarmonyLib;
using MainUI;

namespace LetheOldEvents;

static class MapProbe
{
    public static void Patch(Harmony h)
    {
        var targets = AccessTools.GetDeclaredMethods(typeof(UIController)).Where(m => m.Name == "ReturnStageMap" || m.Name == "OnExitNormalBattleByStageType" || m.Name == "UpdateUIOfStageUIPresenter")
            .Concat(AccessTools.GetDeclaredMethods(typeof(StageUIPresenter)).Where(m => m.Name is "SetPhase" or "ReturnStageMap" or "SetChapterSelectionPhase" or "CloseStageMapUIPanel"))
            .Concat(AccessTools.GetDeclaredMethods(typeof(StageMapUIPanel)).Where(m => m.Name is "SetDataOpen" or "SetMap"))
            .Concat(AccessTools.GetDeclaredMethods(typeof(GlobalGameManager)).Where(m => m.Name is "EnterStoryScenario" or "LoadUserDataAndSetScene" or "LoadMainScenePhase"));
        foreach (var m in targets)
        {
            try { h.Patch(m, prefix: new HarmonyMethod(typeof(MapProbe), nameof(Log))); }
            catch (Exception e) { Plugin.L.LogInfo($"[지도 진단] {m.DeclaringType.Name}.{m.Name} 못 붙임: {e.Message}"); }
        }
    }

    static void Log(MethodBase __originalMethod, object[] __args)
    {
        try
        {
            var ps = __originalMethod.GetParameters();
            var a = string.Join(", ", ps.Select((p, i) => $"{p.Name}={Fmt(i < __args.Length ? __args[i] : null)}"));
            Plugin.L.LogInfo($"[지도 진단] {__originalMethod.DeclaringType.Name}.{__originalMethod.Name}({a})");
        }
        catch { }
    }

    static string Fmt(object o) => o switch { null => "null", Delegate => "(콜백)", Il2CppSystem.Object io => io.ToString(), _ => o.ToString() };
}
