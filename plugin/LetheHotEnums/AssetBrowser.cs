// 에셋 보기 (UABEA 대신): letheide-link 의 내 컴 전용 보기 화면이 letheide-test/assets/req-<id>.json 으로 묻고,
// 게임 안에서 유니티로 직접 열어 res-<id>.json (+ <id>.png) 로 답한다. 압축 형식(DXT·BC7 …)은 유니티가 알아서 푼다.
//   (주소록 목록은 게임 안에서 훑으면 게임이 꺼져서 연결 프로그램이 catalog_S1.bin 을 직접 읽는다)
//   {"op":"load","key":"SkillIcon/1091204.png","type":"UnityEngine.Sprite"}
//   {"op":"bundles"}                               → 지금 열려 있는 번들 이름과 에셋 수
//   {"op":"bundle","name":"<번들 이름>"}            → 그 번들 안 에셋 이름
//   {"op":"bundleAsset","name":"<번들>","asset":"<에셋 이름>"}
// 원작 그림은 이 컴 밖으로 나가지 않는다 (사이트로 안 올림).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnityEngine;
using UnityEngine.AddressableAssets;
using UnityEngine.AddressableAssets.ResourceLocators;
using UnityEngine.ResourceManagement.ResourceLocations;
using UnityEngine.ResourceManagement.ResourceProviders;

namespace LetheHotEnums;

static class AssetBrowser
{
    static string Dir => Path.Combine(TestRunner.Dir, "assets");
    static float nextPoll;

    public static void Tick()
    {
        var now = Time.realtimeSinceStartup;
        if (now < nextPoll) return;
        nextPoll = now + 0.1f;
        if (!Directory.Exists(Dir)) return;
        // 한 프레임에 하나씩 (게임이 버벅이지 않게)
        var req = Directory.GetFiles(Dir, "req-*.json").OrderBy(File.GetLastWriteTimeUtc).FirstOrDefault();
        if (req == null) return;
        var id = Path.GetFileNameWithoutExtension(req).Substring(4);
        var res = new JsonObject { ["id"] = id };
        try
        {
            var j = JsonNode.Parse(File.ReadAllText(req))!;
            File.Delete(req);
            switch (j["op"]?.GetValue<string>())
            {
                case "load": Load(id, j["key"]!.GetValue<string>(), j["type"]?.GetValue<string>(), res); break;
                case "bundles": Bundles(res); break;
                case "bundle": BundleNames(j["name"]!.GetValue<string>(), res); break;
                case "bundleAsset": BundleAsset(id, j["name"]!.GetValue<string>(), j["asset"]!.GetValue<string>(), res); break;
                default: res["error"] = "모르는 요청이에요"; break;
            }
        }
        catch (Exception e)
        {
            try { File.Delete(req); } catch { }
            res["error"] = e.Message;
        }
        File.WriteAllText(Path.Combine(Dir, $"res-{id}.json"), res.ToJsonString());
    }

    static IEnumerable<IResourceLocator> Locators()
    {
        var e = Addressables.ResourceLocators.GetEnumerator().Cast<Il2CppSystem.Collections.IEnumerator>();
        while (e.MoveNext()) yield return e.Current.Cast<IResourceLocator>();
    }

    static Il2CppSystem.Type TypeByName(string name) => name switch
    {
        "UnityEngine.Sprite" => Il2CppInterop.Runtime.Il2CppType.Of<Sprite>(),
        "UnityEngine.Texture2D" => Il2CppInterop.Runtime.Il2CppType.Of<Texture2D>(),
        "UnityEngine.GameObject" => Il2CppInterop.Runtime.Il2CppType.Of<GameObject>(),
        "UnityEngine.TextAsset" => Il2CppInterop.Runtime.Il2CppType.Of<TextAsset>(),
        "UnityEngine.Material" => Il2CppInterop.Runtime.Il2CppType.Of<Material>(),
        "UnityEngine.AudioClip" => Il2CppInterop.Runtime.Il2CppType.Of<AudioClip>(),
        "UnityEngine.Mesh" => Il2CppInterop.Runtime.Il2CppType.Of<Mesh>(),
        "UnityEngine.AnimationClip" => Il2CppInterop.Runtime.Il2CppType.Of<AnimationClip>(),
        _ => null,
    };

