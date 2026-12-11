// 빛의 묘목(단테 능력) 새로 만들기.
// 원작 능력은 dante-ability 데이터의 abilityList[].scriptName 으로 게임 코드의 DanteAbility_<이름> 클래스를 고른다
// (Type.GetType("DanteAbility_<이름>, Assembly-CSharp.dll") — 효과 5종이 코드에 박혀 있음).
// Lethe 는 custom_limbus_data/dante-ability 를 그대로 읽어 주지만, 새 효과 이름은 게임이 모르고, 그 능력이 전투 목록에 들어가지도 않는다.
// 여기서 세 가지를 한다.
//   1) 모드 파일에 있는 능력 ID 는 전투 시작 때(DanteAbilityManager.Init) 목록에 직접 넣는다 (원작 분류표 dante-ability-common-data 를 안 고쳐도 됨)
//      빛의 묘목 창은 세피라 나무에 원작 칸(HOKMA·BINAH·CHESED·GEBURA·TIPHERETH·MALKUTH_IMPERFECT·TIPHERETH_IMPERFECT)만 있고 칸마다 능력 하나만 보여 준다
//      → 새 능력은 이 중 한 세피라를 골라 그 자리의 원작 능력을 대신한다 (NETZACH 등 칸이 없는 세피라는 창에 안 보임).
//      창의 이름 그림·고르기 방식도 세피라 것을 따른다 (GEBURA = 인격 하나 고르기 → target "select" 로 받음).
//   2) "Lethe" 로 시작하는 효과는 목록이 만들어지기 전에 abilityList 에서 떼어 여기 보관한다 (게임은 효과 없는 능력으로 안다 — 원작 10102 도 빈 목록).
//      능력이 발동되면(DanteAbilityModel.ActivateDanteAbility) 보관한 효과를 낸다:
//        LetheBuff  buffData{buffKeyword, target, stack, turn, activeRound} 를 대상에게
//        LetheHp    value 만큼 체력 회복
//        LetheSp    value 만큼 정신력 회복
//      target: ally(아군 전부, 기본) · enemy(적 전부) · all · select(대상 고르기 창에서 고른 인격 — 원작 ReinforceOnePersonality 를 같이 넣어야 창이 뜬다)
//      ⚠️ 그릇 클래스를 빌려 그 함수들(IsActivatedStatus 등)을 가로채는 방식은 게임이 켜자마자/전투 들어가자마자 죽었다 —
//         짧은 함수는 IL2CPP 가 똑같은 다른 함수들과 하나로 합쳐 둬서 게임 전체가 걸린다. 단테 능력 클래스의 함수는 가로채지 말 것.
//   3) 이름·설명 글: custom_limbus_locale/<언어>/danteAbilityList/*.json ({"<ID>": {"id":"<ID>","desc":..}}) — Lethe 가 안 읽는 종류라 여기서 읽는다
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json.Nodes;
using HarmonyLib;
using Lethe.Utils;

namespace LetheHotEnums;

