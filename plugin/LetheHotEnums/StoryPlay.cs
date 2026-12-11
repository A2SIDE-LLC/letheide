// IDE 스토리 편집기의 [게임에서 보기]: 연결 프로그램이 letheide-test/story/ 에 text.json · effect.json 을, letheide-test/story.json 에 명령을 둔다.
// 그러면 로비에서 그 스토리를 바로 튼다. 모드 폴더에 저장하지 않은 내용도 볼 수 있게, Lethe CustomStories 의 목록에
// 미리보기 전용 ID 하나를 직접 넣고 Lethe 의 LaunchStory 로 연다 (Lethe 가 text.json · effect.json 을 열 때마다 새로 읽는다).
// 스토리를 보는 중에 또 오면 로비로 나갔다가 다시 연다. 전투 중이면 끝날 때까지 기다린다.
using System;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using Lethe.Patches;
using UnityEngine;

namespace LetheHotEnums;

public class StoryPlay : MonoBehaviour
{
    public StoryPlay(IntPtr p) : base(p) { }

    const string PreviewId = "LETHEIDE_PREVIEW";
    static string Cmd => Path.Combine(TestRunner.Dir, "story.json");
    static string Folder => Path.Combine(TestRunner.Dir, "story");

    static StoryPlay owner;
    static float nextPoll, pendingAt, mainSince = -1;
    static string pending; // 틀 스토리 제목 (없으면 null)
    static bool leaving, waitSaid;
    static float[] shotAt = Array.Empty<float>(); // 틀고 나서 몇 초 뒤 화면을 찍을지 (확인용)
    static float launchedAt = -1;
    static int shotN;

    void Update()
    {
        if (owner == null) owner = this;
        if (owner != this) return;
        try { StoryMedia.Tick(); } catch { }
        try { AssetBrowser.Tick(); } catch { }
        try { AssetReplace.Tick(); } catch { }
        var now = Time.realtimeSinceStartup;
        if (now < nextPoll) return;
        nextPoll = now + 0.4f;
        try
        {
            Poll(now);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[스토리 보기] {e.Message}");
            pending = null;
        }
    }

    static void Poll(float now)
    {
        Shots(now);
        if (File.Exists(Cmd))
        {
            var title = "";
            try
            {
                var j = JsonNode.Parse(File.ReadAllText(Cmd));
                title = j?["title"]?.GetValue<string>() ?? "";
                shotAt = j?["shots"] is JsonArray a ? a.Select(x => x!.GetValue<float>()).ToArray() : Array.Empty<float>();
                // 원작 스토리 연출 파일 꺼내 보기 (bg·cg·video 이름 확인용): {"dump":["S101A"]} → letheide-test/vanilla/<id>.effect.json
                if (j?["dump"] is JsonArray dump)
                {
                    var outDir = Path.Combine(TestRunner.Dir, "vanilla");
                    Directory.CreateDirectory(outDir);
                    var parser = new StorySystem.StoryDataParser();
                    foreach (var d in dump)
                    {
                        var id = d!.GetValue<string>();
                        try { File.WriteAllText(Path.Combine(outDir, id + ".effect.json"), parser.GetEffectText(false, id) ?? ""); }
                        catch (Exception e) { Plugin.L.LogWarning($"[스토리 보기] {id} 꺼내기 실패: {e.Message}"); }
                    }
                    File.Delete(Cmd);
                    return;
                }
            }
            catch { }
            File.Delete(Cmd);
            pending = title;
            pendingAt = now;
            leaving = waitSaid = false;
            Plugin.L.LogInfo($"[스토리 보기] '{title}' 를 받았어요");
        }
        if (pending == null) return;
        if (now - pendingAt > 180)
        {
            Plugin.L.LogWarning("[스토리 보기] 3분 안에 로비로 못 와서 그만뒀어요");
            pending = null;
            return;
        }
        var gm = GlobalGameManager.Instance;
        var scene = gm != null ? gm.sceneState : SCENE_STATE.Login;
        if (scene != SCENE_STATE.Main) mainSince = -1;
        switch (scene)
        {
            case SCENE_STATE.Story:
                if (!leaving)
                {
                    leaving = true;
                    gm.LoadUserDataAndSetScene(SCENE_STATE.Main); // 보던 스토리를 닫고 다시 연다
                }
                return;
            case SCENE_STATE.Main:
                if (mainSince < 0) mainSince = now;
                if (now - mainSince < 1.5f || !TestRunner.LobbyReady()) return;
                break;
            default:
                if (!waitSaid) Plugin.L.LogInfo("[스토리 보기] 로비로 돌아오면 틀어요");
                waitSaid = true;
                return;
        }
        if (!File.Exists(Path.Combine(Folder, "text.json")))
        {
            Plugin.L.LogWarning("[스토리 보기] story/text.json 이 없어요");
            pending = null;
            return;
        }
        CustomStories.StoryIdToFolder[PreviewId] = Folder; // 로비에 들어올 때마다 Lethe 가 목록을 비우므로 틀기 직전에 넣는다
        Plugin.L.LogInfo($"[스토리 보기] '{pending}' 틀기");
        pending = null;
        CustomStories.LaunchStory(PreviewId);
        launchedAt = now;
        shotN = 0;
    }

    static void Shots(float now)
    {
        if (launchedAt < 0 || shotN >= shotAt.Length || now - launchedAt < shotAt[shotN]) return;
        ScreenCapture.CaptureScreenshot(Path.Combine(TestRunner.Dir, $"story-shot-{shotN}.png"));
        if (++shotN >= shotAt.Length) launchedAt = -1;
    }
}