    static void Load(string id, string key, string type, JsonObject res)
    {
        var t = type == null ? null : TypeByName(type);
        IResourceLocation found = null;
        foreach (var loc in Locators())
        {
            if (loc.Locate(key, t, out var list) && list != null && list.Cast<Il2CppSystem.Collections.Generic.IList<IResourceLocation>>() is var il)
            {
                var c = il.Cast<Il2CppSystem.Collections.Generic.ICollection<IResourceLocation>>();
                if (c.Count > 0) { found = il[0]; break; }
            }
        }
        if (found == null) { res["error"] = "게임 주소록에 없는 이름이에요"; return; }
        var h = Addressables.LoadAssetAsync<UnityEngine.Object>(found);
        var obj = h.WaitForCompletion();
        try
        {
            if (obj == null) { res["error"] = "불러오지 못했어요 " + h.OperationException?.Message; return; }
            Describe(id, obj, res);
        }
        finally { Addressables.Release(h); }
    }

    static void Describe(string id, UnityEngine.Object obj, JsonObject res)
    {
        res["name"] = obj.name;
        res["type"] = obj.GetIl2CppType().FullName;
        var sp = obj.TryCast<Sprite>();
        var tex = obj.TryCast<Texture2D>();
        var go = obj.TryCast<GameObject>();
        var txt = obj.TryCast<TextAsset>();
        var mat = obj.TryCast<Material>();
        var clip = obj.TryCast<AudioClip>();
        if (sp != null)
        {
            WriteSprite(id, sp, res);
        }
        else if (tex != null) WritePng(id, tex, new RectInt(0, 0, tex.width, tex.height), res);
        else if (txt != null) AssetInspect.Raw(id, txt, res);
        else if (mat != null)
        {
            res["info"] = $"셰이더 {mat.shader?.name}";
            var mt = mat.mainTexture?.TryCast<Texture2D>();
            if (mt != null) WritePng(id, mt, new RectInt(0, 0, mt.width, mt.height), res);
        }
        else if (clip != null) AssetInspect.Wav(id, clip, res);
        else if (obj.TryCast<Mesh>() is Mesh mesh)
        {
            res["info"] = $"메시 점 {mesh.vertexCount:N0}개 · 부분 {mesh.subMeshCount}개{(mesh.isReadable ? "" : " · 읽기 막힘(GPU 에서 읽음)")}";
            AssetInspect.Obj(id, null, mesh, res);
        }
        else if (obj.TryCast<AnimationClip>() is AnimationClip ac) AssetInspect.Clip(ac, res);
        else if (go != null)
        {
            var sb = new StringBuilder();
            Tree(go.transform, 0, sb);
            res["tree"] = sb.ToString();
            // 프리팹 안 첫 그림(SpriteRenderer)을 미리보기로
            var srs = go.GetComponentsInChildren<SpriteRenderer>(true);
            var first = srs.FirstOrDefault(s => s.sprite != null);
            if (first != null) WriteSprite(id, first.sprite, res);
            try { res["comps"] = AssetInspect.Comps(go); } catch (Exception e) { res["compsError"] = e.Message; }
            try { AssetInspect.Obj(id, go, null, res); } catch (Exception e) { res["objError"] = e.Message; }
            try { AssetInspect.Spine(id, go, res); } catch (Exception e) { res["spineError"] = e.Message; }
        }
        else
        {
            // ScriptableObject · MonoBehaviour 등: 필드 값
            try { res["comps"] = new JsonArray { new JsonObject { ["path"] = obj.name, ["type"] = obj.GetIl2CppType().Name, ["fields"] = AssetInspect.Fields(obj) } }; }
            catch (Exception e) { res["compsError"] = e.Message; }
        }
    }

    static void Tree(Transform t, int depth, StringBuilder sb)
    {
        if (sb.Length > 300_000) return;
        sb.Append(' ', depth * 2).Append(t.name);
        var comps = t.GetComponents<Component>();
        var names = comps.Where(c => c != null && c.TryCast<Transform>() == null).Select(c => c.GetIl2CppType().Name).ToArray();
        if (names.Length > 0) sb.Append("  [").Append(string.Join(", ", names)).Append(']');
        sb.Append('\n');
        for (int i = 0; i < t.childCount; i++) Tree(t.GetChild(i), depth + 1, sb);
    }

