// 전투 중 연출: 체력이 떨어지면 스토리 → 보스 변신(페이즈) → 다음 웨이브·승리 같은 것.
// 원작은 이걸 스테이지마다 따로 짠 코드(StageScript_1325Transform 등)로 한다 — 데이터(story.others)엔 "어느 때 무슨 스토리"만 있고
// "체력 절반이면" 같은 조건은 코드에 박혀 있어서 모드가 못 쓴다. 여기서 아무 스테이지에나 붙는 스테이지 대본 하나를 만들어 넣는다.
//
// 모드 폴더/custom_battle_events/*.json
//   { "stage": 6006583,            ← 스테이지 ID (여러 개면 배열). Playground = 6006583
//     "events": [
//       { "when": {"hpBelow": 50, "unit": 8001},  ← 그 적의 체력이 50% 이하가 된 라운드 끝 (unit 없으면 적 아무나)
//         "immortal": true,                          ← 이 이벤트가 나기 전엔 그 적이 안 죽는다 (체력 1에서 버팀)
//         "story": "MY_STORY",                       ← custom_stories 의 스토리 ID (원작 ID 도 됨)
//         "transform": 8002,                         ← 그 적을 이 유닛으로 바꾼다 (같은 자리·레벨)
//         "end": "win" | "nextWave" }                ← 스토리 뒤 승리 / 지금 웨이브의 적을 다 쓰러뜨려 다음 웨이브로
//     ] }
//   when 종류: {"hpBelow": %, "unit": ID} · {"round": N} · {"dead": ID} · {"waveEnd": N} · {"waveStart": N} (N 은 1부터) — 전부 라운드 끝에 본다
//   (웨이브 끝 = 그 라운드에 적이 전멸, 웨이브 시작 N = 웨이브 N-1 이 끝난 라운드 끝. 첫 웨이브 앞은 원작 데이터 story.enter 를 쓰면 된다)
//   "wave": N 을 같이 주면 그 웨이브에서만. 이벤트는 한 전투에 한 번씩.
//
// ⚠️ 단테 능력 때처럼 짧은 게임 함수를 가로채면 똑같은 다른 함수까지 걸려 게임이 죽는다 — 스테이지 대본(StageScriptBase)의 빈 함수들은 가로채지 않는다.
//    대본 클래스를 상속해 새로 등록하는 것도 안 된다 (StageScriptBase 의 제네릭 가상 함수 때문에 Il2CppInterop 이 "T[]" 를 못 찾고 실패).
//    그래서 대본들을 차례로 부르는 StageModel 쪽 함수(OnRoundEnd·OnWaveEnd_Before·ForceToWin …)에 붙고,
//    스토리는 원작 대본 클래스 StageScriptStoryPlayBase 하나를 그대로 만들어 대본 목록에 넣고 그것으로 튼다 (라운드 끝 기다리기를 그게 해 준다).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using HarmonyLib;
using Il2CppInterop.Runtime.Injection;
using Lethe.Utils;

namespace LetheHotEnums;

static class BattleEvents
{
    internal const int StoryBase = 9100; // story.others 에 넣는 우리 스토리의 storyIndex 시작값

    internal class Ev
    {
        public int n;
        public string kind = ""; // hpBelow · round · dead · waveEnd · waveStart
        public int value, unit, wave;
        public bool immortal, fired;
        public string story;
        public int transform;
        public string end;
        public override string ToString() => $"#{n} {kind}={value}" + (unit > 0 ? $" unit {unit}" : "") + (wave > 0 ? $" wave {wave}" : "");
    }

