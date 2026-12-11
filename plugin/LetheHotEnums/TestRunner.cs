// 게임 안 자동 테스트: 연결 프로그램이 letheide-test/cmd.json 을 두면 그대로 전투를 돌리고 결과를 out/<id>/ 에 남긴다.
// 사람이 하던 일 — 8 키 → Playground → 편성 → 스킬 고르기 → 전투 시작 → 로그 grep — 을 화면 클릭 없이 게임 함수로 한다.
//   전투 진입 = Lethe 의 CustomChapters.EnterBattleWithFormation 과 같은 GlobalGameManager.EnterStageWithoutPartData
//   Playground(6006583) 는 Lethe 가 GetStage 때마다 encounter.json 을 읽는다 — 연결 프로그램이 미리 써 둔다
//   스킬 = 지휘 단계(WAIT_COMMAND)에서 SinActionModel 에 직접 꽂고 NewOperationController.StartBattle
// 멈춤(전투가 안 넘어감)도 잡는다: 전투 단계에서 stallSec 동안 행동·단계 변화가 없으면 그때 화면·오류를 남기고 끝낸다.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using BattleUI;
using BattleUI.Operation;
using HarmonyLib;
using Il2CppInterop.Runtime;
using Lethe;
using Lethe.Utils;
using LimbusCompany.BattleLibrary.StartData;
using LimbusCompany.Logics.BattleLib;
using MainUI;
using Server;
using UnityEngine;

namespace LetheHotEnums;

public class TestRunner : MonoBehaviour
{
    public TestRunner(IntPtr p) : base(p) { }

    internal static string Dir => Path.Combine(Path.GetDirectoryName(LetheMain.EncounterConfig)!, "letheide-test");
    const int Playground = 6006583;

    // 실행 중인 테스트 하나
    static readonly Queue<string> shotQ = new();
    static Run? finishing;
    static int finishFrames;

    class Run
    {
        public string id = "";
        public JsonObject cmd = new();
        public string outDir = "";
        public string step = "start";
        public string wait = "";
        public float nextReadyCheck;
        public float stepAt;
        public float lastActivity;
        public float nextDig; // 전투 중 스토리 대사 넘기기
        public int storyShots;
        public STAGE_PHASE lastPhase;
        public readonly List<string> roundUsed = new();
        public int roundUsedOf = -1;
        public int round;
        public int lastRoundHandled = -1;
        public float commandSince = -1;   // 지휘 단계가 시작된 때
        public float startedAt;           // 전투 시작을 누른 때
        public int startTries;
        public float prepAt = -1;          // 이번 라운드 스킬 준비를 끝낸 때 (자동 고르기가 채울 시간을 준다)
        public List<(int unit, int slot, string want)> late = new();
        public string lastUsed = "";
        public int noise;
        public int battleErrors;
        public string phaseAtError = "";
        public int shotN;
        public string status = "";
        public string reason = "";
        public readonly List<object> events = new();
        public readonly List<object> errors = new();
        public readonly List<string> shots = new();
        public readonly List<object> used = new();
        public readonly Dictionary<string, int> errorCount = new();
    }

    static Run cur;
    static float nextPoll, nextCancel;

