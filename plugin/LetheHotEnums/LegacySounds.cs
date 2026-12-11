// Lethe 옛 소리 방식(custom_sounds/<이벤트 경로>.wav 로 원작 소리 바꿔치기)의 등록을 고친다.
// Lethe 는 Audio.json 이 있는 모드면 custom_sounds 목록에 [폴더, Audio.json 파일] 을 같이 넣는데,
// CustomSoundManager.Initialize 는 그 둘을 다 폴더로 보고 Directory.CreateDirectory(Audio.json) 에서 터진다.
// 그러면 그 뒤 모드들의 바꿔치기가 하나도 등록되지 않는다 (새 방식과 옛 방식을 같이 쓰면 원작 음성 바꿔치기가 조용히 안 됨).
// 같은 일을 하되 폴더만 훑는 것으로 바꿔 끼운다.
using System;
using System.Collections.Generic;
using System.IO;
using HarmonyLib;
using Lethe;
using Lethe.Sounds;
using Lethe.Utils;

namespace LetheHotEnums;

static class LegacySounds
{
    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(CustomSoundManager), nameof(CustomSoundManager.Initialize)), prefix: new HarmonyMethod(typeof(LegacySounds), nameof(Initialize)));
    }

    static bool Initialize()
    {
        try
        {
            var set = (HashSet<string>)AccessTools.Field(typeof(CustomSoundManager), "RegisteredReplacements").GetValue(null)!;
            var reg = AccessTools.Method(typeof(CustomSoundManager), "RegisterSoundsFromDirectory");
            set.Clear();
            reg.Invoke(null, new object[] { Path.Combine(LetheMain.pluginPath.FullName, "Sound") });
            foreach (var p in ModManager.GetPathFilesByName("custom_sounds"))
                if (Directory.Exists(p)) reg.Invoke(null, new object[] { p }); // Audio.json 파일은 건너뛴다
            Plugin.L.LogInfo($"[옛 소리] 바꿔치기 {set.Count}개 등록");
            return false;
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[옛 소리] 고친 등록 실패, Lethe 원래 것으로: {e.Message}");
            return true;
        }
    }
}
