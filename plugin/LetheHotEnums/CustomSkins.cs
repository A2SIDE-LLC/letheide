// !custom_ 모습: Lethe(Lethe.Patches.Skin.loadSkin)는 번들 안 이름을 대소문자 그대로 Contains 로 찾고,
// 못 찾으면 아무 말 없이 "APPEARANCE NOT FOUND" 만 남긴다. 우리가 먼저 찾아 보고, 못 찾으면 번들마다 무엇이 들었는지 적는다.
// 원작 이름 모습도 게임(Addressables)에 없으면 custom_appearance 번들에서 같은 이름을 찾는다
// (이벤트가 끝나 게임에서 빠진 적 모습을 옛 번들로 되살릴 때).
using System;
using HarmonyLib;
using UnityEngine;
using SD;


namespace LetheHotEnums;

static class CustomSkins
{
    static readonly System.Reflection.FieldInfo loaded = AccessTools.Field(typeof(Lethe.Patches.Skin), "loadedAssets");

    public static void Patch(Harmony h)
    {
        var m = AccessTools.Method(typeof(Lethe.Patches.Skin), "loadSkin");
        if (m == null || loaded == null) throw new System.Exception("Lethe 의 Skin 구조가 바뀌었어요");
        h.Patch(m, prefix: new HarmonyMethod(typeof(CustomSkins), nameof(BeforeLoad)) { priority = Priority.First });
        var c = AccessTools.Method(typeof(Lethe.Patches.Skin), "CreateSkinForModel");
        if (c != null) h.Patch(c, postfix: new HarmonyMethod(typeof(CustomSkins), nameof(AfterCreate)));
        else Plugin.L.LogWarning("Lethe 의 CreateSkinForModel 을 못 찾아 원작 이름 모습은 번들에서 못 찾아요");
    }

    static void AfterCreate(BattleUnitView view, string appearanceID, Transform parent, ref CharacterAppearance __result)
    {
        if (__result != null || string.IsNullOrEmpty(appearanceID) || appearanceID.StartsWith("!")) return;
        try
        {
            var r = default(Il2CppSystem.ValueTuple<GameObject, DelegateEvent>);
            BeforeLoad("!custom_" + appearanceID, parent, ref r);
            var app = r?.Item1 != null ? r.Item1.GetComponent<CharacterAppearance>() : null;
            if (app == null) return;
            app.name = appearanceID;
            app.Initialize(view);
            app.charInfo.appearanceID = appearanceID;
            if ((int)view._unitModel._faction == 0)
                Lethe.Patches.Fixes.FixAbnoAppearanceCrash(app.GetIl2CppType().FullName, abnoPatcher);
            Plugin.L.LogInfo($"게임에 없는 모습 {appearanceID} 을 custom_appearance 번들로 대신했어요");
            __result = app;
        }
        catch (System.Exception e)
        {
            Plugin.L.LogWarning($"모습 {appearanceID} 번들로 대신하기 실패: {e}");
        }
    }

    static readonly Harmony abnoPatcher = new("LetheHotEnums.OldAbno");
    static readonly System.Collections.Generic.Dictionary<string, (System.DateTime, string[])> names = new();

    // 시험 전 검사용: custom_appearance 번들 안에 그 이름의 프리팹이 있는가 (번들을 잠깐 열어 이름만 읽고 닫는다)
    public static bool InBundles(string mods, string app)
    {
        string want = app.ToLowerInvariant() + ".prefab";
        foreach (var d in System.IO.Directory.GetDirectories(mods, "custom_appearance", System.IO.SearchOption.AllDirectories))
            foreach (var f in System.IO.Directory.GetFiles(d, "*.bundle", System.IO.SearchOption.AllDirectories))
            {
                var t = System.IO.File.GetLastWriteTimeUtc(f);
                if (!names.TryGetValue(f, out var e) || e.Item1 != t)
                {
                    var list = new System.Collections.Generic.List<string>();
                    var b = AssetBundle.LoadFromFile(f);
                    if (b == null) continue;
                    foreach (string n in b.GetAllAssetNames())
                    {
                        var x = n.ToLowerInvariant();
                        list.Add(x.Substring(x.LastIndexOf('/') + 1));
                    }
                    b.Unload(false);
                    names[f] = e = (t, list.ToArray());
                }
                if (System.Array.IndexOf(e.Item2, want) >= 0) return true;
            }
        return false;
    }

    static bool BeforeLoad(string name, Transform parent, ref Il2CppSystem.ValueTuple<GameObject, DelegateEvent> __result)
    {
        try
        {
            string want = name.Substring("!custom_".Length).ToLowerInvariant();
            var list = loaded.GetValue(null) as Il2CppSystem.Collections.Generic.List<AssetBundle>;
            if (list == null) return true;
            var seen = new System.Text.StringBuilder();
            for (int i = 0; i < list.Count; i++)
            {
                var b = list[i];
                if (b == null) { seen.Append(" [null 번들]"); continue; }
                var names = b.GetAllAssetNames();
                seen.Append($" [{b.name}: {names.Length}개]");
                foreach (string n in names)
                {
                    string file = n.ToLowerInvariant();
                    int slash = file.LastIndexOf('/');
                    if (slash >= 0) file = file.Substring(slash + 1);
                    if (file != want + ".prefab" && !file.Contains(want)) continue;
                    var go = b.LoadAsset<GameObject>(n);
                    if (go == null) { Plugin.L.LogWarning($"모습 {want}: {n} 을 GameObject 로 못 꺼냈어요"); continue; }
                    var inst = UnityEngine.Object.Instantiate(go, parent.position, parent.rotation, parent);
                    Plugin.L.LogInfo($"모습 {want} 을 번들 {b.name} 의 {n} 에서 꺼냈어요");
                    __result = new Il2CppSystem.ValueTuple<GameObject, DelegateEvent>(inst, null);
                    return false;
                }
            }
            Plugin.L.LogWarning($"모습 {want} 을 번들에서 못 찾았어요 —{seen}");
        }
        catch (System.Exception e)
        {
            Plugin.L.LogWarning($"모습 {name} 찾기 실패: {e}");
        }
        return true;
    }
}