    internal static Runner current;

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(StageModel), nameof(StageModel.Init)), postfix: new HarmonyMethod(typeof(BattleEvents), nameof(AfterStageInit)));
        h.Patch(AccessTools.Method(typeof(BattleUnitModel), nameof(BattleUnitModel.CheckImmortal)), prefix: new HarmonyMethod(typeof(BattleEvents), nameof(BeforeCheckImmortal)));
        // StageModel.OnRoundEnd 는 부르는 쪽에 끼워 넣어져(인라인) 안 불린다 — 라운드 끝은 StageController 쪽에서 잡는다
        h.Patch(AccessTools.Method(typeof(StageController), nameof(StageController.BeforeEndRound)), postfix: new HarmonyMethod(typeof(BattleEvents), nameof(AfterRoundEnd)));
        h.Patch(AccessTools.Method(typeof(StageModel), nameof(StageModel.ForceToWin)), postfix: new HarmonyMethod(typeof(BattleEvents), nameof(AfterForceToWin)));
        h.Patch(AccessTools.Method(typeof(StageModel), nameof(StageModel.ForceToDoNotEndWave)), postfix: new HarmonyMethod(typeof(BattleEvents), nameof(AfterDoNotEndWave)));
    }

    static List<Ev> Load(int stageId)
    {
        var list = new List<Ev>();
        foreach (var f in ModManager.GetPathFilesByName("custom_battle_events"))
        {
            if (!f.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) continue;
            try
            {
                if (JsonNode.Parse(File.ReadAllText(f)) is not JsonObject o) continue;
                var stages = o["stage"] is JsonArray a ? a.Select(x => (int)x!).ToList() : o["stage"] is JsonValue v ? new List<int> { (int)v } : new List<int>();
                if (!(stages.Contains(stageId) || stages.Contains(Playground) && stageId == PlaygroundId()) || o["events"] is not JsonArray evs) continue;
                foreach (var e in evs.OfType<JsonObject>())
                {
                    var ev = new Ev { n = list.Count };
                    if (e["when"] is JsonObject w)
                    {
                        foreach (var k in new[] { "hpBelow", "round", "dead", "waveEnd", "waveStart" })
                            if (w[k] is JsonValue kv) { ev.kind = k; ev.value = (int)(double)kv; break; }
                        ev.unit = Int(w, "unit");
                        ev.wave = Int(w, "wave");
                        if (ev.kind == "dead") ev.unit = ev.value;
                    }
                    ev.wave = ev.wave > 0 ? ev.wave : Int(e, "wave");
                    ev.immortal = e["immortal"] is JsonValue im && im.TryGetValue<bool>(out var b) && b;
                    ev.story = e["story"]?.ToString();
                    ev.transform = Int(e, "transform");
                    ev.end = e["end"]?.ToString();
                    if (ev.kind == "") { Plugin.L.LogWarning($"[전투 이벤트] {Path.GetFileName(f)} {list.Count + 1}번째: when 이 없거나 모르는 종류예요"); continue; }
                    list.Add(ev);
                }
            }
            catch (Exception ex)
            {
                Plugin.L.LogWarning($"[전투 이벤트] {Path.GetFileName(f)} 읽기 실패: {ex.Message}");
            }
        }
        return list;
    }

    // Playground(6006583) 는 Lethe 가 encounter.json 을 그대로 주므로 스테이지 ID 가 그 파일의 "id" 다
    const int Playground = 6006583;
    static int PlaygroundId()
    {
        try { return JsonNode.Parse(File.ReadAllText(Lethe.LetheMain.EncounterConfig))?["id"] is JsonValue v && v.TryGetValue<int>(out var id) ? id : -1; }
        catch { return -1; }
    }

    static int Int(JsonObject o, string k) => o[k] is JsonValue v && v.TryGetValue<double>(out var d) ? (int)d : 0;

    static void AfterStageInit(StageModel __instance, StageStaticData stageinfo)
    {
        current = null;
        try
        {
            var evs = Load(stageinfo.id);
            if (ModManager.GetPathFilesByName("custom_battle_events").Count > 0) Plugin.L.LogInfo($"[전투 이벤트] 스테이지 {stageinfo.id} 시작 — 이 스테이지 이벤트 {evs.Count}개");
            if (evs.Count == 0) return;
            // 우리 스토리를 story.others 에 넣어 둔다 — 게임의 CallStory(phase, index) 가 여기서 찾는다
            stageinfo.story ??= new StoryInfo();
            stageinfo.story.others ??= new Il2CppSystem.Collections.Generic.List<StoryInfoDetail>();
            var others = stageinfo.story.others;
            for (var i = others.Count - 1; i >= 0; i--)
                if (others[i].storyIndex >= StoryBase) others.RemoveAt(i);
            // 게임이 index 와 함께 phase 로도 거르는지 몰라서, 라운드 끝 쪽 시점 몇 개에 같은 걸 넣어 둔다
            foreach (var e in evs.Where(e => !string.IsNullOrEmpty(e.story)))
                foreach (var phase in Runner.Phases(e))
                    others.Add(new StoryInfoDetail { phase = phase.ToString(), _phase = phase, storyIndex = StoryBase + e.n, storyID = e.story });
            var s = new StageScriptStoryPlayBase();
            s.Init(stageinfo, "LetheEvents");
            __instance._scriptList.Add(s);
            current = new Runner(s, evs);
            Plugin.L.LogInfo($"[전투 이벤트] 스테이지 {stageinfo.id}: {string.Join(", ", evs)}");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[전투 이벤트] 준비 실패: {e}");
        }
    }

    static void AfterRoundEnd() { try { current?.RoundEnd(); } catch (Exception e) { Plugin.L.LogWarning($"[전투 이벤트] 라운드 끝 처리 실패: {e}"); } }
    static void AfterForceToWin(ref bool __result) { if (current != null && current.win) __result = true; }
    static void AfterDoNotEndWave(ref bool __result) { if (current != null && current.Busy) __result = true; }

    static bool BeforeCheckImmortal(BattleUnitModel __instance, int newHp, ref bool __result)
    {
        try
        {
            if (current == null || newHp > 0 || !current.Guards(__instance)) return true;
            __result = true;
            return false;
        }
        catch { return true; }
    }
}