static class DanteAbilities
{
    const string Prefix = "Lethe";
    // 능력 ID → 떼어 둔 Lethe 효과
    static readonly Dictionary<int, List<AbilityData>> mine = new();
    static readonly Dictionary<int, BattleUnitModel> selected = new();
    // 새 능력 ID → 자리를 내준 원작 능력 (창의 이름·아이콘 그림은 그걸 쓴다 — 이름 그림이 원작 7개뿐이라)
    static readonly Dictionary<int, DanteAbilityModel> looks = new();
    static bool inLook;

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(DanteAbilityManager), nameof(DanteAbilityManager.Init)), prefix: new HarmonyMethod(typeof(DanteAbilities), nameof(BeforeInit)), postfix: new HarmonyMethod(typeof(DanteAbilities), nameof(AfterInit)));
        // 작은 함수(DanteAbilityModel.ActivateDanteAbility)는 게임이 부르는 쪽에 끼워 넣어(인라인) 가로채도 안 불린다 — 관리자 쪽에서 잡는다.
        // 화면에서 쓸 땐 연출 끝(StageController.OnEndDanteAbilityProduce)에서 관리자를 부르는 것으로 보여 둘 다 걸고 라운드당 한 번만 낸다.
        h.Patch(AccessTools.Method(typeof(DanteAbilityManager), nameof(DanteAbilityManager.ActivateDanteAbility)), postfix: new HarmonyMethod(typeof(DanteAbilities), nameof(AfterActivate)));
        h.Patch(AccessTools.Method(typeof(StageController), nameof(StageController.OnEndDanteAbilityProduce)), postfix: new HarmonyMethod(typeof(DanteAbilities), nameof(AfterActivate)));
        h.Patch(AccessTools.Method(typeof(DanteAbilityModel), nameof(DanteAbilityModel.OnSelectTargetUnit)), postfix: new HarmonyMethod(typeof(DanteAbilities), nameof(AfterSelect)));
        h.Patch(AccessTools.Method(typeof(BattleUI.DanteAbilityUIController), nameof(BattleUI.DanteAbilityUIController.ApplySlotSprite)), postfix: new HarmonyMethod(typeof(DanteAbilities), nameof(AfterSlotSprite)));
        h.Patch(AccessTools.Method(typeof(Lethe.Patches.Data), nameof(Lethe.Patches.Data.LoadCustomLocale), new[] { typeof(LOCALIZE_LANGUAGE) }), postfix: new HarmonyMethod(typeof(DanteAbilities), nameof(AfterLocale)));
    }

    // 모드 파일(custom_limbus_data/dante-ability)에 있는 능력 ID
    static List<int> ModIds()
    {
        var ids = new List<int>();
        foreach (var f in ModManager.GetPathFilesByName("custom_data_dante-ability"))
        {
            try
            {
                if (JsonNode.Parse(File.ReadAllText(f))?["list"] is not JsonArray list) continue;
                foreach (var n in list)
                    if (n?["id"] is JsonValue v && v.TryGetValue<int>(out var id) && !ids.Contains(id)) ids.Add(id);
            }
            catch (Exception e)
            {
                Plugin.L.LogWarning($"[단테 능력] {Path.GetFileName(f)} 읽기 실패: {e.Message}");
            }
        }
        return ids;
    }

    // 게임 데이터의 abilityList 에서 Lethe 효과를 떼어 보관 (8 키 새로고침으로 데이터가 다시 읽히면 다시 뗀다)
    static void BeforeInit()
    {
        try
        {
            var all = Singleton<StaticDataManager>.Instance.DanteAbilityList.GetList();
            for (var i = 0; i < all.Count; i++)
            {
                var sd = all[i];
                var list = sd.GetAbilityScriptList();
                if (list == null) continue;
                List<AbilityData> took = null;
                for (var k = list.Count - 1; k >= 0; k--)
                {
                    var a = list[k];
                    if (a?.scriptName == null || !a.scriptName.StartsWith(Prefix, StringComparison.Ordinal)) continue;
                    (took ??= new()).Insert(0, a);
                    list.RemoveAt(k);
                }
                if (took != null) mine[sd.GetID()] = took;
            }
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[단테 능력] 효과 떼기 실패: {e}");
        }
    }

    static void AfterInit(DanteAbilityManager __instance, STAGE_TYPE stageType)
    {
        selected.Clear();
        fired.Clear();
        on.Clear();
        looks.Clear();
        try
        {
            var have = new HashSet<int>();
            var cur = __instance.GetDanteAbilities();
            for (var i = 0; i < cur.Count; i++) have.Add(cur[i].GetID());
            var data = Singleton<StaticDataManager>.Instance.DanteAbilityList;
            var added = new List<int>();
            var ids = ModIds();
            var replaced = new List<int>();
            foreach (var id in ids)
            {
                if (have.Contains(id)) continue;
                var sd = data.GetData(id);
                if (sd == null) { Plugin.L.LogWarning($"[단테 능력] {id} 가 게임 데이터에 없어요 (Lethe 가 못 읽음?)"); continue; }
                // 창은 세피라마다 능력 하나만 보여 준다 — 같은 세피라의 원작 능력은 빼서 이 능력이 그 자리에 보이게
                var map = __instance._map;
                var sep = sd.GetSpira();
                if (map != null && map.ContainsKey(sep))
                {
                    var same = map[sep];
                    var drop = new List<int>();
                    foreach (var kv in same) if (!ids.Contains(kv.Key)) drop.Add(kv.Key);
                    foreach (var k in drop) { looks[id] = same[k]; same.Remove(k); replaced.Add(k); }
                }
                __instance.CreateDanteAbilityModel(id, null, 0);
                added.Add(id);
            }
            if (replaced.Count > 0) Plugin.L.LogInfo($"[단테 능력] 같은 세피라라 원작 능력 [{string.Join(",", replaced)}] 을 뺐어요");
            // 효과 칸이 비면 게임이 '쓸 수 없음'으로 본다(원작 불완전 세피라 칸과 같음) — 아무것도 안 하는 빈 효과를 하나 넣는다
            var models = __instance.GetDanteAbilities();
            for (var i = 0; i < models.Count; i++)
            {
                var md = models[i];
                if (!mine.ContainsKey(md.GetID())) continue;
                if (md._list == null) md._list = new Il2CppSystem.Collections.Generic.List<DanteAbility>();
                if (md._list.Count == 0) md._list.Add(new LetheDanteAbility(md.GetID()));
            }
            var now = __instance.GetDanteAbilities();
            var all = new List<string>();
            for (var i = 0; i < now.Count; i++)
            {
                var md = now[i];
                var st = "";
                try { st = $" 쓸수{(md.CanUseAbility() ? "O" : "X")} 씀{md.SUsedCount} 켜짐{(md.IsActivatedStatus() ? "O" : "X")} 보너스{md.GetRemainedBonusCount()} 한도{md._limit.GetDecrypted()}"; } catch (Exception e) { st = " ?" + e.Message; }
                all.Add($"{md.GetID()}({md.GetStaticData()?.GetSpira()}{st})");
            }
            try
            {
                var log = __instance.GetUsedLog();
                var u = new List<string>();
                for (var i = 0; log != null && i < log.Count; i++) u.Add($"{log[i].abilityId}x{log[i].count}");
                Plugin.L.LogInfo($"[단테 능력] 오늘 쓴 기록 [{string.Join(",", u)}] · s사용 {__instance.GetSUsedAbilityID()}");
            }
            catch (Exception e) { Plugin.L.LogInfo($"[단테 능력] 기록 못 읽음 {e.Message}"); }
            Plugin.L.LogInfo($"[단테 능력] 전투 준비 {stageType} — 모드 추가 [{string.Join(",", added)}] · 전체 [{string.Join(",", all)}] · 남은 횟수 {__instance.GetRemainedCount(true)}");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[단테 능력] 목록에 넣기 실패: {e}");
        }
    }

    static void AfterSelect(DanteAbilityModel __instance, BattleUnitModel unit, int paramIdx)
    {
        if (unit == null) return;
        selected[__instance.GetID()] = unit;
        Plugin.L.LogInfo($"[단테 능력] {__instance.GetID()} 대상 고름: {unit.GetOriginUnitID()}");
    }

    static readonly HashSet<(int id, int round)> fired = new();

    static void AfterActivate(int __1)
    {
        var id = __1;
        var round = -1;
        try { round = Singleton<StageController>.Instance.GetCurrentRound(); } catch { }
        Plugin.L.LogInfo($"[단테 능력] {id} 발동 신호 ({round} 라운드)");
        if (!mine.TryGetValue(id, out var list) || !fired.Add((id, round))) return;
        on.Add(id);
        foreach (var a in list)
        {
            try
            {
                var n = Run(id, a);
                Plugin.L.LogInfo($"[단테 능력] {id} {a.scriptName} 발동 — 대상 {n}명");
            }
            catch (Exception e)
            {
                Plugin.L.LogWarning($"[단테 능력] {id} {a.scriptName} 효과 실패: {e}");
            }
        }
    }

    static int Run(int id, AbilityData a)
    {
        var b = a.buffData;
        var value = a.value != 0 ? a.value : b?.value ?? 0;
        var targets = Targets(id, b?.target);
        var n = 0;
        switch (a.scriptName)
        {
            case "LetheBuff":
                if (string.IsNullOrEmpty(b?.buffKeyword)) { Plugin.L.LogWarning($"[단테 능력] {id} LetheBuff 에 buffData.buffKeyword 가 없어요"); return 0; }
                var kw = b.BuffKeyword;
                foreach (var u in targets)
                {
                    u.AddBuff_NonGiver(kw, b.stack, b.turn, b.activeRound, ABILITY_SOURCE_TYPE.SYSTEM_ABILITY, BATTLE_EVENT_TIMING.ON_START_TURN, null,
                        out var st, out var tu, out _, out _);
                    Plugin.L.LogInfo($"[단테 능력] {id} {u.GetOriginUnitID()} 에게 {kw} 위력 {st} 횟수 {tu}");
                    n++;
                }
                break;
            case "LetheHp":
                foreach (var u in targets)
                {
                    u.RecoverHp((int)value, BATTLE_EVENT_TIMING.ON_START_TURN, out var healed);
                    Plugin.L.LogInfo($"[단테 능력] {id} {u.GetOriginUnitID()} 체력 +{healed}");
                    n++;
                }
                break;
            case "LetheSp":
                foreach (var u in targets)
                {
                    u.RecoverMp((int)value, out var healed);
                    Plugin.L.LogInfo($"[단테 능력] {id} {u.GetOriginUnitID()} 정신력 +{healed}");
                    n++;
                }
                break;
            default:
                Plugin.L.LogWarning($"[단테 능력] {id} 모르는 효과 '{a.scriptName}' (LetheBuff · LetheHp · LetheSp)");
                break;
        }
        return n;
    }

    static List<BattleUnitModel> Targets(int id, string target)
    {
        var res = new List<BattleUnitModel>();
        var t = (target ?? "").Trim().ToLowerInvariant();
        if (t == "select")
        {
            if (selected.TryGetValue(id, out var u) && u != null) res.Add(u);
            else Plugin.L.LogWarning($"[단테 능력] {id} target select 인데 고른 인격이 없어요 (abilityList 에 ReinforceOnePersonality 도 넣어야 고르기 창이 떠요)");
            return res;
        }
        var bom = SingletonBehavior<BattleObjectManager>.Instance;
        void Add(UNIT_FACTION f)
        {
            var l = bom.GetAliveList(false, f);
            for (var i = 0; i < l.Count; i++) res.Add(l[i]);
        }
        if (t == "enemy" || t == "all") Add(UNIT_FACTION.ENEMY);
        if (t != "enemy") Add(UNIT_FACTION.PLAYER);
        return res;
    }

    internal static bool IsOn(int id) => on.Contains(id);
    static readonly HashSet<int> on = new();

    static void AfterSlotSprite(BattleUI.DanteAbilityUIController __instance, BattleUI.DanteAbilitySlot slot, DanteAbilityModel danteModel)
    {
        if (inLook || danteModel == null || !looks.TryGetValue(danteModel.GetID(), out var orig)) return;
        try
        {
            inLook = true;
            __instance.ApplySlotSprite(slot, orig);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[단테 능력] 칸 그림 바꾸기 실패: {e.Message}");
        }
        finally
        {
            inLook = false;
        }
    }

    static void AfterLocale()
    {
        try
        {
            Lethe.Patches.Data.LoadCustomLocale("danteAbilityList", Singleton<TextDataSet>.Instance._danteAbilityDataList);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[단테 능력] 이름 글 읽기 실패: {e.Message}");
        }
    }
}

