// 끝난 이벤트 되살리기: mods/*/old_catalog/*.json 에 적힌 옛 빌드의 에셋 위치로 주소록(ResourceLocationMap)을 만들어
// Addressables 에 하나 더 붙인다. 게임은 원래 목록을 먼저 찾고, 거기 없는 이름만 이 목록에서 찾는다.
// 옛 목록(catalog_S1.json)은 지금 게임이 못 읽는 JSON 형식이라, 필요한 것만 뽑은 작은 파일을 쓴다:
//   {"bundles":[{"id":<번들 주소>,"p":<제공자>,"o":{m_Hash,m_Crc,m_BundleName,m_BundleSize}}],
//    "assets":[{"k":[<키>...],"id":<에셋 경로>,"p":<제공자>,"t":<형식>,"d":[<번들 주소>...]}]}
// 번들은 원래 CDN 주소로 적혀 있고, Lethe 가 그 주소를 자기 미러로 돌려 받아 온다.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using HarmonyLib;
using MainUI;
using UnityEngine;
using UnityEngine.AddressableAssets;
using UnityEngine.AddressableAssets.ResourceLocators;
using UnityEngine.ResourceManagement.ResourceLocations;
using UnityEngine.ResourceManagement.ResourceProviders;
using UnityEngine.ResourceManagement.Util;

namespace LetheOldEvents;

static class OldCatalog
{
    static bool loaded;
    static readonly HashSet<string> keys = new();

    public static bool Has(string key) => keys.Contains(key);

    public static void Patch(Harmony h)
    {
        h.Patch(AccessTools.Method(typeof(LobbyUIPresenter), "Initialize"), prefix: new HarmonyMethod(typeof(OldCatalog), nameof(BeforeLobby)));
        // 게임은 불러오기 전에 자기 목록(AssetExists)으로 먼저 거른다 → 옛 목록에 있는 키도 있다고 답한다
        h.Patch(AccessTools.Method(typeof(Addressable.AddressableManager), "AssetExists", new[] { typeof(Il2CppSystem.Object) }),
            postfix: new HarmonyMethod(typeof(OldCatalog), nameof(AfterExists)));
    }

    static void BeforeLobby()
    {
        if (loaded) return;
        loaded = true;
        try
        {
            var mods = Path.Combine(Path.GetDirectoryName(Lethe.LetheMain.EncounterConfig)!, "mods");
            foreach (var d in Directory.GetDirectories(mods, "old_catalog", SearchOption.AllDirectories))
                foreach (var f in Directory.GetFiles(d, "*.json"))
                    Load(f);
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[옛 목록] 찾기 실패: {e.Message}");
        }
    }

    static void AfterExists(Il2CppSystem.Object key, ref bool __result)
    {
        if (__result || keys.Count == 0 || key == null) return;
        try
        {
            var k = key.ToString();
            if (keys.Contains(k)) __result = true;
        }
        catch { }
    }

    static readonly Dictionary<string, bool> known = new();

    // 원래 게임 목록(옛 목록을 붙이기 전)에 이 이름이 있는가
    static bool Known(string key)
    {
        if (known.TryGetValue(key, out var k)) return k;
        k = false;
        if (!keys.Contains(key))
        {
            var e = Addressables.ResourceLocators.GetEnumerator().Cast<Il2CppSystem.Collections.IEnumerator>();
            while (e.MoveNext())
            {
                var loc = e.Current.Cast<IResourceLocator>();
                if (loc.LocatorId.StartsWith("LetheOld_")) continue;
                if (loc.Locate(key, null, out var found) && found != null) { k = true; break; }
            }
        }
        return known[key] = k;
    }

    static Il2CppSystem.Type TypeOf(string name) => name switch
    {
        "UnityEngine.GameObject" => Il2CppInterop.Runtime.Il2CppType.Of<GameObject>(),
        "UnityEngine.Sprite" => Il2CppInterop.Runtime.Il2CppType.Of<Sprite>(),
        "UnityEngine.Texture2D" => Il2CppInterop.Runtime.Il2CppType.Of<Texture2D>(),
        "UnityEngine.TextAsset" => Il2CppInterop.Runtime.Il2CppType.Of<TextAsset>(),
        "UnityEngine.Material" => Il2CppInterop.Runtime.Il2CppType.Of<Material>(),
        "UnityEngine.AudioClip" => Il2CppInterop.Runtime.Il2CppType.Of<AudioClip>(),
        "UnityEngine.Video.VideoClip" => Il2CppInterop.Runtime.Il2CppType.Of<UnityEngine.Video.VideoClip>(),
        _ => Il2CppInterop.Runtime.Il2CppType.Of<UnityEngine.Object>(),
    };