class Runner
{
    readonly StageScriptStoryPlayBase script; // 스토리를 틀어 주는 원작 대본
    readonly List<BattleEvents.Ev> evs;
    readonly Queue<BattleEvents.Ev> queue = new();
    BattleEvents.Ev playing; // 스토리를 트는 중인 이벤트
    internal bool win;
    internal bool Busy => playing != null || queue.Count > 0;

    internal Runner(StageScriptStoryPlayBase s, List<BattleEvents.Ev> list) { script = s; evs = list; }

    internal static STAGE_PHASE[] Phases(BattleEvents.Ev e) => new[] { STAGE_PHASE.BEFORE_ROUND_END, STAGE_PHASE.ROUND_END, STAGE_PHASE.AFTER_ROUND_END };

    static void Log(string m) => Plugin.L.LogInfo("[전투 이벤트] " + m);
    static BattleObjectManager Bom => SingletonBehavior<BattleObjectManager>.Instance;
    static int Wave() { try { return Singleton<StageController>.Instance.GetCurrentWaveIndex() + 1; } catch { return 0; } }
    static int Round() { try { return Singleton<StageController>.Instance.GetCurrentRound(); } catch { return 0; } }

    static List<BattleUnitModel> Enemies()
    {
        var r = new List<BattleUnitModel>();
        var l = Bom.GetAliveList(false, UNIT_FACTION.ENEMY);
        for (var i = 0; i < l.Count; i++) r.Add(l[i]);
        return r;
    }

    bool Here(BattleEvents.Ev e) => !e.fired && (e.wave <= 0 || e.wave == Wave());

    // 아직 안 난 immortal 이벤트가 이 적을 지키는지
    internal bool Guards(BattleUnitModel u)
    {
        if (u.GetOpponentFaction() != UNIT_FACTION.PLAYER) return false;
        foreach (var e in evs)
            if (e.immortal && e.kind == "hpBelow" && Here(e) && (e.unit <= 0 || e.unit == u.GetOriginUnitID())) return true;
        return playing != null || queue.Count > 0;
    }

