// Lethe 는 custom_buffs · custom_unit_keywords · custom_panics · custom_sepira 의 이름을 게임이 켜질 때 한 번만 게임 목록(enum)에 넣는다.
// 8 키 새로고침은 모드 폴더를 다시 훑지만(ModManager.GenerateModData) 이름은 다시 넣지 않아서, 새 이름은 재시작이 필요했다.
// 이 플러그인은 GenerateModData 바로 뒤에 같은 일을 한 번 더 한다. Lethe 의 Build 는 이미 있는 이름을 건너뛰고,
// Il2CppInterop 의 InjectEnumValues 는 실행 중에도 필드 목록을 새로 만들고 이름 캐시를 비우므로 새 이름만 더해진다.
// 이름을 지우거나 바꾸는 것은 반영하지 않는다 (게임 안에서 이미 쓰고 있을 수 있어서) — 그건 여전히 재시작.
using System;
using System.Collections.Generic;
using BepInEx;
using BepInEx.Unity.IL2CPP;
using HarmonyLib;
using Il2CppInterop.Runtime;
using Il2CppInterop.Runtime.Injection;
using Lethe;
using Lethe.EnumInjections;
using Lethe.Utils;

namespace LetheHotEnums;

[BepInPlugin("LetheHotEnums", "Lethe Hot Enums", "0.13.2")]
[BepInDependency("Lethe")]
public class Plugin : BasePlugin
{
    internal static BepInEx.Logging.ManualLogSource L;

    // 실행 중에 새로 넣은 버프 이름 → 값 (게임이 이름표를 따로 캐시해 두었을 때 대신 답한다)
    static readonly Dictionary<string, int> hotBuffs = new(StringComparer.OrdinalIgnoreCase);

