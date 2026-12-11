// 8 키 새로고침이 어디서 시간을 쓰는지 잰다: 모드 훑기 · 데이터 종류별 읽기 · 서버 요청 · 로비 화면.
// 끝나면 LogOutput.log 에 한 덩어리로 찍는다 ("[8 키 새로고침] …").
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text;
using HarmonyLib;
using Lethe.Utils;
using LimbusCompany.StaticDataLibs;
using Server;
using MainUI;

namespace LetheHotEnums;

static class Timing
{
    static Stopwatch sw;
    static readonly List<string> marks = new();
    static readonly Dictionary<string, double> dataMs = new();
    static readonly Stopwatch dataSw = new();
    static string dataClass = "";
    static double dataFirst = -1, dataLast;
    static double reqAt = -1;
    static int reqN;
    static double reqMs;

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(ModManager), "GenerateModData"), prefix: Hm(nameof(ScanStart), Priority.First), postfix: Hm(nameof(ScanEnd), Priority.Last));
        h.Patch(AccessTools.Method(typeof(StaticDataManager), nameof(StaticDataManager.LoadStaticDataFromJsonFile)), prefix: Hm(nameof(DataStart), Priority.First), postfix: Hm(nameof(DataEnd), Priority.Last));
        h.Patch(AccessTools.Method(typeof(GlobalGameManager), nameof(GlobalGameManager.LoadScene)), prefix: Hm(nameof(Scene), Priority.First));
        h.Patch(AccessTools.Method(typeof(HttpApiRequester), nameof(HttpApiRequester.SendRequest)), prefix: Hm(nameof(ReqStart), Priority.First));
        h.Patch(AccessTools.Method(typeof(HttpApiRequester), nameof(HttpApiRequester.OnEndResponseProceeding)), postfix: Hm(nameof(ReqEnd), Priority.Last));
        h.Patch(AccessTools.Method(typeof(LobbyUIPresenter), nameof(LobbyUIPresenter.Initialize)), postfix: Hm(nameof(LobbyDone), Priority.Last));
    }

    static HarmonyMethod Hm(string name, int prio) => new(typeof(Timing), name) { priority = prio };
    static double Now => sw?.Elapsed.TotalMilliseconds ?? 0;
    static void Mark(string what) => marks.Add($"{Now / 1000,7:0.00}s  {what}");

    static void ScanStart()
    {
        // 게임이 켜질 때의 첫 훑기는 재지 않는다 (Lethe 가 아직 이름을 넣기 전)
        if (!Lethe.EnumInjections.EnumInjectionGenericHandler<BUFF_UNIQUE_KEYWORD>.IsSetup) return;
        sw = Stopwatch.StartNew();
        marks.Clear();
        dataMs.Clear();
        dataFirst = -1;
        reqN = 0;
        reqMs = 0;
        reqAt = -1;
        Mark("8 키 — 모드 폴더 훑기 시작");
    }

    static void ScanEnd()
    {
        if (sw != null && marks.Count == 1) Mark("모드 폴더 훑기 끝");
    }

    static void DataStart(IStaticDataJson staticDataJson)
    {
        if (sw == null) return;
        if (dataFirst < 0)
        {
            dataFirst = Now;
            Mark("게임 데이터 읽기 시작");
        }
        try { dataClass = staticDataJson.GetDataClass(); } catch { dataClass = "?"; }
        dataSw.Restart();
    }

    static void DataEnd()
    {
        if (sw == null) return;
        dataSw.Stop();
        dataMs[dataClass] = dataMs.GetValueOrDefault(dataClass) + dataSw.Elapsed.TotalMilliseconds;
        dataLast = Now;
    }

    static void Scene(SCENE_STATE state)
    {
        if (sw != null) Mark($"장면 바꾸기 → {state}");
    }

    static void ReqStart(HttpApiSchema httpApiSchema)
    {
        if (sw == null) return;
        reqAt = Now;
        string url = "";
        try { url = httpApiSchema.URL ?? ""; } catch { }
        var i = url.IndexOf("://", StringComparison.Ordinal);
        if (i >= 0) url = url[(url.IndexOf('/', i + 3) is var j && j > 0 ? j : url.Length)..];
        Mark($"서버 요청 {url}");
    }

    static void ReqEnd()
    {
        if (sw == null || reqAt < 0) return;
        var ms = Now - reqAt;
        reqN++;
        reqMs += ms;
        Mark($"  └ 응답 {ms:0}ms");
        reqAt = -1;
    }

    static void LobbyDone()
    {
        if (sw == null) return;
        Mark("로비 화면 준비 끝");
        var total = Now;
        var b = new StringBuilder();
        b.AppendLine($"[8 키 새로고침] 전체 {total / 1000:0.00}초");
        if (dataFirst >= 0)
            b.AppendLine($"  게임 데이터 읽기 {dataMs.Values.Sum() / 1000:0.00}초 ({dataMs.Count}종, {dataFirst / 1000:0.00}~{dataLast / 1000:0.00}s 사이) — 오래 걸린 것: " +
                string.Join(", ", dataMs.OrderByDescending(x => x.Value).Take(6).Select(x => $"{x.Key} {x.Value:0}ms")));
        b.AppendLine($"  서버 요청 {reqN}번, 응답 기다림 합 {reqMs / 1000:0.00}초");
        b.AppendLine("  흐름:");
        foreach (var m in marks) b.AppendLine("    " + m);
        Plugin.L.LogWarning(b.ToString());
        sw = null;
    }
}
