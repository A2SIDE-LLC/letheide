// 끝난 이벤트 되살리기 (목록 칸): 이벤트가 끝나면 서브챕터 지도·노드 데이터는 남아도 운전석 목록 칸(subchapterUIList)만 빠진다.
// mods/*/old_subchapters/*.json 에 적힌 칸을 원작 목록에 다시 끼운다:
//   {"part": 1, "before": 110, "ui": {"chapterId": 91, "subchapterId": 9120, "type": "SUB", "uiConfig": {...}}}
// before 는 이 서브챕터 칸 앞에 넣는다는 뜻 (없으면 맨 끝).
using System;
using System.IO;
using System.Text.Json;
using HarmonyLib;
using MainUI;
using UnityEngine;

namespace LetheOldEvents;

static class OldSubchapters
{
    static bool done;

    // 되살린 서브챕터 → 서버가 모르는 진행 상태를 내 컴에서 만들어 준다
    static readonly System.Collections.Generic.Dictionary<int, SubChapterStateInfo> states = new();

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(LobbyUIPresenter), "Initialize"), prefix: new HarmonyMethod(typeof(OldSubchapters), nameof(BeforeLobby)));
        // SetData 는 옛 노드에서 도중에 NullReference 로 끊긴다 → 끝나든 끊기든 도는 finalizer 로 붙인다
        h.Patch(AccessTools.Method(typeof(MainUI.StageIconUISlot), "SetData"), finalizer: new HarmonyMethod(typeof(OldSubchapters), nameof(AfterSetData)));
        h.Patch(AccessTools.Method(typeof(MainUI.StageIconUISlot), "SetStageNameText"), postfix: new HarmonyMethod(typeof(OldSubchapters), nameof(AfterName)));
        h.Patch(AccessTools.Method(typeof(MainUI.StageIconUISlot), "OnClick"), prefix: new HarmonyMethod(typeof(OldSubchapters), nameof(BeforeClick)));
        var t = typeof(UserStageNodeStateData);
        h.Patch(AccessTools.Method(t, "GetSubChapterData", new[] { typeof(int), typeof(int) }), postfix: new HarmonyMethod(typeof(OldSubchapters), nameof(AfterSubData)));
        h.Patch(AccessTools.Method(t, "GetSubchapterStateInfo", new[] { typeof(int) }), postfix: new HarmonyMethod(typeof(OldSubchapters), nameof(AfterSubInfo)));
        h.Patch(AccessTools.Method(t, "GetStateInfo", new[] { typeof(int), typeof(int), typeof(int) }), postfix: new HarmonyMethod(typeof(OldSubchapters), nameof(AfterStateInfo)));
    }

    // 노드 칸 이름: 옛 이벤트 노드엔 요즘 이름 자료가 없어 게임이 기본값이나 엉뚱한 장(10장) 이름을 쓴다 → 이름을 쓴 직후 덮어쓴다
    static Exception AfterSetData(Exception __exception, MainUI.StageIconUISlot __instance, MainUI.StageSlotData stageSlotData)
    {
        try
        {
            var n = stageSlotData?.StageNodeLocalData;
            if (n == null) return __exception;
            slotNode[__instance.Pointer] = n.nodeId;
            if (!nodes.TryGetValue(n.nodeId, out var info)) return __exception;
            if (__exception != null && !logged1) { logged1 = true; Plugin.L.LogInfo($"[옛 서브챕터] 노드 칸 설정이 도중에 끊김 (무시하고 이름만 채움): {__exception.Message}"); }
            Apply(__instance, info);
            if (!slots.Contains(__instance)) slots.Add(__instance);
            if (!nameSaid) { nameSaid = true; Plugin.L.LogInfo($"[옛 서브챕터] 노드 이름 덮어쓰기 시작 ({n.nodeId} → {info.title})"); }
            return null; // 옛 노드의 끊김은 삼킨다 (칸은 그대로 쓸 수 있다)
        }
        catch (Exception e) { Plugin.L.LogWarning($"[옛 서브챕터] 노드 이름 바꾸기 실패: {e}"); return __exception; }
    }

    static void AfterName(MainUI.StageIconUISlot __instance)
    {
        try
        {
            if (slotNode.TryGetValue(__instance.Pointer, out var id) && nodes.TryGetValue(id, out var info)) Apply(__instance, info);
        }
        catch { }
    }

    static bool logged1;
    static readonly System.Collections.Generic.Dictionary<IntPtr, int> slotNode = new();

    static bool nameSaid;
    static readonly System.Collections.Generic.List<MainUI.StageIconUISlot> slots = new();
    static float nextTick;

    static void Apply(MainUI.StageIconUISlot slot, NodeInfo info)
    {
        if (slot.tmp_stageid != null && slot.tmp_stageid.text != info.code) slot.tmp_stageid.text = info.code;
        if (slot.tmp_stageName != null && slot.tmp_stageName.text != info.title) slot.tmp_stageName.text = info.title;
    }

    // 게임이 나중에(그림을 불러온 뒤 등) 이름을 다시 써서, 보이는 동안 0.2초마다 다시 맞춘다
    public static void Tick()
    {
        try { TickReturn(); } catch { }
        if (slots.Count == 0 || Time.realtimeSinceStartup < nextTick) return;
        nextTick = Time.realtimeSinceStartup + 0.2f;
        for (int i = slots.Count - 1; i >= 0; i--)
        {
            var s = slots[i];
            if (s == null || s.WasCollected) { slots.RemoveAt(i); continue; }
            if (!slotNode.TryGetValue(s.Pointer, out var id) || !nodes.TryGetValue(id, out var info)) { slots.RemoveAt(i); continue; }
            Apply(s, info);
        }
    }

    // 노드를 누르면 원래 정보 창(서버 자료가 없어 터짐) 대신 그 노드의 이야기나 전투를 바로 연다
    static bool BeforeClick(MainUI.StageIconUISlot __instance) => BeforeSelect(__instance._currentStageData);

    static bool BeforeSelect(MainUI.StageSlotData stageSlotData)
    {
        var n = stageSlotData?.StageNodeLocalData;
        if (n == null || !nodes.TryGetValue(n.nodeId, out var info)) return true;
        try
        {
            Plugin.L.LogInfo($"[옛 서브챕터] 노드 {n.nodeId} ({info.title}) → {info.play}");
            if (info.play.StartsWith("story:"))
            {
                // Lethe 의 LaunchStory 는 끝나면 로비로 보낸다 → 끝나면 이 이벤트 지도로 돌아오게 직접 튼다
                var node = n.nodeId;
                var sub = node / 100;
                GlobalGameManager.Instance.EnterStoryScenario(info.play.Substring(6), (Action)(() => BackToMap(sub, node)));
            }
            else
            {
                StageStaticData stage = null;
                if (info.play.StartsWith("enc:")) Lethe.Patches.Encounters.TryGetEncounterStage(info.play.Substring(4), out stage);
                else stage = Singleton<StaticDataManager>.Instance._storyBattleStageList.GetStage(int.Parse(info.play.Substring(7)));
                if (stage == null) { Plugin.L.LogWarning($"[옛 서브챕터] 전투 {info.play} 를 못 찾았어요"); return false; }
                var bnode = n.nodeId;
                Lethe.Patches.CustomChapters.LaunchBattle(stage, (Action<bool>)(win =>
                {
                    Plugin.L.LogInfo($"[옛 서브챕터] 노드 {bnode} 전투 {(win ? "승리" : "패배/후퇴")}");
                    // Lethe 는 전투(와 뒤 이야기)가 끝나면 로비로 보낸다 → 로비가 뜨면 이벤트 지도로
                    returnSub = bnode / 100; returnNode = bnode; returnReadyAt = -1; returnStep = 0;
                }));
            }
        }
        catch (Exception e) { Plugin.L.LogWarning($"[옛 서브챕터] 노드 {n.nodeId} 열기 실패: {e}"); }
        return false;
    }

    // 이야기 끝 → 로비 장면을 다시 띄운 뒤(Tick 에서 UI 가 준비되면) 이벤트 지도로 옮긴다
    static int returnSub, returnNode, returnStep;
    static readonly System.Collections.Generic.Dictionary<int, int> subPart = new();
    static float returnReadyAt = -1;

    static void BackToMap(int sub, int node)
    {
        Plugin.L.LogInfo($"[옛 서브챕터] 이야기 끝 → 지도 {sub} 노드 {node} 로 돌아가요");
        returnSub = sub; returnNode = node; returnReadyAt = -1; returnStep = 0;
        GlobalGameManager.Instance.LoadUserDataAndSetScene((SCENE_STATE)2);
    }

    // 로비가 다 뜬 뒤, 게임이 운전석 목록에서 칸을 누를 때와 똑같이 연다:
    // UIController.CallUIPhase(Stage) → StageUIPresenter.SetPhase(StageSelection, 파트, 서브챕터) (진단 기록으로 확인한 순서)
    static void TickReturn()
    {
        if (returnNode == 0) return;
        var ui = SingletonBehavior<UIController>.Instance;
        if (ui == null || ui.WasCollected) { returnReadyAt = -1; return; }
        if (returnStep == 0 && !ui.IsPhaseType(MAINUI_PHASE_TYPE.Lobby)) { returnReadyAt = -1; return; }
        if (returnReadyAt < 0) { returnReadyAt = Time.realtimeSinceStartup + (returnStep == 0 ? 1.0f : 0.5f); return; }
        if (Time.realtimeSinceStartup < returnReadyAt) return;
        int sub = returnSub;
        int part = subPart.TryGetValue(sub, out var pp) ? pp : sub / 100;
        try
        {
            if (returnStep == 0)
            {
                ui.CallUIPhase(MAINUI_PHASE_TYPE.Stage, false, true);
                returnStep = 1; returnReadyAt = -1;
                return;
            }
            returnNode = 0; returnStep = 0;
            var sp = ui.GetPresenter(MAINUI_PHASE_TYPE.Stage)?.TryCast<StageUIPresenter>();
            if (sp == null) { Plugin.L.LogWarning("[옛 서브챕터] 스테이지 화면을 못 찾았어요"); return; }
            sp.SetPhase(StageUIPresenter.STAGE_SELECTION_PHASE.StageSelection, part, sub, false, true, true, false);
            Plugin.L.LogInfo($"[옛 서브챕터] 지도 {part}/{sub} 로 돌아왔어요");
        }
        catch (Exception e) { returnNode = 0; returnStep = 0; Plugin.L.LogWarning($"[옛 서브챕터] 지도로 돌아가기 실패: {e}"); }
    }

    record NodeInfo(string title, string code, string play);
    static readonly System.Collections.Generic.Dictionary<int, NodeInfo> nodes = new();

    static void AfterSubData(int subchapterId, ref SubChapterStateInfo __result) { if (__result == null) __result = State(subchapterId); }
    static void AfterSubInfo(int subchapterId, ref SubChapterStateInfo __result) { if (__result == null) __result = State(subchapterId); }
    static void AfterStateInfo(int subchaperid, int nodeid, ref NodeStateInfo __result)
    {
        if (__result == null) __result = State(subchaperid)?.GetNodeStateByNodeId(nodeid);
    }

    static SubChapterStateInfo State(int sub)
    {
        states.TryGetValue(sub, out var st);
        return st;
    }

    static void MakeState(int main, SubChapterData data)
    {
        var f = new Server.SubChapterStateFormat();
        f.id = data.id;
        f.nss = new Il2CppSystem.Collections.Generic.List<Server.NodeStateFormat>();
        f.rss = new Il2CppSystem.Collections.Generic.List<int>();
        var nodes = data.GetStageNodeList(true);
        for (int i = 0; i < nodes.Count; i++)
        {
            var n = new Server.NodeStateFormat();
            n.id = nodes[i].nodeId;
            f.nss.Add(n);
        }
        states[data.id] = new SubChapterStateInfo(f, main);
    }

    static void BeforeLobby()
    {
        if (done) return;
        done = true;
        try
        {
            var mods = Path.Combine(Path.GetDirectoryName(Lethe.LetheMain.EncounterConfig)!, "mods");
            foreach (var d in Directory.GetDirectories(mods, "old_subchapters", SearchOption.AllDirectories))
                foreach (var f in Directory.GetFiles(d, "*.json"))
                    Add(f);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[옛 서브챕터] 찾기 실패: {e.Message}");
        }
    }

    static void Add(string file)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(file));
            var r = doc.RootElement;
            // 끝난 이벤트의 노드는 isHidden 으로 숨겨져 있다 → "unhide": {"part": 91, "subchapters": [9120]} 이면 다시 보이게
            if (r.TryGetProperty("unhide", out var uh))
            {
                var up = Singleton<StaticDataManager>.Instance._partList.GetPart(uh.GetProperty("part").GetInt32());
                foreach (var sc in uh.GetProperty("subchapters").EnumerateArray())
                {
                    var data = up.GetSubChapterData(sc.GetInt32());
                    if (data == null) { Plugin.L.LogWarning($"[옛 서브챕터] {sc.GetInt32()} 서브챕터가 없어요"); continue; }
                    var nodes = data.GetStageNodeList(true);
                    for (int i = 0; i < nodes.Count; i++) nodes[i].isHidden = false;
                    MakeState(uh.GetProperty("part").GetInt32(), data);
                    subPart[data.id] = uh.GetProperty("part").GetInt32();
                    Plugin.L.LogInfo($"[옛 서브챕터] {sc.GetInt32()} 노드 {nodes.Count}개 숨김 해제");
                }
            }
            // "nodes": {"912001": {"title": "낯선 바다", "code": "LC-PC-1", "play": "battle:912001" | "story:PC02B" | "enc:<custom_encounters 폴더>"}}
            if (r.TryGetProperty("nodes", out var ns))
                foreach (var p in ns.EnumerateObject())
                    nodes[int.Parse(p.Name)] = new NodeInfo(p.Value.GetProperty("title").GetString(), p.Value.GetProperty("code").GetString(), p.Value.GetProperty("play").GetString());
            var part = Singleton<StaticDataManager>.Instance._partList.GetPart(r.GetProperty("part").GetInt32());
            var ui = JsonUtility.FromJson<SubchapterUIDataInPart>(r.GetProperty("ui").GetRawText());
            var list = part.subchapterUIList;
            for (int i = 0; i < list.Count; i++)
                if (list[i].subchapterId == ui.subchapterId && list[i].type == ui.type)
                {
                    Plugin.L.LogInfo($"[옛 서브챕터] {ui.subchapterId} 은 이미 목록에 있어요");
                    return;
                }
            int at = list.Count;
            if (r.TryGetProperty("before", out var b))
                for (int i = 0; i < list.Count; i++)
                    if (list[i].subchapterId == b.GetInt32()) { at = i; break; }
            list.Insert(at, ui);
            Plugin.L.LogInfo($"[옛 서브챕터] {Path.GetFileName(file)}: {ui.subchapterId} 칸을 {at}번째에 넣었어요");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[옛 서브챕터] {Path.GetFileName(file)} 넣기 실패: {e}");
        }
    }
}
