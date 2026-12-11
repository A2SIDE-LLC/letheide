// 이벤트가 끝난 빌드에선 PatternScript_1288.Init(최후의 기사)이 부모 Init 을 부르지 않아
// 보스와 패턴이 연결되지 않고(_abnormality == null) InitPattern 에서 터진다 → 부모 것을 직접 부른다.
using System;
using System.Reflection;
using HarmonyLib;

namespace LetheHotEnums;

static class PatternProbe
{
    public static void Patch(Harmony h)
    {
        var i1288 = AccessTools.Method(typeof(PatternScript_1288), "Init", new[] { typeof(BattleUnitModel), typeof(string) });
        if (i1288 != null) h.Patch(i1288, postfix: new HarmonyMethod(typeof(PatternProbe), nameof(FixInit)));
    }

    static unsafe void FixInit(PatternScript_Abnormality __instance, BattleUnitModel model, string name)
    {
        try
        {
            if (__instance._abnormality != null || model == null) return;
            var f = typeof(PatternScript_Abnormality).GetField("NativeMethodInfoPtr_Init_Public_Virtual_Void_BattleUnitModel_String_0",
                BindingFlags.NonPublic | BindingFlags.Static);
            if (f == null) { Plugin.L.LogWarning("[보스 패턴] 부모 Init 포인터를 못 찾았어요"); return; }
            var args = stackalloc IntPtr[2];
            args[0] = Il2CppInterop.Runtime.IL2CPP.Il2CppObjectBaseToPtr(model);
            args[1] = Il2CppInterop.Runtime.IL2CPP.ManagedStringToIl2Cpp(name);
            IntPtr exc = IntPtr.Zero;
            Il2CppInterop.Runtime.IL2CPP.il2cpp_runtime_invoke((IntPtr)f.GetValue(null),
                Il2CppInterop.Runtime.IL2CPP.Il2CppObjectBaseToPtrNotNull(__instance), (void**)args, ref exc);
            Il2CppInterop.Runtime.Il2CppException.RaiseExceptionIfNecessary(exc);
            Plugin.L.LogInfo($"[보스 패턴] {__instance.GetIl2CppType().Name}: 부모 Init 을 대신 불렀어요");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[보스 패턴] 부모 Init 대신 부르기 실패: {e}");
        }
    }
}
