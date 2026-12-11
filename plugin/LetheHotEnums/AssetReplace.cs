// 원작 그림 바꿔치기: mods/<모드>/custom_replace/<게임 주소록 이름>.png
//   예) custom_replace/SkillIcon/1060101.png → 스킬 아이콘 1060101 이 그 그림으로 보인다.
// 원작 번들 파일은 건드리지 않는다. 게임이 켜진 뒤 그 에셋을 한 번 불러와 붙잡아 두고(같은 객체를 게임이 다시 쓰므로)
// 텍스처 내용만 바꾼다. 아틀라스에 든 스프라이트면 아틀라스 전체를 읽어 그 칸만 갈아 끼운다.
// 결과는 letheide-test/replace.json 에 적는다 (연결 프로그램·사이트가 읽어 알린다).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using Il2CppInterop.Runtime.InteropTypes.Arrays;
using UnityEngine;
using UnityEngine.AddressableAssets;
using UnityEngine.ResourceManagement.AsyncOperations;

namespace LetheHotEnums;

static class AssetReplace
{
    class Job
    {
        public string Mod, File, Key;
        public char Kind; // i 그림 · t 글(TextAsset) · f 필드 값
        public DateTime Mtime;
        public Func<bool> IsDone;
        public Func<UnityEngine.Object> Result0;
        public bool Started, Done;
        public string Result;
    }

    static List<Job> jobs;
    static float nextTry, nextScan;
    // 불러온 핸들은 놓지 않는다 — 놓으면 번들이 내려가 원래 그림으로 돌아온다

    static string ModsDir => Path.Combine(Path.GetDirectoryName(Lethe.LetheMain.EncounterConfig)!, "mods");

    static List<Job> Scan()
    {
        var list = new List<Job>();
        if (!Directory.Exists(ModsDir)) return list;
        foreach (var mod in Directory.GetDirectories(ModsDir))
        {
            var root = Path.Combine(mod, "custom_replace");
            if (!Directory.Exists(root)) continue;
            foreach (var f in Directory.GetFiles(root, "*", SearchOption.AllDirectories))
            {
                var rel = Path.GetRelativePath(root, f).Replace('\\', '/');
                if (Path.GetFileName(rel).StartsWith(".")) continue;
                // <키>.fields.json = 필드 값 바꾸기 · <키>.png = 그림 · 그 밖(<키> 그대로) = TextAsset 내용
                char kind = rel.EndsWith(".fields.json") ? 'f' : rel.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? 'i' : 't';
                var key = kind == 'f' ? rel[..^".fields.json".Length] : rel;
                list.Add(new Job { Mod = Path.GetFileName(mod), File = f, Key = key, Kind = kind, Mtime = System.IO.File.GetLastWriteTimeUtc(f) });
            }
        }
        return list;
    }

