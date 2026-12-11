// 끝난 이벤트 되살리기 — LetheHotEnums 에서 떼어 낸 플러그인.
// 모드 폴더에 old_catalog · old_subchapters 가 있는 사람에게만 연결 프로그램이 깔아 주고,
// 깔려 있어도 그 폴더가 없으면 게임 함수를 하나도 가로채지 않는다.
// 게임 업데이트로 가로챌 함수가 없어지면 그 기능 전체를 끄고 letheide-test/oldevents.json 에 적는다 (연결 프로그램이 읽어 알린다).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using BepInEx;
using BepInEx.Unity.IL2CPP;
using HarmonyLib;
using Il2CppInterop.Runtime.Injection;
using MainUI;
using UnityEngine;
using UnityEngine.AddressableAssets.ResourceLocators;

namespace LetheOldEvents;

[BepInPlugin("LetheOldEvents", "Lethe Old Events", "0.1.3")]
[BepInDependency("Lethe")]
public class Plugin : BasePlugin
{
    internal static BepInEx.Logging.ManualLogSource L;

    static string LetheDir => Path.GetDirectoryName(Lethe.LetheMain.EncounterConfig)!;

    public override void Load()
    {
        L = Log;
        var status = new Dictionary<string, object> { ["version"] = "0.1.3" };
        try
        {
            var mods = Path.Combine(LetheDir, "mods");
            bool want(string name) => Directory.Exists(mods) && Directory.GetDirectories(mods, name, SearchOption.AllDirectories).Length > 0;
            bool cat = want("old_catalog"), sub = want("old_subchapters");
            status["catalog"] = cat;
            status["subchapters"] = sub;
            if (!cat && !sub)
            {
                L.LogInfo("되살릴 옛 이벤트가 없어서 아무것도 안 해요");
                return;
            }
            var missing = Missing(cat, sub);
            status["missing"] = missing;
            if (missing.Count > 0)
            {
                L.LogWarning($"게임이 바뀌어서 옛 이벤트 기능을 껐어요 — 없는 함수: {string.Join(", ", missing)}");
                return;
            }
            var h = new Harmony("LetheOldEvents");
            if (cat) OldCatalog.Patch(h);
            if (sub)
            {
                OldSubchapters.Patch(h);
                try { MapProbe.Patch(h); } catch (Exception e) { L.LogInfo($"지도 진단 준비 실패: {e.Message}"); }
                ClassInjector.RegisterTypeInIl2Cpp<OldEventsTick>();
                AddComponent<OldEventsTick>();
            }
            status["ok"] = true;
        }
        catch (Exception e)
        {
            status["error"] = e.Message;
            L.LogWarning($"옛 이벤트 준비 실패: {e}");
        }
        finally
        {
            try
            {
                var dir = Path.Combine(LetheDir, "letheide-test");
                Directory.CreateDirectory(dir);
                File.WriteAllText(Path.Combine(dir, "oldevents.json"), JsonSerializer.Serialize(status));
            }
            catch { }
        }
    }

    // 가로채거나 부르는 게임 함수가 다 있는지 — 하나라도 없으면 반쯤 걸린 상태로 두지 않고 통째로 끈다
    static List<string> Missing(bool cat, bool sub)
    {
        var need = new List<(string name, MethodBase m)>
        {
            ("LobbyUIPresenter.Initialize", AccessTools.Method(typeof(LobbyUIPresenter), "Initialize")),
        };
        if (cat)
        {
            need.Add(("AddressableManager.AssetExists", AccessTools.Method(typeof(Addressable.AddressableManager), "AssetExists", new[] { typeof(Il2CppSystem.Object) })));
            need.Add(("Addressables.AddResourceLocator", Named(typeof(UnityEngine.AddressableAssets.Addressables), "AddResourceLocator")));
        }
        if (sub)
        {
            var t = typeof(UserStageNodeStateData);
            need.Add(("StageIconUISlot.SetData", AccessTools.Method(typeof(StageIconUISlot), "SetData")));
            need.Add(("StageIconUISlot.SetStageNameText", AccessTools.Method(typeof(StageIconUISlot), "SetStageNameText")));
            need.Add(("StageIconUISlot.OnClick", AccessTools.Method(typeof(StageIconUISlot), "OnClick")));
            need.Add(("UserStageNodeStateData.GetSubChapterData", AccessTools.Method(t, "GetSubChapterData", new[] { typeof(int), typeof(int) })));
            need.Add(("UserStageNodeStateData.GetSubchapterStateInfo", AccessTools.Method(t, "GetSubchapterStateInfo", new[] { typeof(int) })));
            need.Add(("UserStageNodeStateData.GetStateInfo", AccessTools.Method(t, "GetStateInfo", new[] { typeof(int), typeof(int), typeof(int) })));
            need.Add(("GlobalGameManager.EnterStoryScenario", Named(typeof(GlobalGameManager), "EnterStoryScenario")));
            need.Add(("GlobalGameManager.LoadUserDataAndSetScene", Named(typeof(GlobalGameManager), "LoadUserDataAndSetScene")));
            need.Add(("UIController.ReturnStageMap", Named(typeof(UIController), "ReturnStageMap")));
            need.Add(("Lethe CustomChapters.LaunchBattle", Named(typeof(Lethe.Patches.CustomChapters), "LaunchBattle")));
            need.Add(("Lethe Encounters.TryGetEncounterStage", Named(typeof(Lethe.Patches.Encounters), "TryGetEncounterStage")));
        }
        return need.Where(x => x.m == null).Select(x => x.name).ToList();
    }

    // 부르기만 하는 함수는 이름만 본다 (같은 이름이 여럿이면 AccessTools.Method 가 예외를 낸다)
    static MethodBase Named(Type t, string name) => AccessTools.GetDeclaredMethods(t).FirstOrDefault(m => m.Name == name);
}

// 노드 이름 덮어쓰기 · 이야기 끝난 뒤 지도로 돌아가기를 매 프레임 살핀다
public class OldEventsTick : MonoBehaviour
{
    public OldEventsTick(IntPtr p) : base(p) { }

    void Update()
    {
        try { OldSubchapters.Tick(); } catch { }
    }
}