    public override void Load()
    {
        L = Log;
        var h = new Harmony("LetheHotEnums");
        h.Patch(AccessTools.Method(typeof(ModManager), "GenerateModData"), postfix: new HarmonyMethod(typeof(Plugin), nameof(AfterScan)));
        h.Patch(AccessTools.Method(typeof(BuffStaticData), nameof(BuffStaticData.GetKeyword)), postfix: new HarmonyMethod(typeof(Plugin), nameof(AfterGetKeyword)));
        try
        {
            MangColor.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"망 색 준비 실패: {e.Message}");
        }
        try
        {
            CustomMaps.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"맵 다시 읽기 준비 실패: {e.Message}");
        }
        try
        {
            PatternProbe.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"패턴 진단 준비 실패: {e.Message}");
        }
        try
        {
            EnemyPortraits.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"적 초상화 준비 실패: {e.Message}");
        }
        try
        {
            CustomSkins.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"!custom_ 모습 찾기 준비 실패: {e.Message}");
        }
        try
        {
            Timing.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"시간 재기 준비 실패 (새 이름 넣기는 그대로 됨): {e.Message}");
        }
        try
        {
            LegacySounds.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"옛 소리 등록 고치기 실패: {e.Message}");
        }
        try
        {
            StoryMedia.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"스토리 그림 준비 실패: {e.Message}");
        }
        try
        {
            StoryVoice.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"스토리 목소리 준비 실패: {e.Message}");
        }
        try
        {
            ClassInjector.RegisterTypeInIl2Cpp<LetheDanteAbility>();
            DanteAbilities.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"단테 능력 준비 실패: {e.Message}");
        }
        try
        {
            BattleEvents.Patch(h);
        }
        catch (Exception e)
        {
            L.LogWarning($"전투 이벤트 준비 실패: {e.Message}");
        }
        try
        {
            ClassInjector.RegisterTypeInIl2Cpp<StoryPlay>();
            AddComponent<StoryPlay>();
        }
        catch (Exception e)
        {
            L.LogWarning($"스토리 보기 준비 실패: {e.Message}");
        }
        try
        {
            TestRunner.Patch(h);
            ClassInjector.RegisterTypeInIl2Cpp<TestRunner>();
            AddComponent<TestRunner>();
        }
        catch (Exception e)
        {
            L.LogWarning($"자동 테스트 준비 실패: {e.Message}");
        }
        L.LogInfo("8 키 새로고침 때 새 버프 · 유닛 키워드 · 패닉 · 세피라 이름, custom_sprites 그림, custom_maps 맵, 옛 방식 소리도 다시 읽습니다");
    }

    static void AfterScan()
    {
        // 게임이 켜질 때의 첫 훑기는 Lethe 가 직접 넣으니 그 뒤부터만
        if (!EnumInjectionGenericHandler<BUFF_UNIQUE_KEYWORD>.IsSetup) return;
        Add<BUFF_UNIQUE_KEYWORD>("custom_buffs");
        Add<UNIT_KEYWORD>("custom_unit_keywords");
        Add<PANIC_TYPE>("custom_panics");
        Add<SEPIRA>("custom_sepira");
        MangColor.Reload();
        // custom_sprites(스킬 카드·프로필·버프 아이콘 그림)는 Lethe 가 로비 화면이 열릴 때만 다시 훑는다 — 8 키에서도 비우고 다시 훑게
        try
        {
            AccessTools.Method(typeof(Lethe.Patches.Texture), "PostMainUILoad").Invoke(null, null);
            L.LogInfo("custom_sprites 그림을 다시 읽습니다");
        }
        catch (Exception e)
        {
            L.LogWarning($"custom_sprites 다시 읽기 실패: {e.Message}");
        }
        CustomMaps.Reload();
        // 옛 소리 방식은 게임이 켜질 때만 읽는다 (새 방식 Audio.json 은 Lethe 가 전투마다 다시 읽음)
        try
        {
            if (LetheMain.ConfigEnableLegacySoundSystem.Value) Lethe.Sounds.CustomSoundManager.Initialize();
        }
        catch (Exception e)
        {
            L.LogWarning($"옛 방식 소리 다시 읽기 실패: {e.Message}");
        }
    }

    static void AfterGetKeyword(BuffStaticData __instance, ref BUFF_UNIQUE_KEYWORD __result)
    {
        // 0 은 '강화(Enhancement)' 라 실패 표시로 못 쓴다 — 새로 넣은 이름이면 무조건 그 값
        if (hotBuffs.Count == 0) return;
        var id = __instance.id;
        if (id != null && hotBuffs.TryGetValue(id, out var v)) __result = (BUFF_UNIQUE_KEYWORD)v;
    }

    static void Add<T>(string folder) where T : struct, Enum
    {
        try
        {
            var names = CustomEnumInjectionHandler.GetDataList(folder) ?? new List<string>();
            var type = Il2CppType.Of<T>();
            var enumName = type.ToString();
            var have = new HashSet<string>(Il2CppSystem.Enum.GetNames(type));
            var fresh = names.FindAll(n => !string.IsNullOrEmpty(n) && !have.Contains(n));
            if (fresh.Count == 0) return;

            var values = EnumInjectionValueBuilder.Build(folder, fresh, type, enumName, out var ids);
            if (values.Count == 0) return;
            EnumInjector.InjectEnumValues<T>(values);

            // Lethe 쪽 기록도 맞춰 둔다
            var h = EnumInjectionGenericHandler<T>.Instance;
            if (h != null)
            {
                h.dataNameList ??= new List<string>();
                foreach (var kv in ids)
                {
                    if (!h.dataNameList.Contains(kv.Key)) h.dataNameList.Add(kv.Key);
                    h.AssignedIds[kv.Key] = kv.Value;
                }
                CustomEnumInjectionHandler.processedEnumsList[enumName] = h.dataNameList;
            }
            foreach (var kv in ids)
            {
                if (typeof(T) == typeof(BUFF_UNIQUE_KEYWORD)) hotBuffs[kv.Key] = kv.Value;
                T v = default;
                var ok = Il2CppSystem.Enum.TryParse<T>(kv.Key, true, out v);
                L.LogInfo($"새로 넣음 {enumName}.{kv.Key} = {kv.Value} ({(ok ? "확인" : "확인 실패")})");
            }
        }
        catch (Exception e)
        {
            L.LogError($"{folder} 새 이름 넣기 실패 — 게임을 다시 켜 주세요\n{e}");
        }
    }
}