    // 아틀라스에 뒤집혀 들어간 그림은 되돌려서 꺼낸다 (packingRotation: 좌우 · 상하 · 180도)
    static void WriteSprite(string id, Sprite sp, JsonObject res)
    {
        var r = sp.textureRect;
        var rot = sp.packed ? sp.packingRotation : SpritePackingRotation.None;
        WritePng(id, sp.texture, new RectInt((int)r.x, (int)r.y, (int)r.width, (int)r.height), res,
            rot == SpritePackingRotation.FlipHorizontal || rot == SpritePackingRotation.Rotate180,
            rot == SpritePackingRotation.FlipVertical || rot == SpritePackingRotation.Rotate180);
    }

    // 읽기 막힌 텍스처도 GPU 로 한 번 그려서 읽는다. fx/fy 면 그리면서 뒤집고, 읽을 칸도 거울 위치로 옮긴다
    static void WritePng(string id, Texture2D tex, RectInt r, JsonObject res, bool fx = false, bool fy = false)
    {
        res["pv"] = 2; // 연결 프로그램이 미리보기를 캐시해도 되는 판 (뒤집힘을 바로잡는 판)
        if (tex == null || r.width <= 0 || r.height <= 0) return;
        var rt = RenderTexture.GetTemporary(tex.width, tex.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
        var prev = RenderTexture.active;
        try
        {
            if (fx || fy) Graphics.Blit(tex, rt, new Vector2(fx ? -1 : 1, fy ? -1 : 1), new Vector2(fx ? 1 : 0, fy ? 1 : 0));
            else Graphics.Blit(tex, rt);
            if (fx) r.x = tex.width - r.x - r.width;
            if (fy) r.y = tex.height - r.y - r.height;
            RenderTexture.active = rt;
            var o = new Texture2D(r.width, r.height, TextureFormat.RGBA32, false);
            o.ReadPixels(new Rect(r.x, r.y, r.width, r.height), 0, 0);
            o.Apply();
            File.WriteAllBytes(Path.Combine(Dir, id + ".png"), ImageConversion.EncodeToPNG(o).ToArray());
            UnityEngine.Object.Destroy(o);
            res["png"] = id + ".png";
            res["size"] = $"{r.width}×{r.height}";
            res["format"] = tex.format.ToString();
        }
        finally
        {
            RenderTexture.active = prev;
            RenderTexture.ReleaseTemporary(rt);
        }
    }

    // Spine 묶음용: 텍스처 전체를 그대로 파일로
    internal static void WriteTexturePng(Texture2D tex, string path)
    {
        var tmp = new JsonObject();
        var id = "spinetmp" + Environment.TickCount64;
        WritePng(id, tex, new RectInt(0, 0, tex.width, tex.height), tmp);
        var src = Path.Combine(Dir, id + ".png");
        if (File.Exists(src)) { File.Move(src, path, true); }
    }

    static AssetBundle FindBundle(string name)
    {
        foreach (var b in AssetBundle.GetAllLoadedAssetBundles_Native())
            if (b != null && b.name == name) return b;
        return null;
    }

    static void Bundles(JsonObject res)
    {
        var arr = new JsonArray();
        foreach (var b in AssetBundle.GetAllLoadedAssetBundles_Native())
        {
            if (b == null) continue;
            int n = 0;
            try { n = b.isStreamedSceneAssetBundle ? 0 : b.GetAllAssetNames().Length; } catch { }
            arr.Add(new JsonObject { ["name"] = b.name, ["assets"] = n });
        }
        res["bundles"] = arr;
    }

    static void BundleNames(string name, JsonObject res)
    {
        var b = FindBundle(name);
        if (b == null) { res["error"] = "지금 열려 있지 않은 번들이에요"; return; }
        res["assets"] = new JsonArray(b.GetAllAssetNames().Select(x => (JsonNode)JsonValue.Create(x)).ToArray());
    }

    static void BundleAsset(string id, string name, string asset, JsonObject res)
    {
        var b = FindBundle(name);
        if (b == null) { res["error"] = "지금 열려 있지 않은 번들이에요"; return; }
        // 그림이면 Sprite 로 먼저 (Texture2D 로 읽으면 잘린 영역을 모른다)
        UnityEngine.Object obj = b.LoadAsset(asset, Il2CppInterop.Runtime.Il2CppType.Of<Sprite>());
        if (obj == null) obj = b.LoadAsset(asset, Il2CppInterop.Runtime.Il2CppType.Of<UnityEngine.Object>());
        if (obj == null) { res["error"] = "번들에서 못 꺼냈어요"; return; }
        Describe(id, obj, res);
    }
}