    bool Hit(BattleEvents.Ev e)
    {
        switch (e.kind)
        {
            case "round": return Round() >= e.value;
            case "hpBelow":
                return Enemies().Any(u => (e.unit <= 0 || u.GetOriginUnitID() == e.unit) && u.Hp * 100 <= e.value * u.MaxHp);
            case "dead":
                return !Enemies().Any(u => u.GetOriginUnitID() == e.unit);
        }
        return false;
    }

    internal void RoundEnd()
    {
        var w = Wave();
        var cleared = Enemies().Count == 0;
        Log($"라운드 {Round()} 끝 (웨이브 {w}{(cleared ? ", 적 전멸" : "")})");
        foreach (var e in evs)
            if (Here(e) && e.kind is "round" or "hpBelow" or "dead" && Hit(e)) Fire(e);
        // 웨이브 끝·다음 웨이브 시작 스토리도 여기서 튼다 — 게임이 라운드 끝에선 스토리를 기다려 주지만 웨이브 끝(EndWave)에선 안 기다린다
        if (cleared)
        {
            foreach (var e in evs)
                if (!e.fired && e.kind == "waveEnd" && e.value == w) Fire(e);
            foreach (var e in evs)
                if (!e.fired && e.kind == "waveStart" && e.value == w + 1) Fire(e);
        }
        Next();
    }

    void Fire(BattleEvents.Ev e)
    {
        e.fired = true;
        Log($"{e} 조건 됨");
        queue.Enqueue(e);
    }

    void Next()
    {
        while (playing == null && queue.Count > 0)
        {
            var e = queue.Dequeue();
            if (string.IsNullOrEmpty(e.story)) { After(e); continue; }
            playing = e;
            Log($"{e} 스토리 {e.story} 틀기");
            var ev = e;
            var done = (Il2CppSystem.Action)(Action)(() =>
            {
                Log($"{ev} 스토리 끝");
                playing = null;
                try { After(ev); } catch (Exception ex) { Plugin.L.LogWarning($"[전투 이벤트] {ev} 스토리 뒤 처리 실패: {ex}"); }
                Next();
            });
            // 원작 StageScriptStoryPlayBase.PlayStory — 라운드 끝에 부르면 스토리가 끝날 때까지 전투가 기다린다
            script.PlayStory(BattleEvents.StoryBase + e.n, done, true);
        }
    }

    void After(BattleEvents.Ev e)
    {
        if (e.transform > 0) Transform(e);
        switch (e.end)
        {
            case "win":
                win = true;
                Log($"{e} → 승리");
                break;
            case "nextWave":
                foreach (var u in Enemies()) u.InstantDeathIgnoreImmortal(DAMAGE_SOURCE_TYPE.STAGE, BATTLE_EVENT_TIMING.ON_END_ROUND);
                Log($"{e} → 다음 웨이브 (적 {Enemies().Count} 남음)");
                break;
        }
    }

    void Transform(BattleEvents.Ev e)
    {
        var bom = Bom;
        var wave = Wave() - 1;
        foreach (var u in Enemies())
        {
            if (e.unit > 0 && u.GetOriginUnitID() != e.unit) continue;
            int level = u.Level, sync = u.SyncLevel;
            var pos = u.Position;
            // 새 유닛을 먼저 바로 세우고(CreateEnemyInStage) 옛 유닛을 뺀다 — 거꾸로 하면 적이 0 이 되는 순간 웨이브가 끝나 버린다
            var made = bom.CreateEnemyInStage(new Battle.GenerationData(e.transform, sync, UNIT_FACTION.ENEMY, wave, 0, pos, level, null, new Il2CppSystem.Nullable<UnityEngine.Vector3>()));
            if (made == null) { Log($"{e} 변신 실패: {e.transform} 유닛을 못 만들었어요"); continue; }
            bom.EnqueueRemoveUnitInstanceID(UNIT_FACTION.ENEMY, u.InstanceID, wave);
            Log($"{e} 변신: {u.GetOriginUnitID()} → {made.GetOriginUnitID()} (레벨 {level})");
        }
        bom.FlushAddUnitAllQueue();
        Log($"{e} 변신 뒤 적 {string.Join(",", Enemies().Select(x => x.GetOriginUnitID()))}");
    }
}
