// 커스텀 스토리(custom_stories)의 목소리: effect.json 줄의 "voice" 칸은 원작 스토리 기능(StorySoundController.CallVoice)으로 가서
// event:/Voice/<코드> 를 튼다. 두 가지 방식을 쓴다.
//   1) 원작 음성 바꿔치기: custom_sounds/Voice/<원작 코드>.wav — 모드에 그 파일이 있으면 여기서 직접 튼다 (아래 설명)
//   2) 내 음성: "voice": "custom:<이름>" — 모드 custom_sounds/Audio.json 에 등록한 이름을 Lethe CustomAudio 로 튼다.
// Audio.json 소리는 Lethe 가 전투에 들어갈 때만 읽고 로비에서 내리므로, 스토리에서 처음 부를 때 다시 읽는다.
using System;
using System.IO;
using System.Linq;
using HarmonyLib;
using Lethe.Patches;
using Lethe.Sounds;
using Lethe.Utils;
using StorySystem;

namespace LetheHotEnums;

static class StoryVoice
{
    const string Prefix = "custom:";

    public static void Patch(Harmony h)
    {
        var t = typeof(StorySoundController);
        h.Patch(AccessTools.Method(t, nameof(StorySoundController.CallVoice)), prefix: new HarmonyMethod(typeof(StoryVoice), nameof(BeforeCallVoice)));
        // CallAllVoice 는 Nullable<float> 인자 때문에 Il2CppInterop 트램펄린이 터진다 (스토리 줄마다 NullReferenceException) — 건드리지 않는다.
        // CallAllVoice 가 코드마다 CallVoice 를 부르므로 거기서 잡힌다.
    }

    static bool BeforeCallVoice(string code, ref bool __result)
    {
        if (Mine(code))
        {
            __result = Play(code);
            return false;
        }
        // 원작 음성 바꿔치기: 스토리 음성은 그 스토리의 소리 묶음(bank)에만 있어서, 커스텀 스토리에선 바꿔칠 원작 이벤트가 아예 안 만들어진다.
        // 그래서 모드에 custom_sounds/Voice/<코드>.wav 가 있으면 새 방식(CustomAudio)으로 읽어 여기서 직접 튼다.
        // (옛 방식 SoundInstance 로 틀면 소리 종류가 Unknown 으로 잡혀 들리지 않았다 — 10-29 녹음으로 확인)
        if (string.IsNullOrWhiteSpace(code)) return true;
        var file = ReplacementFile(code.Trim());
        if (file == null) return true;
        try
        {
            var id = "letheide-replace:" + code.Trim();
            if (!CustomAudio.Sounds.ContainsKey(id)) CustomAudio.LoadSound(id, file, false, 1f, SoundType.Voice);
            StopVoices();
            CustomAudio.Play(id);
            Plugin.L.LogInfo($"[스토리 목소리] 바꿔치기 {code}");
            __result = true;
            return false;
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[스토리 목소리] 바꿔치기 {code} 실패: {e.Message}");
            return true;
        }
    }

    static string ReplacementFile(string code)
    {
        foreach (var dir in ModManager.GetPathFilesByName("custom_sounds"))
        {
            var f = Path.Combine(dir, "Voice", code + ".wav");
            if (Directory.Exists(dir) && File.Exists(f)) return f;
        }
        return null;
    }

    static void StopVoices()
    {
        for (var i = CustomAudio.ActiveChannels.Count - 1; i >= 0; i--)
        {
            var a = CustomAudio.ActiveChannels[i];
            if (a.audio?.soundType != SoundType.Voice) continue;
            a.channel.stop();
            CustomAudio.ActiveChannels.RemoveAt(i);
        }
    }

    static bool Mine(string code) => code != null && code.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase);

    static bool Play(string code)
    {
        var name = code.Substring(Prefix.Length).Trim();
        try
        {
            if (!CustomAudio.Sounds.ContainsKey(name)) CSound.ReloadAll();
            if (!CustomAudio.Sounds.ContainsKey(name))
            {
                Plugin.L.LogWarning($"[스토리 목소리] '{name}' 이 Audio.json 에 없어요");
                return false;
            }
            StopVoices(); // 앞 줄 목소리가 아직 나오고 있으면 끊는다 (원작 스토리처럼)
            CustomAudio.Play(name);
            Plugin.L.LogInfo($"[스토리 목소리] {name}");
            return true;
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[스토리 목소리] {name} 재생 실패: {e.Message}");
            return false;
        }
    }
}