    static void Load(string file)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(file));
            var name = "LetheOld_" + Path.GetFileNameWithoutExtension(file);
            var map = new ResourceLocationMap(name, 1024);
            var bundles = new Dictionary<string, IResourceLocation>();
            foreach (var b in doc.RootElement.GetProperty("bundles").EnumerateArray())
            {
                var id = b.GetProperty("id").GetString()!;
                var loc = new ResourceLocationBase(id, id, b.GetProperty("p").GetString(), Il2CppInterop.Runtime.Il2CppType.Of<IAssetBundleResource>(),
                    new Il2CppInterop.Runtime.InteropTypes.Arrays.Il2CppReferenceArray<IResourceLocation>(0));
                if (b.TryGetProperty("o", out var o) && o.ValueKind == JsonValueKind.Object)
                {
                    var opt = new AssetBundleRequestOptions();
                    opt.Hash = o.GetProperty("m_Hash").GetString();
                    opt.Crc = o.GetProperty("m_Crc").GetUInt32();
                    opt.BundleName = o.GetProperty("m_BundleName").GetString();
                    opt.BundleSize = o.GetProperty("m_BundleSize").GetInt64();
                    loc.Data = opt;
                }
                var il = loc.Cast<IResourceLocation>();
                bundles[id] = il;
                map.Add(id, il);
            }
            int n = 0;
            foreach (var a in doc.RootElement.GetProperty("assets").EnumerateArray())
            {
                var deps = new List<IResourceLocation>();
                foreach (var d in a.GetProperty("d").EnumerateArray())
                    if (bundles.TryGetValue(d.GetString()!, out var bl)) deps.Add(bl);
                var t = a.TryGetProperty("t", out var tt) && tt.ValueKind == JsonValueKind.String ? tt.GetString()! : "";
                var arr = new Il2CppInterop.Runtime.InteropTypes.Arrays.Il2CppReferenceArray<IResourceLocation>(deps.ToArray());
                var id = a.GetProperty("id").GetString()!;
                var loc = new ResourceLocationBase(id, id, a.GetProperty("p").GetString(), TypeOf(t), arr).Cast<IResourceLocation>();
                foreach (var k in a.GetProperty("k").EnumerateArray())
                {
                    var key = k.GetString()!;
                    // "Update" 같은 원작 묶음 이름에 옛 에셋이 섞이지 않게, 빗금 없는 이름은 지금 게임이 모를 때만 넣는다
                    if (key.IndexOf('/') < 0)
                    {
                        if (!Known(key)) { map.Add(key, loc); keys.Add(key); }
                        continue;
                    }
                    map.Add(key, loc); keys.Add(key);
                    // 게임은 묶음 이름("StageMap9120", 요즘 이름은 "StageMap/9120")이나 파일 이름("9120_0_0.png")으로도 찾는다.
                    // 지금 게임이 모르는 이름일 때만 덧붙인다 (원작 묶음에 옛 에셋이 섞이지 않게)
                    // 긴 경로(Assets/.../SubChapter9120/912001.png)는 요즘 게임이 "SubChapter9120", "912001.png" 로 찾는다
                    if (key.StartsWith("Assets/"))
                    {
                        var parts = key.Split('/');
                        if (parts.Length >= 2)
                            // 옛 서브챕터 데이터엔 요즘 그림 묶음 이름 칸이 없어 게임이 "/912001.png" 처럼 앞이 빈 이름으로 찾는다
                            foreach (var extra in new[] { parts[^2], parts[^1], parts[^2] + "/" + parts[^1], "/" + parts[^1] })
                                if (!Known(extra)) { map.Add(extra, loc); keys.Add(extra); }
                        // 노드 그림은 묶음 이름 여럿(StageNodeCG + MainChapter91 + SubChapter9120 + 912001.png)을 겹쳐서 찾는다 →
                        // 이미 있는 묶음 이름이라도 같이 등록해야 겹치는 결과에 들어간다 (Sprite 폴더 아래 묶음만)
                        if (key.StartsWith("Assets/Resources_moved/Sprite/") && parts.Length >= 6)
                            for (int i = 3; i < parts.Length - 1; i++) { map.Add(parts[i], loc); keys.Add(parts[i]); }
                        continue;
                    }
                    int slash = key.IndexOf('/');
                    if (slash <= 0) continue;
                    var label = key.Substring(0, slash);
                    var m = System.Text.RegularExpressions.Regex.Match(label, @"^([A-Za-z_]+)(\d+)$");
                    var extras = m.Success
                        ? new[] { label, key.Substring(slash + 1), m.Groups[1].Value + "/" + m.Groups[2].Value }
                        : new[] { label, key.Substring(slash + 1) };
                    foreach (var extra in extras)
                        if (!Known(extra)) { map.Add(extra, loc); keys.Add(extra); }
                }
                n++;
            }
            Addressables.AddResourceLocator(map.Cast<IResourceLocator>(), null, null);
            Plugin.L.LogInfo($"[옛 목록] {Path.GetFileName(file)}: 번들 {bundles.Count}개, 에셋 {n}개를 붙였어요 ({name})");
        }
        catch (Exception e)
        {
            Plugin.L.LogWarning($"[옛 목록] {Path.GetFileName(file)} 붙이기 실패: {e}");
        }
    }
}
