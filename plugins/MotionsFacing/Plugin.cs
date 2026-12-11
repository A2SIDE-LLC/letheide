// Motions 의 그림 모션이 게임의 좌우 뒤집기를 따라가게 하는 작은 플러그인.
// Motions 는 캐릭터 옆에 따로 SpriteRenderer 를 붙여 프레임을 그리는데, 게임은 원래 렌더러 쪽만
// 뒤집기 때문에 적이 반대편에 있어도 그림이 늘 오른쪽을 본다. 매 프레임 원래 렌더러의 방향을 읽어 맞춘다.
using BepInEx;
using BepInEx.Unity.IL2CPP;
using HarmonyLib;
using Motions;
using UnityEngine;

namespace MotionsFacing;

[BepInPlugin("letheide.MotionsFacing", "MotionsFacing", "1.0.0")]
[BepInDependency("Limi.Motions")]
public class Plugin : BasePlugin
{
    internal static BepInEx.Logging.ManualLogSource Logger;

    public override void Load()
    {
        Logger = Log;
        new Harmony("letheide.MotionsFacing").PatchAll(typeof(Plugin));
        Log.LogInfo("MotionsFacing loaded");
    }

    private static readonly System.Collections.Generic.Dictionary<System.IntPtr, float> lastFacing = new();

    [HarmonyPatch(typeof(SidecarSyncBehavior), "Update")]
    [HarmonyPostfix]
    private static void AfterUpdate(SidecarSyncBehavior __instance)
    {
        var orig = __instance.OriginalRenderer;
        var sand = __instance.SandboxRenderer;
        if (!__instance.IsModdedSkillActive || orig == null || sand == null) return;
        float o = Facing(orig.transform, orig.flipX);
        sand.flipX = o != Facing(sand.transform, false);
        // 게임이 원래 그림을 어떻게 돌리는지 확인용: 방향 값이 바뀔 때만 남긴다
        if (!lastFacing.TryGetValue(__instance.Pointer, out var prev) || prev != o)
        {
            lastFacing[__instance.Pointer] = o;
            var rt = sand.transform.parent;
            Logger.LogInfo($"{__instance.Appearance?.charInfo?.appearanceID} {__instance.CurrentMotion} flipX={sand.flipX} " +
                $"orig(scale={orig.transform.lossyScale.x:F2} right={orig.transform.right.x:F2} flip={orig.flipX}) " +
                $"root(scale={rt.lossyScale.x:F2} right={rt.right.x:F2})");
        }
    }

    // +1 = 그림이 월드 오른쪽을 봄, -1 = 거울상 (flipX·음수 스케일·Y 180도 회전 모두 반영)
    private static float Facing(Transform t, bool flipX)
    {
        float s = Mathf.Sign(t.lossyScale.x) * Mathf.Sign(t.right.x);
        return flipX ? -s : s;
    }
}