    public static void Tick()
    {
        var now = Time.realtimeSinceStartup;
        if (now < nextTry) return;
        nextTry = now + 0.5f;
        // 주소록이 다 올라온 뒤에 (로그인 전 화면에선 아직 없음). 2초마다 폴더를 다시 봐서 새로 넣거나 고친 그림은 바로 다시 싣는다
        if (now < 15f) return;
        if (jobs == null || now >= nextScan)
        {
            nextScan = now + 2f;
            jobs ??= new List<Job>();
            foreach (var n in Scan())
            {
                var old = jobs.FirstOrDefault(x => x.File == n.File);
                if (old != null && old.Mtime == n.Mtime) continue;
                if (old != null) jobs.Remove(old);
                jobs.Add(n);
                Plugin.L.LogInfo($"바꿔치기 준비: {n.Mod}/{n.Key}");
            }
        }
        bool changed = false;
        foreach (var j in jobs)
        {
            if (j.Done) continue;
            try
            {
                if (!j.Started)
                {
                    var key = Locate(j.Key) ?? (j.Key.EndsWith(".png") ? Locate(j.Key[..^4]) : null);
                    if (key == null) { Finish(j, "게임 주소록에 없는 이름이에요 (에셋 보기에서 이름을 확인하세요)"); changed = true; continue; }
                    j.Key = key;
                    // 같은 이름에 Sprite 가 있으면 그걸로 (아틀라스에 든 그림은 Texture2D 로 열면 게임이 쓰는 것과 다르다)
                    if (j.Kind == 'i' && HasSprite(key))
                    {
                        var h = Addressables.LoadAssetAsync<Sprite>(key);
                        j.IsDone = () => h.IsDone;
                        j.Result0 = () => h.Result;
                    }
                    else
                    {
                        var h = Addressables.LoadAssetAsync<UnityEngine.Object>(key);
                        j.IsDone = () => h.IsDone;
                        j.Result0 = () => h.Result;
                    }
                    j.Started = true;
                    break; // 한 번에 하나씩 불러온다
                }
                if (!j.IsDone()) break;
                var obj = j.Result0();
                if (obj == null) { Finish(j, "불러오지 못했어요"); changed = true; continue; }
                Finish(j, j.Kind switch
                {
                    'i' => Apply(obj, File.ReadAllBytes(j.File)),
                    't' => ReplaceData.Text(obj, File.ReadAllBytes(j.File)),
                    _ => ReplaceData.Fields(obj, File.ReadAllText(j.File)),
                });
                changed = true;
            }
            catch (Exception e) { Finish(j, e.Message.Contains("bit depth") ? "16비트 PNG 는 못 읽어요 — 8비트로 저장해 주세요" : "오류: " + e.Message); changed = true; }
        }
        if (changed) Write();
    }

    static void Finish(Job j, string r)
    {
        j.Done = true;
        j.Result = r;
        if (r.StartsWith("ok")) Plugin.L.LogInfo($"바꿔치기 {j.Mod}: {j.Key} {r.Substring(2).TrimStart(' ', '·')}");
        else Plugin.L.LogWarning($"바꿔치기 실패 {j.Mod}: {j.Key} — {r}");
    }

    static string Locate(string key)
    {
        foreach (var loc in AssetBrowserLocators())
            if (loc.Locate(key, null, out var list) && list != null && list.Cast<Il2CppSystem.Collections.ICollection>().Count > 0) return key;
        return null;
    }

    static bool HasSprite(string key)
    {
        var t = Il2CppInterop.Runtime.Il2CppType.Of<Sprite>();
        foreach (var loc in AssetBrowserLocators())
            if (loc.Locate(key, t, out var list) && list != null && list.Cast<Il2CppSystem.Collections.ICollection>().Count > 0) return true;
        return false;
    }

    static IEnumerable<UnityEngine.AddressableAssets.ResourceLocators.IResourceLocator> AssetBrowserLocators()
    {
        var e = Addressables.ResourceLocators.GetEnumerator().Cast<Il2CppSystem.Collections.IEnumerator>();
        while (e.MoveNext()) yield return e.Current.Cast<UnityEngine.AddressableAssets.ResourceLocators.IResourceLocator>();
    }