    // 사이트에서 [강제 중지] → 연결 프로그램이 cancel.json {id} 를 둔다. 전투 중이면 나가고 끝낸다
    static bool CheckCancel(Run r)
    {
        var path = Path.Combine(Dir, "cancel.json");
        if (!File.Exists(path)) return false;
        string id = "";
        try { id = Str(JsonNode.Parse(File.ReadAllText(path))!.AsObject(), "id", ""); } catch { }
        File.Delete(path);
        if (id != r.id) return false;
        Plugin.L.LogInfo($"[테스트] {r.id} 강제 중지");
        Finish(r, "error", "사용자가 강제로 멈췄어요");
        return true;
    }
    static bool hooked;

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(SkillModel), nameof(SkillModel.OnStartBehaviour)), postfix: new HarmonyMethod(typeof(TestRunner), nameof(AfterStartBehaviour)));
    }

    // ── 매 프레임 ──
    static TestRunner owner;

    void Update()
    {
        if (owner == null) owner = this;
        if (owner != this) return;
        try
        {
            if (!hooked) Hook();
            // 스크린샷은 한 프레임에 한 장만 저장된다 — 테스트가 끝난 뒤에도 남은 것은 마저 찍는다
            if (shotQ.Count > 0) ScreenCapture.CaptureScreenshot(shotQ.Dequeue());
            else if (finishing != null && ++finishFrames > 3) { WriteResult(finishing); finishing = null; }
            if (cur == null)
            {
                if (finishing != null || Time.realtimeSinceStartup < nextPoll) return;
                nextPoll = Time.realtimeSinceStartup + 0.5f;
                TryStart();
                return;
            }
            if (Time.realtimeSinceStartup >= nextCancel)
            {
                nextCancel = Time.realtimeSinceStartup + 0.5f;
                if (CheckCancel(cur)) return;
            }
            Step(cur);
        }
        catch (Exception e)
        {
            if (cur != null) Finish(cur, "error", "테스트 실행기 오류: " + e.Message);
            else Plugin.L.LogWarning($"[테스트] {e}");
        }
    }

    static void Hook()
    {
        hooked = true;
        // Unity 로그(게임이 Debug.LogError 로 남기는 것)는 BepInEx 로그에 안 나온다 — 직접 받는다
        Application.add_logMessageReceived(DelegateSupport.ConvertDelegate<Application.LogCallback>(new Action<string, string, LogType>(OnUnityLog)));
        BepInEx.Logging.Logger.Listeners.Add(new BepListener());
    }

    // ── 명령 받기 ──
    static void TryStart()
    {
        var path = Path.Combine(Dir, "cmd.json");
        if (!File.Exists(path)) return;
        // 로그인·로딩 중엔 기다린다 (로비나 전투에서만 시작)
        var sc = GlobalGameManager.Instance != null ? GlobalGameManager.Instance.sceneState : SCENE_STATE.Login;
        if (sc == SCENE_STATE.Login) { PressStart(); return; }
        if (sc != SCENE_STATE.Main && sc != SCENE_STATE.Battle) return;
        JsonObject cmd;
        try
        {
            cmd = JsonNode.Parse(File.ReadAllText(path))!.AsObject();
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[테스트] cmd.json 을 읽지 못했어요: {e.Message}");
            File.Delete(path);
            return;
        }
        File.Delete(path);
        var r = new Run { id = Str(cmd, "id", DateTime.Now.ToString("HHmmss")), cmd = cmd };
        r.outDir = Path.Combine(Dir, "out", r.id);
        Directory.CreateDirectory(r.outDir);
        r.stepAt = r.lastActivity = Time.realtimeSinceStartup;
        cur = r;
        Ev(r, "start", $"테스트 {r.id} 시작");
        WriteStatus(r);
        r.step = Bool(cmd, "reload", true) ? "reload" : "toLobby";
    }

    // 타이틀 화면이면 [게임 시작] 을 대신 누른다 (테스트가 기다리고 있을 때만)
    static float nextStart, nextDiag;
    static void PressStart()
    {
        if (Time.realtimeSinceStartup < nextStart) return;
        nextStart = Time.realtimeSinceStartup + 2;
        var m = UnityEngine.Object.FindObjectOfType<LoginSceneManager>();
        if (m == null || m.trigger_gameStart == null) return;
        // TOUCH TO START 가 떠 있고 입력이 막혀 있지 않을 때만 — 그 전에 누르면 게임이 무시한다
        var touch = m.img_touchToStart != null && m.img_touchToStart.gameObject.activeInHierarchy && m.img_touchToStart.color.a > 0.05f;
        if (!touch)
        {
            if (Time.realtimeSinceStartup > nextDiag) { nextDiag = Time.realtimeSinceStartup + 10; Plugin.L.LogInfo("[테스트] 타이틀 — TOUCH TO START 를 기다리는 중"); }
            return;
        }
        // 약관·데이터 받기 창은 사람이 직접 — 대신 누르지 않는다
        if ((m._userAgreementUI != null && m._userAgreementUI.gameObject.activeInHierarchy) || (m._dataDownloadPopupUI != null && m._dataDownloadPopupUI.gameObject.activeInHierarchy))
        {
            Plugin.L.LogWarning("[테스트] 타이틀에 약관·데이터 받기 창이 떠 있어요 — 게임에서 직접 눌러 주세요");
            nextStart = Time.realtimeSinceStartup + 30;
            return;
        }
        nextStart = Time.realtimeSinceStartup + 20; // 한 번 누르면 로딩이 끝날 때까지 기다린다
        Plugin.L.LogInfo("[테스트] 타이틀 화면 — TOUCH TO START 를 누릅니다");
        try
        {
            var go = m.trigger_gameStart.gameObject;
            var ev = new UnityEngine.EventSystems.PointerEventData(UnityEngine.EventSystems.EventSystem.current) { button = UnityEngine.EventSystems.PointerEventData.InputButton.Left };
            UnityEngine.EventSystems.ExecuteEvents.Execute(go, ev, UnityEngine.EventSystems.ExecuteEvents.pointerDownHandler);
            UnityEngine.EventSystems.ExecuteEvents.Execute(go, ev, UnityEngine.EventSystems.ExecuteEvents.pointerUpHandler);
            UnityEngine.EventSystems.ExecuteEvents.Execute(go, ev, UnityEngine.EventSystems.ExecuteEvents.pointerClickHandler);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[테스트] 시작 누르기 실패: {e.Message}");
        }
    }

    // ── 단계 ──
    static void Step(Run r)
    {
        var now = Time.realtimeSinceStartup;
        var since = now - r.stepAt;
        var gm = GlobalGameManager.Instance;
        var scene = gm != null ? gm.sceneState : SCENE_STATE.Login;
        var timeout = Num(r.cmd, "timeoutSec", 600);
        if (now - r.stepAt > timeout && r.step != "battle") { Finish(r, "timeout", $"'{r.step}' 단계에서 {timeout}초 넘게 기다렸어요" + (r.wait != "" ? $" — {r.wait}" : "")); return; }

        switch (r.step)
        {
            case "reload":
                if (scene == SCENE_STATE.Battle) { ExitBattle(r); Go(r, "reloadWaitLobby"); return; }
                Ev(r, "reload", "8 키 새로고침과 같은 일을 합니다");
                AccessTools.Method(typeof(Lethe.Utils.ModManager), "GenerateModData").Invoke(null, new object[] { true }); // 8 키와 같게 (기본값 parseLaunchFiles: true)
                Singleton<StaticDataManager>.Instance._isDataLoaded = false;
                gm.LoadUserDataAndSetScene(SCENE_STATE.Main);
                Lethe.Patches.Data.LoadCustomLocale(gm.Lang);
                Go(r, "waitLobby");
                return;
            case "reloadWaitLobby":
                if (scene == SCENE_STATE.Main && since > 3) Go(r, "reload");
                return;
            case "toLobby":
                if (scene == SCENE_STATE.Battle) { ExitBattle(r); Go(r, "waitLobby"); return; }
                Go(r, "waitLobby");
                return;
            case "waitLobby":
                // 새로고침 직후엔 장면이 아직 Main 이라 데이터가 다 읽히기 전에 지나가 버린다
                // 새로고침 직후엔 장면이 아직 Main 이라 유저 데이터가 다시 읽히기 전에 지나가 버린다 → 편성이 실제로 만들어지는지 본다
                if (scene != SCENE_STATE.Main || since < 4 || !LobbyReady()) return;
                if (now < r.nextReadyCheck) return;
                r.nextReadyCheck = now + 1;
                if (!UserReady(out var why))
                {
                    if (why != r.wait) { r.wait = why; WriteStatus(r); }
                    return;
                }
                Ev(r, "lobby", "로비 준비됨");
                if (Bool(r.cmd, "loadCheck", true)) LoadCheck(r);
                if (r.cmd["battle"] is JsonValue jb && jb.TryGetValue<bool>(out var b) && !b) { Finish(r, Fails(r) ? "fail" : "ok", ""); return; }
                Enter(r);
                Go(r, "waitBattle");
                return;
            case "waitBattle":
                if (scene == SCENE_STATE.Battle && Stage() != null) { Ev(r, "battle", "전투 장면 들어옴"); r.lastActivity = now; Go(r, "battle"); }
                else if (since > 90) Finish(r, "fail", "90초 안에 전투에 못 들어갔어요 (편성·encounter.json 확인)");
                return;
            case "battle":
                StepLater(r);
                Battle(r, now);
                return;
            case "exiting":
                if (scene == SCENE_STATE.Main || since > 30) Done(r);
                return;
        }
    }

    static void Go(Run r, string step)
    {
        r.step = step;
        r.stepAt = Time.realtimeSinceStartup;
        WriteStatus(r);
    }

    static bool UserReady(out string why)
    {
        why = "";
        try
        {
            var f = new PlayerUnitDataMediator(null).CreateFormation(new SupportDataManager((SupportDataManager.RegisterType)0));
            if (f == null || f.GetPersonalityIdList().Count == 0) { why = "유저 데이터(편성)를 다시 읽는 중"; return false; }
            return true;
        }
        catch (Exception e) { why = "편성을 아직 못 만듦: " + e.Message; return false; }
    }

    internal static bool LobbyReady()
    {
        var ui = SingletonBehavior<UIController>.Instance;
        return ui != null && ui.GetCurrentPresenter() != null;
    }

    static StageController Stage()
    {
        try { return Singleton<StageController>.Instance; } catch { return null; }
    }

    // ── 전투 들어가기 ──
    static void Enter(Run r)
    {
        var stageId = (int)Num(r.cmd, "stage", Playground);
        var stage = Singleton<StaticDataManager>.Instance.storyBattleStageList.GetStage(stageId);
        if (stage == null) { Finish(r, "fail", $"스테이지 {stageId} 를 못 찾았어요 (encounter.json 이 비었거나 깨짐)"); return; }
        var formation = new PlayerUnitDataMediator(null).CreateFormation(new SupportDataManager((SupportDataManager.RegisterType)0));
        if (r.cmd["party"] is JsonArray party) SetParty(r, formation, party);
        var ids = formation.GetPersonalityIdList();
        var list = new List<int>();
        for (var i = 0; i < ids.Count; i++) list.Add(ids[i]);
        // 모습(Appearance) 파일이 게임에 없으면 전투가 아군·적을 만들다 멈춘다 — 들어가기 전에 막는다
        var missing = MissingAppearances(stage, formation);
        if (missing.Count > 0) { Finish(r, "fail", "게임에 없는 모습 파일이 있어 전투에 안 들어갔어요 — " + string.Join(", ", missing)); return; }
        Ev(r, "enter", $"스테이지 {stageId} 로 들어갑니다 — 편성 {string.Join(",", list)}");
        var start = new StoryBattleStartData(new NodeIdInfoSet(0, 0, 0, stage.ID, (CLEARNODE_STATE)0), (STAGE_TYPE)0);
        GlobalGameManager.Instance.EnterStageWithoutPartData(start.Cast<IBattleStartData>(), true, stage, (STAGE_TYPE)0,
            new Il2CppSystem.Collections.Generic.List<AbnormalityUnlockInformationFormat>(), formation, null);
    }

    // 인격 ID 는 1CCNN (CC = 수감자 번호). 같은 수감자 자리의 인격을 바꾸고 참여시킨다
    static void SetParty(Run r, PlayerUnitFormation f, JsonArray party)
    {
        var units = f.GetFormationDetailInfos();
        foreach (var n in party)
        {
            if (n is not JsonObject p) continue;
            var pid = (int)Num(p, "personality", 0);
            if (pid <= 0) continue;
            var ch = CharOf(pid);
            PlayerUnitData u = null;
            // 자리는 지금 인격의 진짜 수감자 번호로 찾는다 — 모드 인격은 ID 숫자와 수감자가 다를 수 있다
            for (var i = 0; i < units.Count; i++)
                if (units[i] != null && CharOf(units[i].PersonalityId) == ch) u = units[i];
            if (u == null) { Err(r, "party", $"수감자 {ch} 자리를 편성에서 못 찾았어요 (인격 {pid})"); continue; }
            u.SetPersonality(pid, (int)Num(p, "level", 60), (int)Num(p, "sync", 4), false, false, SUPPORT_PERSONALITY_TYPE.NONE);
            if (!u.IsParticipated)
            {
                var order = 0;
                for (var i = 0; i < units.Count; i++) if (units[i] != null && units[i].IsParticipated) order++;
                u.UpdateParticipationWithOrder(true, order + 1);
            }
            Ev(r, "party", $"수감자 {ch} → 인격 {pid}");
        }
    }

    // ── 모습 파일 확인 ──
    // 게임의 AddressableManager.AssetExists(label, 이름) 로 본다. 모습 종류별 label 은 아는 모습(기본 인격·적)으로 한 번 찾아 둔다
    static readonly string[] labelCands = { "SD_Personality", "SD_Character", "SD_CharacterAppearance", "SD_Abnormality", "SD_Enemy", "SD_Appearance", "SD_Unit", "SD_Monster", "SD_Abno", "SD", "Character", "CharacterAppearance", "Appearance", "SD_Prefab" };
    static string personaLabel, enemyLabel;
    static bool probed;

    static bool Exists(string label, string name)
    {
        if (OldEventHas(label + "/" + name + ".prefab")) return true;
        try { return Addressable.AddressableManager.Instance.AssetExists<GameObject>(label, name); }
        catch { return false; }
    }

    // 옛 이벤트 플러그인(LetheOldEvents)이 붙인 주소록(LetheOld_*)에 있는 모습인가
    static bool OldEventHas(string key)
    {
        try
        {
            var e = UnityEngine.AddressableAssets.Addressables.ResourceLocators.GetEnumerator().Cast<Il2CppSystem.Collections.IEnumerator>();
            while (e.MoveNext())
            {
                var loc = e.Current.Cast<UnityEngine.AddressableAssets.ResourceLocators.IResourceLocator>();
                if (loc.LocatorId.StartsWith("LetheOld_") && loc.Locate(key, null, out var found) && found != null) return true;
            }
        }
        catch { }
        return false;
    }

    static string FindLabel(string sample, List<string> log)
    {
        if (string.IsNullOrEmpty(sample)) return null;
        foreach (var l in labelCands)
        {
            var ok = Exists(l, sample);
            log.Add($"{l}/{sample} = {ok}");
            if (ok) return l;
        }
        return null;
    }

    static void Probe(StaticDataManager sdm)
    {
        if (probed) return;
        probed = true;
        var log = new List<string>();
        personaLabel = FindLabel(sdm.PersonalityStaticDataList.GetData(10101)?.appearance, log);
        // 적은 늘 있는 1장 적(8524·8538 등)으로
        foreach (var id in new[] { 8524, 8538, 8001, 8002 })
        {
            var app = sdm.EnemyUnitList.GetData(id)?.appearance ?? sdm.AbnormalityUnitList.GetData(id)?.appearance;
            enemyLabel = FindLabel(app, log);
            if (enemyLabel != null) break;
        }
        log.Add($"personaLabel={personaLabel} enemyLabel={enemyLabel}");
        try { Directory.CreateDirectory(Dir); File.WriteAllLines(Path.Combine(Dir, "appearance-probe.txt"), log); } catch { }
    }

    static List<string> MissingAppearances(StageStaticData stage, PlayerUnitFormation f)
    {
        var miss = new List<string>();
        var sdm = Singleton<StaticDataManager>.Instance;
        Probe(sdm);
        void Need(string what, string label, string app)
        {
            // label 을 못 찾았으면(키 모양을 모름) 검사하지 않는다 — 괜히 막지 않게
            if (label == null || string.IsNullOrEmpty(app) || LetheHasAppearance(app) || Exists(label, app)) return;
            if (labelCands.Any(l => l != label && Exists(l, app))) return;
            var s = $"{what}: {app}";
            if (!miss.Contains(s)) miss.Add(s);
        }
        var units = f.GetFormationDetailInfos();
        for (var i = 0; i < units.Count; i++)
        {
            var u = units[i];
            if (u == null || !u.IsParticipated) continue;
            var d = sdm.PersonalityStaticDataList.GetData(u.PersonalityId);
            if (d != null) Need($"인격 {u.PersonalityId}", personaLabel, d.appearance);
        }
        var waves = stage.waveList;
        for (var w = 0; w < waves.Count; w++)
        {
            var ul = waves[w].unitList;
            for (var i = 0; i < ul.Count; i++)
            {
                var id = ul[i].unitID;
                var e = sdm.EnemyUnitList.GetData(id);
                if (e != null) { Need($"적 {id}", enemyLabel, e.appearance); continue; }
                var a = sdm.AbnormalityUnitList.GetData(id);
                if (a != null) Need($"적 {id}", enemyLabel, a.appearance);
            }
        }
        return miss;
    }

    // 모드가 만든 모습은 Addressables 에 없다: !motions_ 같은 '!' 이름, Lethe mods/*/custom_appearance 안의 것
    static bool LetheHasAppearance(string app)
    {
        if (app.StartsWith("!")) return true;
        try
        {
            var mods = Path.Combine(Path.GetDirectoryName(LetheMain.EncounterConfig)!, "mods");
            foreach (var d in Directory.GetDirectories(mods, "custom_appearance", SearchOption.AllDirectories))
                foreach (var f in Directory.EnumerateFileSystemEntries(d, "*", SearchOption.AllDirectories))
                    if (Path.GetFileName(f).IndexOf(app, StringComparison.OrdinalIgnoreCase) >= 0) return true;
            if (CustomSkins.InBundles(mods, app)) return true;
        }
        catch { }
        return false;
    }

    static int CharOf(int pid)
    {
        var d = Singleton<StaticDataManager>.Instance.PersonalityStaticDataList.GetData(pid);
        return d != null && d.characterId > 0 ? d.characterId : pid / 100 % 100;
    }

    // ── 전투 중 ──
    static void Battle(Run r, float now)
    {
        var sc = Stage();
        var scene = GlobalGameManager.Instance.sceneState;
        if (sc == null || scene != SCENE_STATE.Battle) { Ev(r, "left", "전투 장면을 벗어났어요"); Finish(r, Fails(r) ? "fail" : "ok", ""); return; }
        var phase = sc.Phase;
        var round = sc.GetCurrentRound();
        if (round != r.round) { r.round = round; r.lastActivity = now; Ev(r, "round", $"{round} 라운드"); }
        if (phase != r.lastPhase) { r.lastPhase = phase; r.lastActivity = now; }

        if (phase == STAGE_PHASE.END_STAGE || phase == STAGE_PHASE.BEFORE_END_STAGE)
        {
            Ev(r, "end", $"전투 끝 ({sc.GetBattleResultState()})");
            Finish(r, Fails(r) ? "fail" : "ok", "");
            return;
        }
        if (phase == STAGE_PHASE.WAIT_COMMAND)
        {
            r.lastActivity = now;
            if (r.commandSince < 0) r.commandSince = now;
            if (r.lastRoundHandled == round && r.prepAt >= 0)
            {
                if (now - r.prepAt < 1.5f || now < uiHold) return;
                r.prepAt = -1;
                Finalize(r, round);
                return;
            }
            if (r.lastRoundHandled == round)
            {
                // 눌렀는데 전투가 안 시작되면 다시 누른다
                if (now - r.startedAt < 4) return;
                if (++r.startTries > 4) { Shot(r, $"r{round}-nostart"); Finish(r, "fail", $"{round} 라운드 전투 시작이 안 눌려요 (스킬이 다 안 골라졌을 수 있음)"); return; }
                Ev(r, "retry", $"{round} 라운드 전투 시작을 다시 누릅니다 ({r.startTries})");
                PressBattleStart(r);
                return;
            }
            var maxRounds = (int)Num(r.cmd, "rounds", 3);
            if (round > maxRounds) { Ev(r, "done", $"{maxRounds} 라운드까지 했어요"); Finish(r, Fails(r) ? "fail" : "ok", ""); return; }
            // TURN 글자가 지나가고 지휘 화면이 다 뜰 때까지 기다린다
            if (now - r.commandSince < 3.5f) return;
            r.lastRoundHandled = round;
            r.startTries = 0;
            Shot(r, $"r{round}-command");
            Command(r, round);
            return;
        }
        r.commandSince = -1;
        // 전투 중 스토리(전투 이벤트·원작 story.others)는 사람이 대사를 넘겨야 끝난다 — 시험에선 1초마다 넘긴다 (첫 화면만 찍음)
        if (now >= r.nextDig)
        {
            r.nextDig = now + 1f;
            try
            {
                var bs = SingletonBehavior<BattleSceneStoryManager>.Instance;
                var sm = bs != null ? bs._storyManager : null;
                if (sm != null && sm.gameObject.activeInHierarchy)
                {
                    if (r.storyShots < 6 && r.storyShots % 2 == 0) Shot(r, $"r{round}-story{r.storyShots / 2 + 1}");
                    r.storyShots++;
                    bs.SetNextDig(true);
                    r.lastActivity = now;
                }
            }
            catch (Exception e) { Err(r, "story", $"전투 중 스토리 넘기기 실패: {e.Message}"); r.nextDig = now + 30; }
        }
        // 멈춤: 전투 단계가 끝나지 않음. 게임은 라운드 시작 때 계산(스킬 후크·HP)을 한꺼번에 끝내고 연출만 재생하므로
        // 후크로는 진행을 알 수 없다 — 보통 라운드 연출은 20~45초라 기본 75초
        var stall = Num(r.cmd, "stallSec", 75);
        if (now - r.lastActivity > stall)
        {
            Shot(r, $"r{round}-stall");
            var acts = string.Join(", ", r.roundUsed);
            Finish(r, "stall", $"{round} 라운드 {phase} 단계가 {stall}초 넘게 안 끝났어요 — 전투가 멈춤. 이 라운드의 행동(순서대로): {acts}");
        }
    }

    // 전투 시작: 처음엔 화면의 시작 버튼과 같은 함수, 안 되면 다른 길로 (몇 번째 시도인지에 따라)
    static void PressBattleStart(Run r)
    {
        var ui = SingletonBehavior<BattleUIRoot>.Instance;
        var op = ui != null ? ui.NewOperationController : null;
        r.startedAt = Time.realtimeSinceStartup;
        try
        {
            Ev(r, "diag", $"지휘 화면 {(op == null ? "없음" : op.gameObject.activeInHierarchy ? "켜짐" : "꺼짐")} · 다 고름 {Try(() => op.IsSelectedAll())} · 빈칸 {Try(() => op.IsSelectedEmpty())} · 단계 {Stage()?.Phase}");
            switch (r.startTries)
            {
                case 0:
                case 1:
                    // 화면의 [전투 시작] 이 결국 부르는 함수 — 고른 스킬이 그대로 간다
                    op.CompleteCommand(false);
                    break;
                case 2:
                    op.StartBattle();
                    break;
                default:
                    Stage().CompleteCommand();
                    break;
            }
        }
        catch (Exception e)
        {
            Err(r, "start", $"전투 시작 누르기 실패({r.startTries}): {e.Message}");
        }
    }

    static string Try(Func<bool> f)
    {
        try { return f() ? "예" : "아니오"; } catch (Exception e) { return "오류 " + e.GetType().Name; }
    }

    // 이번 라운드 스킬 고르기. cmd.actions = [[ {unit, skill}, ... ], ...] (라운드 순) / 없거나 "auto" 면 승률 자동
    // 1단계: 지정한 스킬을 이번 손패에 넣고(그 슬롯의 보이는 스킬을 전부 그 스킬로), 게임의 '승률' 자동 고르기를 켠다.
    //   자동 고르기는 다음 프레임들에 걸쳐 채우므로 1.5초 뒤 Finalize 에서 수비·EGO 를 얹고 전투를 시작한다.
    static void Command(Run r, int round)
    {
        var bom = SingletonBehavior<BattleObjectManager>.Instance;
        var ui = SingletonBehavior<BattleUIRoot>.Instance;
        var op = ui != null ? ui.NewOperationController : null;
        var plan = new List<JsonObject>();
        if (r.cmd["actions"] is JsonArray all && all.Count > 0)
        {
            var rr = all[Math.Min(round - 1, all.Count - 1)];
            if (rr is JsonArray arr) { foreach (var a in arr) if (a is JsonObject o) plan.Add(o); }
            else if (rr is JsonObject one) plan.Add(one);
        }
        r.late.Clear();
        Dante(r, round);
        var players = bom.GetAliveList(false, UNIT_FACTION.PLAYER);
        var picked = 0;
        for (var i = 0; i < players.Count; i++)
        {
            var u = players[i];
            var mine = plan.Where(p => (int)Num(p, "unit", 0) == u.GetOriginUnitID()).ToList();
            var slots = u.GetSinActionList();
            for (var s = 0; s < slots.Count && s < mine.Count; s++)
            {
                var want = mine[s]["skill"]?.ToString() ?? "auto";
                if (want == "auto") continue;
                if (want == "defense" || want.StartsWith("ego:")) { r.late.Add((u.GetOriginUnitID(), s, want)); continue; }
                if (Force(r, u, slots[s], want)) picked++;
            }
        }
        try
        {
            op.AutoSelectManager.SetWinRateToggle(true);
            ui.UpdateOperationControllerForAutoSelect();
        }
        catch (Exception e)
        {
            Err(r, "pick", "자동 고르기 실패: " + e.Message);
        }
        Ev(r, "command", $"{round} 라운드 — 스킬 지정 {picked}개{(r.late.Count > 0 ? $", 수비·EGO {r.late.Count}개는 다음에" : "")}, 나머지는 게임 자동(승률)");
        r.prepAt = Time.realtimeSinceStartup;
    }

    // 빛의 묘목 능력 쓰기. cmd.dante = [{round, id, target?(인격 ID — 대상 고르는 능력)}]
    static void Dante(Run r, int round)
    {
        if (r.cmd["dante"] is not JsonArray all) return;
        foreach (var n in all)
        {
            if (n is not JsonObject d || (int)Num(d, "round", 1) != round) continue;
            var id = (int)Num(d, "id", 0);
            try
            {
                var m = Stage().DanteAbilityManager;
                DanteAbilityModel model = null;
                var list = m.GetDanteAbilities();
                for (var i = 0; i < list.Count; i++) if (list[i].GetID() == id) model = list[i];
                if (model == null) { Err(r, "dante", $"능력 {id} 가 이번 전투 목록에 없어요"); continue; }
                if (Bool(d, "ui", false))
                {
                    // 빛의 묘목 창을 열어 그 능력의 세피라를 누르고 찍기만 한다 (쓰지는 않음)
                    var ui = UnityEngine.Object.FindObjectOfType<DanteAbilityUIController>(true);
                    if (ui == null) { Err(r, "dante", "빛의 묘목 창(DanteAbilityUIController)을 못 찾았어요"); continue; }
                    ui.SetActivePopup(true);
                    ui.UpdatePopup();
                    var icons = ui._sepiraIconList;
                    var names = new List<string>();
                    var sep = model.GetStaticData().GetSpira();
                    for (var i = 0; i < icons.Count; i++)
                    {
                        names.Add($"{icons[i].GetSepira()}{(icons[i]._isActive ? "" : "(꺼짐)")}");
                        if (icons[i].GetSepira() == sep) ui.OnClickSepiraButton(icons[i]);
                    }
                    var slots = ui._showAbilitySlotList;
                    var shown = new List<string>();
                    for (var i = 0; i < slots.Count; i++)
                    {
                        var sm = slots[i]._danteAbilityModel;
                        shown.Add($"{sm?.GetID()}{(slots[i].gameObject.activeInHierarchy ? "" : "(숨김)")}");
                        if (sm != null && sm.GetID() == id) { var sl = slots[i]; laterDo.Add((Time.realtimeSinceStartup + 0.4f, () => ui.OnClickAbilityButton(sl))); }
                    }
                    Ev(r, "dante", $"빛의 묘목 창 — 세피라 칸 [{string.Join(", ", names)}], 능력 {id} 는 {sep} · 그 칸의 능력 [{string.Join(", ", shown)}]");
                    // 목록이 길면 아래 칸은 가려진다 — 고른 칸이 보이게 끝까지 내린다
                    var sr = ui.GetComponentsInChildren<UnityEngine.UI.ScrollRect>(true);
                    for (var i = 0; i < sr.Length; i++) sr[i].verticalNormalizedPosition = 0;
                    var t0 = Time.realtimeSinceStartup;
                    later.Add((t0 + 1.0f, $"r{round}-dante{id}"));
                    uiHold = t0 + 1.2f;
                    if (Bool(d, "confirm", false))
                    {
                        // [발동] 을 누른 것과 같게 — 세피라에 따라 대상 고르기 창이 뜬다
                        laterDo.Add((t0 + 1.3f, () => ui.OnClickConfirm()));
                        later.Add((t0 + 2.8f, $"r{round}-dante{id}-confirm"));
                        uiHold = t0 + 3.2f;
                    }
                    continue;
                }
                var target = (int)Num(d, "target", 0);
                if (target > 0)
                {
                    var units = SingletonBehavior<BattleObjectManager>.Instance.GetAliveList(false, UNIT_FACTION.PLAYER);
                    for (var i = 0; i < units.Count; i++) if (units[i].GetOriginUnitID() == target) model.OnSelectTargetUnit(units[i], 0);
                }
                m.ActivateDanteAbility(model.GetStaticData().GetSpira(), id);
                Ev(r, "dante", $"{round} 라운드 — 빛의 묘목 {id} 씀 (남은 횟수 {m.GetRemainedCount(true)})");
            }
            catch (Exception e)
            {
                Err(r, "dante", $"능력 {id} 쓰기 실패: {e.Message}");
            }
        }
    }

    static void Finalize(Run r, int round)
    {
        try
        {
            var dui = UnityEngine.Object.FindObjectOfType<DanteAbilityUIController>(true);
            if (dui != null) { dui.CloseAllDanteAbilityUIs(); if (dui.IsPopupActive()) dui.SetActivePopup(false); }
        }
        catch { }
        var bom = SingletonBehavior<BattleObjectManager>.Instance;
        var players = bom.GetAliveList(false, UNIT_FACTION.PLAYER);
        foreach (var (unit, slot, want) in r.late)
            for (var i = 0; i < players.Count; i++)
            {
                var u = players[i];
                if (u.GetOriginUnitID() != unit) continue;
                var slots = u.GetSinActionList();
                if (slot < slots.Count) Pick(r, u, slots[slot], want);
            }
        Shot(r, $"r{round}-picked");
        PressBattleStart(r);
        r.lastActivity = Time.realtimeSinceStartup;
    }

    // 슬롯에 보이는 스킬을 전부 원하는 스킬로 바꿔서 자동 고르기가 그걸 고르게 한다
    static bool Force(Run r, BattleUnitModel u, SinActionModel sa, string want)
    {
        var id = SkillId(u, want);
        if (id <= 0) { Err(r, "pick", $"{u.GetOriginUnitID()} 의 스킬 '{want}' 를 모르겠어요"); return false; }
        try
        {
            var list = sa.currentSinList;
            var ids = new List<int>();
            for (var i = 0; i < list.Count; i++) ids.Add(list[i].SkillID);
            foreach (var cur in ids.Distinct()) if (cur != id) sa.ReplaceSkillOneAtoBForCurrentSinOnly(cur, id);
            Ev(r, "pick", $"{u.GetOriginUnitID()} 스킬 {id} ({want})");
            return true;
        }
        catch (Exception e)
        {
            Err(r, "pick", $"{u.GetOriginUnitID()} 스킬 {id} 넣기 실패: {e.Message}");
            return false;
        }
    }

    // skill: "S1"~"S3"(인격 스킬 목록 순서) · 스킬 ID · "defense" · "ego:<EGO ID>" · "auto"
    static bool Pick(Run r, BattleUnitModel u, SinActionModel sa, string want)
    {
        try
        {
            if (want == "defense")
            {
                sa.EquipDefenseSin();
                Ev(r, "pick", $"{u.GetOriginUnitID()} 수비 스킬");
                return true;
            }
            if (want.StartsWith("ego:"))
            {
                var ego = u.GetEgoModel(int.Parse(want[4..]));
                if (ego == null) { Err(r, "pick", $"{u.GetOriginUnitID()} 에 EGO {want[4..]} 가 없어요"); return false; }
                sa.EquipEgoSin(ego, false, false);
                sa.AddTargetForWinRateAuto();
                Ev(r, "pick", $"{u.GetOriginUnitID()} EGO {want[4..]}");
                return true;
            }
            var id = SkillId(u, want);
            if (id <= 0) { Err(r, "pick", $"{u.GetOriginUnitID()} 의 스킬 '{want}' 를 모르겠어요"); return false; }
            var list = sa.currentSinList;
            UnitSinModel sin = null;
            for (var i = 0; i < list.Count; i++) if (list[i].SkillID == id) sin = list[i];
            if (sin == null && list.Count > 0)
            {
                // 이번 손패에 없으면 첫 칸을 그 스킬로 바꿔 넣는다
                sa.ReplaceSkillOneAtoBForCurrentSinOnly(list[0].SkillID, id);
                list = sa.currentSinList;
                for (var i = 0; i < list.Count; i++) if (list[i].SkillID == id) sin = list[i];
            }
            if (sin == null) { Err(r, "pick", $"{u.GetOriginUnitID()} 슬롯에 스킬 {id} 를 못 넣었어요"); return false; }
            try { sa.DeSelectSin(); } catch { }
            sa.SelectSin(sin);
            sa.AddTargetForWinRateAuto();
            Ev(r, "pick", $"{u.GetOriginUnitID()} 스킬 {id}");
            return true;
        }
        catch (Exception e)
        {
            Err(r, "pick", $"{u.GetOriginUnitID()} '{want}' 고르기 실패: {e.Message}");
            return false;
        }
    }

    static int SkillId(BattleUnitModel u, string want)
    {
        if (int.TryParse(want, out var id)) return id;
        if (want.Length == 2 && (want[0] == 'S' || want[0] == 's') && char.IsDigit(want[1]))
        {
            var n = want[1] - '0';
            var skills = u.GetSkillList();
            var ids = new List<int>();
            for (var i = 0; i < skills.Count; i++) ids.Add(skills[i].GetID());
            ids.Sort();
            return n >= 1 && n <= ids.Count ? ids[n - 1] : -1;
        }
        return -1;
    }

    // ── 행동 기록 ──
    static void AfterStartBehaviour(BattleActionModel action, SkillModel __instance)
    {
        var r = cur;
        if (r == null || r.step != "battle") return;
        try
        {
            var u = action.Model;
            if (r.roundUsedOf != r.round) { r.roundUsed.Clear(); r.roundUsedOf = r.round; }
            r.roundUsed.Add($"{u.GetOriginUnitID()}:{__instance.GetID()}");
            r.used.Add(new { round = r.round, unit = u.GetOriginUnitID(), skill = __instance.GetID(), t = Math.Round(Time.realtimeSinceStartup, 2) });
            r.lastUsed = $"유닛 {u.GetOriginUnitID()} 스킬 {__instance.GetID()}";
            if (Str(r.cmd, "shots", "skill") == "skill") Shot(r, $"r{r.round}-{u.GetOriginUnitID()}-{__instance.GetID()}");
            // "skillShots": [초, …] — 스킬이 시작되고 그만큼 지난 때마다 한 장씩 더 (모션 중간 확인용)
            if (r.cmd["skillShots"] is JsonArray ss)
                foreach (var x in ss)
                    if (x is JsonValue xv && xv.TryGetValue<double>(out var sec))
                        later.Add((Time.realtimeSinceStartup + (float)sec, $"r{r.round}-{u.GetOriginUnitID()}-{__instance.GetID()}-{sec:0.00}s"));
        }
        catch { }
    }


    // ── 데이터가 게임에 들어갔는지 (전투 없이) ──
    static void LoadCheck(Run r)
    {
        if (r.cmd["expect"] is not JsonObject ex) return;
        var sdm = Singleton<StaticDataManager>.Instance;
        var res = new List<object>();
        void Check(string kind, int id, Func<bool> ok)
        {
            bool good;
            try { good = ok(); } catch { good = false; }
            res.Add(new { kind, id, ok = good });
            if (!good) Err(r, "load", $"{kind} {id} 가 게임에 안 들어갔어요");
        }
        foreach (var id in Ids(ex, "personality")) Check("personality", id, () => sdm.PersonalityStaticDataList.GetData(id) != null);
        foreach (var id in Ids(ex, "skill")) Check("skill", id, () => sdm.SkillList.GetData(id) != null);
        foreach (var id in Ids(ex, "enemy")) Check("enemy", id, () => sdm.EnemyUnitList.GetData(id) != null);
        foreach (var id in Ids(ex, "passive")) Check("passive", id, () => sdm.PassiveList.GetData(id) != null);
        File.WriteAllText(Path.Combine(r.outDir, "load.json"), JsonSerializer.Serialize(res));
        Ev(r, "load", $"데이터 확인 {res.Count}건");
    }

    static IEnumerable<int> Ids(JsonObject o, string k) =>
        o[k] is JsonArray a ? a.Select(x => (int)(x?.GetValue<double>() ?? 0)).Where(x => x > 0) : Enumerable.Empty<int>();

    // ── 끝내기 ──
    static void ExitBattle(Run r)
    {
        try
        {
            Stage()?.EndStageForcely();
            Ev(r, "exit", "전투를 끝냈어요");
        }
        catch (Exception e)
        {
            Err(r, "exit", "전투 끝내기 실패: " + e.Message);
        }
    }

    static void Finish(Run r, string status, string reason)
    {
        if (r.status != "") return;
        r.status = status;
        r.reason = reason;
        if (reason != "") Ev(r, status, reason);
        if (GlobalGameManager.Instance?.sceneState == SCENE_STATE.Battle && Bool(r.cmd, "exit", true) && status != "stall")
        {
            ExitBattle(r);
            Go(r, "exiting");
            return;
        }
        Done(r);
    }

    static void Done(Run r)
    {
        try { SingletonBehavior<BattleUIRoot>.Instance?.NewOperationController?.AutoSelectManager?.SetWinRateToggle(false); } catch { }
        cur = null;
        finishing = r; // 남은 스크린샷을 다 찍은 뒤에 result.json 을 쓴다 (연결 프로그램은 그걸 보고 올린다)
        finishFrames = 0;
        Plugin.L.LogInfo($"[테스트] {r.id} 끝: {r.status} {r.reason}");
    }

    // 전투 중에 난 오류가 있으면 실패 (모드 읽기 오류는 errors 에 남기만 한다)
    static bool Fails(Run r) => r.battleErrors > 0;

    // ── 기록 ──
    static void Ev(Run r, string kind, string msg)
    {
        r.events.Add(new { t = Math.Round(Time.realtimeSinceStartup, 2), step = r.step, kind, msg });
        Plugin.L.LogInfo($"[테스트] {msg}");
        WriteStatus(r);
    }

    // 원작 게임이 늘 내는 오류 (모드와 무관) — 결과에는 따로 센다
    static readonly string[] Noise =
    {
        "doesn't have a texture property '_MainTex'",
        "Coroutine couldn't be started because",
        "Coroutine 'EndDialogDelay' couldn't be started", // 시험이 전투 중 스토리 대사를 자동으로 넘길 때 마지막 줄에서 남
        "[SoundMod]",
        "Bank not exists",
        "_currentLine is null",
    };
    // 모듈러(ModularSkillScripts) 스크립트는 게임이 먼저 못 알아보고 오류를 낸 뒤 모듈러가 처리한다 — 정상
    static bool ModularNoise(string msg) => msg.Contains("Modular/") && (msg.StartsWith("GetType Error") || msg.Contains("require-condition.json"));

    static void Err(Run r, string source, string msg)
    {
        if (Noise.Any(n => msg.Contains(n)) || ModularNoise(msg) || (r.cmd["ignore"] is JsonArray ig && ig.Any(x => x != null && msg.Contains(x.ToString()))))
        {
            r.noise++;
            return;
        }
        var key = source + "|" + msg;
        r.errorCount.TryGetValue(key, out var n);
        r.errorCount[key] = n + 1;
        if (n > 0) return; // 같은 오류는 횟수만 센다 (매 프레임 쏟아지는 것)
        if (r.step == "battle") r.battleErrors++;
        r.errors.Add(new { t = Math.Round(Time.realtimeSinceStartup, 2), round = r.round, step = r.step, source, msg = msg.Length > 4000 ? msg[..4000] : msg });
    }

    static readonly List<(float at, string name)> later = new();
    static readonly List<(float at, Action act)> laterDo = new();
    static float uiHold;

    static float nextEvery;

    static void StepLater(Run r)
    {
        // "shotEvery": 초 — 전투 내내 이 간격으로 찍기 (모션 중간 확인용, maxShots 까지)
        var every = (float)Num(r.cmd, "shotEvery", 0);
        if (every > 0 && Time.realtimeSinceStartup >= nextEvery)
        {
            nextEvery = Time.realtimeSinceStartup + every;
            Shot(r, $"r{r.round}-t{Time.realtimeSinceStartup:0.00}");
        }
        for (var i = later.Count - 1; i >= 0; i--)
            if (Time.realtimeSinceStartup >= later[i].at) { Shot(r, later[i].name); later.RemoveAt(i); }
        for (var i = laterDo.Count - 1; i >= 0; i--)
        {
            if (Time.realtimeSinceStartup < laterDo[i].at) continue;
            var act = laterDo[i].act;
            laterDo.RemoveAt(i);
            try { act(); } catch (Exception e) { Err(r, "later", e.Message); }
        }
    }

    static void Shot(Run r, string name)
    {
        if (Str(r.cmd, "shots", "skill") == "none" || r.shotN >= (int)Num(r.cmd, "maxShots", 40)) return;
        var file = $"{++r.shotN:D3}-{name}.png";
        shotQ.Enqueue(Path.Combine(r.outDir, file));
        r.shots.Add(file);
    }

    static void WriteStatus(Run r)
    {
        try { File.WriteAllText(Path.Combine(Dir, "status.json"), JsonSerializer.Serialize(new { id = r.id, step = r.step, round = r.round, status = r.status, wait = r.wait })); } catch { }
    }

    static void WriteResult(Run r)
    {
        var counts = r.errorCount.Select(kv => new { key = kv.Key, count = kv.Value }).Where(x => x.count > 1).ToList();
        var json = JsonSerializer.Serialize(new
        {
            id = r.id,
            status = r.status,
            reason = r.reason,
            rounds = r.round,
            used = r.used,
            errors = r.errors,
            repeated = counts,
            ignoredNoise = r.noise,
            shots = r.shots,
            events = r.events,
        }, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
        File.WriteAllText(Path.Combine(r.outDir, "result.json"), json);
        WriteStatus(r);
    }

    // ── 오류 받기 ──
    static void OnUnityLog(string msg, string stack, LogType type)
    {
        var r = cur;
        if (r == null || (type != LogType.Error && type != LogType.Exception && type != LogType.Assert)) return;
        Err(r, "unity", stack != null && stack.Length > 0 ? msg + "\n" + Head(stack, 8) : msg);
    }

    static string Head(string s, int lines) => string.Join("\n", s.Split('\n').Take(lines));

    class BepListener : BepInEx.Logging.ILogListener
    {
        public BepInEx.Logging.LogLevel LogLevelFilter => BepInEx.Logging.LogLevel.Error | BepInEx.Logging.LogLevel.Fatal;
        public void LogEvent(object sender, BepInEx.Logging.LogEventArgs e)
        {
            var r = cur;
            if (r == null || (e.Level & (BepInEx.Logging.LogLevel.Error | BepInEx.Logging.LogLevel.Fatal)) == 0) return;
            if (e.Source.SourceName == "Unity") return; // Unity 로그는 OnUnityLog 가 이미 받음
            Err(r, e.Source.SourceName, Head(e.Data?.ToString() ?? "", 12));
        }
        public void Dispose() { }
    }

    // ── 작은 도우미 ──
    static string Str(JsonObject o, string k, string d) => o[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s : d;
    static double Num(JsonObject o, string k, double d) => o[k] is JsonValue v && v.TryGetValue<double>(out var n) ? n : d;
    static bool Bool(JsonObject o, string k, bool d) => o[k] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : d;
}