// 효과 칸을 채우는 빈 효과 (게임 쪽 클래스로 주입). 효과는 DanteAbilities 가 관리자 단계에서 낸다.
// 기본 클래스 DanteAbility 는 추상이라 가상 함수를 다 채운다 — 원작 클래스를 빌려 가로채는 방식은 게임이 죽었다(위 설명).
public class LetheDanteAbility : DanteAbility
{
    public LetheDanteAbility(IntPtr p) : base(p) { }

    public LetheDanteAbility(int id) : base(Il2CppInterop.Runtime.Injection.ClassInjector.DerivedConstructorPointer<LetheDanteAbility>())
    {
        Il2CppInterop.Runtime.Injection.ClassInjector.DerivedConstructorBody(this);
        abilityId = id;
    }

    public int abilityId;

    public override void Init(string abilityName) { }
    public override void ActivateDanteAbility() { }
    public override bool IsActivatedStatus() => DanteAbilities.IsOn(abilityId);
    public override void DeactivateDanteAbility() { }
    public override void OnRoundStartAfterEvent() { }
    public override void OnEquipEgo(BattleEgoModel ego) { }
    public override void OnRoundEnd(BattleUnitModel unit) { }
    public override void OnRoundEnd() { }
    public override bool IsEgoSkillFree() => false;
    public override bool IsSinActionEffected(SinActionModel sinAction) => false;
    public override bool CheckDeactivationCondition(BattleEgoModel ego) => false;
    public override bool CheckDeactivationCondition(BattleUnitModel unit) => false;
    public override void OnSelectTargetUnit(BattleUnitModel unit, int paramIdx) { }
    public override bool IsSelectableUnit(BattleUnitModel unit) => true;
}