    static string Apply(UnityEngine.Object obj, byte[] png)
    {
        // 게임의 ImageConversion.LoadImage 는 interop 에서 깨져서 Lethe 의 PngDecoder 로 읽는다
        var img = Lethe.Patches.PngDecoder.Load(png);
        if (img == null) return "PNG 를 못 읽었어요 (8비트 PNG 로 저장해 주세요)";
        var sp = obj.TryCast<Sprite>();
        var tex = sp != null ? sp.texture : obj.TryCast<Texture2D>();
        if (tex == null) return "그림(Sprite·Texture2D)이 아니에요 — " + obj.GetIl2CppType().Name;

        // 원래 텍스처 전체를 RGBA 로 읽고, 바꿀 칸에 새 그림을 넣는다
        var full = ReadAll(tex);
        RectInt r = new(0, 0, tex.width, tex.height);
        bool fx = false, fy = false;
        if (sp != null)
        {
            var tr = sp.textureRect;
            r = new RectInt((int)tr.x, (int)tr.y, (int)tr.width, (int)tr.height);
            var rot = sp.packed ? sp.packingRotation : SpritePackingRotation.None;
            fx = rot is SpritePackingRotation.FlipHorizontal or SpritePackingRotation.Rotate180;
            fy = rot is SpritePackingRotation.FlipVertical or SpritePackingRotation.Rotate180;
        }
        var note = img.width == r.width && img.height == r.height ? "" : $" (크기가 달라서 {img.width}×{img.height} → {r.width}×{r.height} 로 맞췄어요)";
        var src = img.GetPixels32();
        var dst = full.GetPixels32();
        int W = full.width;
        for (int y = 0; y < r.height; y++)
        {
            int sy = y * img.height / r.height;
            if (fy) sy = img.height - 1 - sy;
            for (int x = 0; x < r.width; x++)
            {
                int sx = x * img.width / r.width;
                if (fx) sx = img.width - 1 - sx;
                dst[(r.y + y) * W + r.x + x] = src[sy * img.width + sx];
            }
        }
        full.SetPixels32(dst);
        full.Apply(true);
        UnityEngine.Object.Destroy(img);

        // 1) 원래 텍스처를 RGBA32 로 다시 만들어 싣기 (읽기 막힌 텍스처면 예외 → 2 로)
        try
        {
            tex.Reinitialize(full.width, full.height, TextureFormat.RGBA32, tex.mipmapCount > 1);
            tex.SetPixels32(full.GetPixels32());
            tex.Apply(true);
            UnityEngine.Object.Destroy(full);
            return "ok" + note;
        }
        catch { }
        // 2) 막혀 있으면 같은 압축 형식으로 만들어 GPU 에서 복사
        try
        {
            if (tex.format is TextureFormat.DXT1 or TextureFormat.DXT5 or TextureFormat.DXT1Crunched or TextureFormat.DXT5Crunched)
            {
                var c = new Texture2D(tex.width, tex.height, TextureFormat.RGBA32, tex.mipmapCount > 1);
                c.SetPixels32(full.GetPixels32());
                c.Apply(true);
                c.Compress(true);
                Graphics.CopyTexture(c, tex);
                UnityEngine.Object.Destroy(c);
                UnityEngine.Object.Destroy(full);
                return "ok" + note;
            }
        }
        catch (Exception e) { return $"이 그림 형식({tex.format})은 바꿀 수 없어요 — {e.Message}"; }
        return $"이 그림 형식({tex.format})은 아직 못 바꿔요";
    }

    static Texture2D ReadAll(Texture2D tex)
    {
        var rt = RenderTexture.GetTemporary(tex.width, tex.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
        var prev = RenderTexture.active;
        try
        {
            Graphics.Blit(tex, rt);
            RenderTexture.active = rt;
            var o = new Texture2D(tex.width, tex.height, TextureFormat.RGBA32, false);
            o.ReadPixels(new Rect(0, 0, tex.width, tex.height), 0, 0);
            o.Apply();
            return o;
        }
        finally
        {
            RenderTexture.active = prev;
            RenderTexture.ReleaseTemporary(rt);
        }
    }

    static void Write()
    {
        try
        {
            var arr = new JsonArray();
            foreach (var j in jobs.Where(x => x.Done))
                arr.Add(new JsonObject { ["mod"] = j.Mod, ["key"] = j.Key, ["ok"] = j.Result.StartsWith("ok"), ["msg"] = j.Result });
            Directory.CreateDirectory(TestRunner.Dir);
            File.WriteAllText(Path.Combine(TestRunner.Dir, "replace.json"), new JsonObject { ["items"] = arr }.ToJsonString());
        }
        catch { }
    }
}
