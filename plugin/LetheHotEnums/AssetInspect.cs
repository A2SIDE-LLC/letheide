// 에셋 보기 — 그림 말고 나머지: 컴포넌트 필드 값, 소리(wav), 3D 모델(obj), Spine 묶음, 글/바이트 원본.
// 필드는 IL2CPP 쪽 리플렉션(Il2CppSystem.Type.GetFields)으로 읽어서, 인터롭에 없는 게임 스크립트 형식도 보인다.
// 꺼낸 파일은 letheide-test/assets/ 에만 쓰고 연결 프로그램이 내 컴 화면으로만 보여 준다.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using Il2CppInterop.Runtime;
using Il2CppInterop.Runtime.InteropTypes;
using Il2CppInterop.Runtime.InteropTypes.Arrays;
using UnityEngine;
using UnityEngine.Rendering;
using BF = Il2CppSystem.Reflection.BindingFlags;

namespace LetheHotEnums;

static class AssetInspect
{
    static string Dir => Path.Combine(TestRunner.Dir, "assets");
    const int MaxComps = 300, MaxFields = 80, MaxText = 160;

    // ---------- 필드 ----------
    static readonly HashSet<string> StopTypes = new() { "MonoBehaviour", "Behaviour", "Component", "Object", "ScriptableObject", "UIBehaviour" };

    public static JsonArray Fields(Il2CppSystem.Object o, int depth = 0)
    {
        var arr = new JsonArray();
        var seen = new HashSet<string>();
        for (var t = o.GetIl2CppType(); t != null && !StopTypes.Contains(t.Name); t = t.BaseType)
        {
            // 게임 스크립트가 유니티 기본 형식(Image 등)을 물려받았으면 유니티 쪽 내부 필드는 빼고 본다
            if (t.Namespace != null && t.Namespace.StartsWith("UnityEngine") && t.FullName != o.GetIl2CppType().FullName) break;
            foreach (var f in t.GetFields(BF.Instance | BF.Public | BF.NonPublic | BF.DeclaredOnly))
            {
                if (arr.Count >= MaxFields) { arr.Add(new JsonObject { ["n"] = "…", ["t"] = "", ["v"] = $"필드가 더 있어요 (앞 {MaxFields}개만)" }); return arr; }
                var n = f.Name;
                if (n.StartsWith("<")) n = n.Substring(1, Math.Max(0, n.IndexOf('>') - 1)); // 자동 속성
                if (!seen.Add(n)) continue;
                string v;
                try { v = Show(f.GetValue(o), depth); } catch (Exception e) { v = "(못 읽음: " + e.GetType().Name + ")"; }
                arr.Add(new JsonObject { ["n"] = n, ["t"] = TypeName(f.FieldType), ["v"] = v });
            }
        }
        // 유니티 기본 컴포넌트(Transform·SpriteRenderer …)는 C# 필드가 없어서 속성을 대신 보여 준다 (인터롭 래퍼로 읽어야 값이 맞다)
        var ns = o.GetIl2CppType().Namespace ?? "";
        if (depth == 0 && (arr.Count == 0 || ns.StartsWith("UnityEngine")))
        {
            try
            {
                foreach (var (n, t, v) in InteropProxy.Props(o, 50))
                    if (seen.Add(n)) arr.Add(new JsonObject { ["n"] = n, ["t"] = t, ["v"] = Cut(v) });
            }
            catch { }
        }
        return arr;
    }

    static bool IsUnityObject(Il2CppSystem.Type t)
    {
        for (; t != null; t = t.BaseType) if (t.FullName == "UnityEngine.Object") return true;
        return false;
    }

    static string TypeName(Il2CppSystem.Type t)
    {
        if (t == null) return "";
        var n = t.Name;
        if (t.IsGenericType)
        {
            n = n.Substring(0, Math.Max(0, n.IndexOf('`')));
            n += "<" + string.Join(", ", t.GetGenericArguments().Select(a => a.Name)) + ">";
        }
        return n;
    }

    static int Len(Il2CppSystem.Collections.IList l) => l.Cast<Il2CppSystem.Collections.ICollection>().Count;

    static string Cut(string s) => s.Length > MaxText ? s.Substring(0, MaxText) + "…" : s;

    static string Show(Il2CppSystem.Object v, int depth)
    {
        if (v == null) return "없음";
        var t = v.GetIl2CppType();
        var uo = v.TryCast<UnityEngine.Object>();
        if (uo != null) return uo == null ? "없음 (사라진 객체)" : $"{uo.name} ({t.Name})";
        if (t.FullName == "System.String") return "\"" + Cut(v.ToString()) + "\"";
        if (t.IsPrimitive || t.IsEnum) return v.ToString();
        var list = v.TryCast<Il2CppSystem.Collections.IList>();
        if (list != null)
        {
            var parts = new List<string>();
            for (int i = 0; i < Len(list) && i < 4; i++)
            {
                try { parts.Add(Show(list[i], depth + 1)); } catch { parts.Add("?"); }
            }
            return Cut($"[{Len(list)}개] " + string.Join(", ", parts) + (Len(list) > 4 ? ", …" : ""));
        }
        var s = v.ToString();
        // 직렬화된 작은 클래스·구조체는 안쪽 필드를 한 줄로
        if (depth < 1 && (s == t.FullName || s == t.Name))
        {
            var inner = Fields(v, depth + 1);
            return Cut("{" + string.Join(", ", inner.Take(8).Select(x => $"{x!["n"]}={x!["v"]}")) + (inner.Count > 8 ? ", …" : "") + "}");
        }
        return Cut(s);
    }

    // GameObject 트리 전체의 컴포넌트와 필드
    public static JsonArray Comps(GameObject go)
    {
        var arr = new JsonArray();
        void walk(Transform tr, string path)
        {
            if (arr.Count >= MaxComps) return;
            foreach (var c in tr.GetComponents<Component>())
            {
                if (c == null || arr.Count >= MaxComps) continue;
                JsonArray f;
                try { f = Fields(c); } catch (Exception e) { f = new JsonArray { new JsonObject { ["n"] = "오류", ["t"] = "", ["v"] = e.Message } }; }
                arr.Add(new JsonObject { ["path"] = path, ["type"] = c.GetIl2CppType().Name, ["fields"] = f });
            }
            for (int i = 0; i < tr.childCount; i++) walk(tr.GetChild(i), path + "/" + tr.GetChild(i).name);
        }
        walk(go.transform, go.name);
        return arr;
    }

    // 이름으로 필드(또는 속성) 값 하나
    static Il2CppSystem.Object Get(Il2CppSystem.Object o, string name)
    {
        for (var t = o.GetIl2CppType(); t != null; t = t.BaseType)
        {
            var f = t.GetField(name, BF.Instance | BF.Public | BF.NonPublic | BF.DeclaredOnly);
            if (f != null) return f.GetValue(o);
            var p = t.GetProperty(name, BF.Instance | BF.Public | BF.NonPublic | BF.DeclaredOnly);
            if (p != null && p.CanRead) return p.GetValue(o, null);
        }
        return null;
    }

    // ---------- 소리 ----------
    public static void Wav(string id, AudioClip clip, JsonObject res)
    {
        res["info"] = $"소리 {clip.length:0.00}초 · {clip.frequency}Hz · {clip.channels}채널 · {clip.loadType}";
        if (clip.loadState != AudioDataLoadState.Loaded) clip.LoadAudioData();
        int n = clip.samples * clip.channels;
        if (n <= 0 || n > 48000 * 2 * 600) { res["wavError"] = "소리가 너무 길거나 비어 있어요"; return; }
        var buf = new Il2CppStructArray<float>(n);
        if (!clip.GetData(buf, 0)) { res["wavError"] = $"이 소리는 꺼낼 수 없어요 ({clip.loadType} — 압축된 채로 재생하는 소리)"; return; }
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms);
        w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(36 + n * 2); w.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
        w.Write(16); w.Write((short)1); w.Write((short)clip.channels); w.Write(clip.frequency);
        w.Write(clip.frequency * clip.channels * 2); w.Write((short)(clip.channels * 2)); w.Write((short)16);
        w.Write(Encoding.ASCII.GetBytes("data")); w.Write(n * 2);
        for (int i = 0; i < n; i++) w.Write((short)Math.Clamp(buf[i] * 32767f, -32768f, 32767f));
        w.Flush();
        File.WriteAllBytes(Path.Combine(Dir, id + ".wav"), ms.ToArray());
        res["wav"] = id + ".wav";
    }

    // ---------- 글·바이트 원본 ----------
    public static void Raw(string id, TextAsset txt, JsonObject res)
    {
        var b = txt.bytes;
        if (b == null) return;
        var bytes = (byte[])b;
        File.WriteAllBytes(Path.Combine(Dir, id + ".bin"), bytes);
        res["raw"] = id + ".bin";
        res["rawSize"] = bytes.Length;
        int bad = 0;
        for (int i = 0; i < Math.Min(bytes.Length, 4096); i++) if (bytes[i] == 0) bad++;
        if (bad == 0) { var s = txt.text ?? ""; res["text"] = s.Length > 400_000 ? s.Substring(0, 400_000) : s; }
        else res["info"] = $"바이트 파일 {bytes.Length:N0}바이트 (글이 아니에요 — 원본 저장으로 받으세요)";
    }

    // ---------- 3D 모델 (obj) ----------
    public static void Obj(string id, GameObject go, Mesh single, JsonObject res)
    {
        var parts = new List<(Mesh m, Matrix4x4 mx, string name)>();
        if (single != null) parts.Add((single, Matrix4x4.identity, single.name));
        else
        {
            var root = go.transform.worldToLocalMatrix;
            foreach (var mf in go.GetComponentsInChildren<MeshFilter>(true))
                if (mf.sharedMesh != null) parts.Add((mf.sharedMesh, root * mf.transform.localToWorldMatrix, mf.name));
            foreach (var sk in go.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                if (sk.sharedMesh != null) parts.Add((sk.sharedMesh, root * sk.transform.localToWorldMatrix, sk.name));
        }
        if (parts.Count == 0) return;
        var sb = new StringBuilder("# LETHE IDE 에셋 보기에서 꺼냄\n");
        int baseV = 1, verts = 0, tris = 0;
        var errs = new List<string>();
        foreach (var (m, mx, name) in parts.Take(64))
        {
            if (!ReadMesh(m, out var pos, out var uv, out var idx, out var why)) { errs.Add($"{name}: {why}"); continue; }
            sb.Append("o ").Append(name.Replace(' ', '_')).Append('\n');
            foreach (var p in pos) { var q = mx.MultiplyPoint3x4(p); sb.Append($"v {-q.x:0.######} {q.y:0.######} {q.z:0.######}\n"); }
            if (uv != null) foreach (var t in uv) sb.Append($"vt {t.x:0.######} {t.y:0.######}\n");
            for (int i = 0; i + 2 < idx.Length; i += 3)
            {
                // x 를 뒤집었으니(유니티 왼손 → obj 오른손) 감는 순서도 뒤집는다
                int a = idx[i] + baseV, b = idx[i + 2] + baseV, c = idx[i + 1] + baseV;
                sb.Append(uv != null ? $"f {a}/{a} {b}/{b} {c}/{c}\n" : $"f {a} {b} {c}\n");
            }
            baseV += pos.Length; verts += pos.Length; tris += idx.Length / 3;
        }
        if (verts == 0) { res["objError"] = "모델을 못 읽었어요 — " + string.Join(" · ", errs.Take(3)); return; }
        File.WriteAllText(Path.Combine(Dir, id + ".obj"), sb.ToString());
        res["obj"] = id + ".obj";
        res["objInfo"] = $"메시 {parts.Count - errs.Count}개 · 점 {verts:N0} · 삼각형 {tris:N0}" + (errs.Count > 0 ? $" (못 읽은 메시 {errs.Count}개)" : "");
    }

    static bool ReadMesh(Mesh m, out Vector3[] pos, out Vector2[] uv, out int[] idx, out string why)
    {
        pos = null; uv = null; idx = null; why = "";
        if (m.isReadable)
        {
            pos = m.vertices;
            var u = m.uv; uv = u != null && u.Length == pos.Length ? u : null;
            idx = m.triangles;
            return pos.Length > 0;
        }
        // 읽기 막힌 메시는 GPU 버퍼에서 직접 읽는다
        try
        {
            int n = m.vertexCount;
            pos = ReadAttr(m, VertexAttribute.Position, 3, n)?.Select(a => new Vector3(a[0], a[1], a[2])).ToArray();
            if (pos == null) { why = "점 위치 형식을 모름"; return false; }
            uv = ReadAttr(m, VertexAttribute.TexCoord0, 2, n)?.Select(a => new Vector2(a[0], a[1])).ToArray();
            var ib = m.GetIndexBuffer();
            var ibytes = new Il2CppStructArray<byte>(ib.count * ib.stride);
            ib.GetData(ibytes.Cast<Il2CppSystem.Array>());
            ib.Release();
            var raw = (byte[])ibytes;
            var all = new List<int>();
            bool i16 = m.indexFormat == IndexFormat.UInt16;
            for (int s = 0; s < m.subMeshCount; s++)
            {
                var d = m.GetSubMesh(s);
                if (d.topology != MeshTopology.Triangles) continue;
                for (int k = 0; k < d.indexCount; k++)
                {
                    int at = d.indexStart + k;
                    all.Add((i16 ? BitConverter.ToUInt16(raw, at * 2) : (int)BitConverter.ToUInt32(raw, at * 4)) + d.baseVertex);
                }
            }
            idx = all.ToArray();
            return true;
        }
        catch (Exception e) { why = e.Message; return false; }
    }

    static List<float[]> ReadAttr(Mesh m, VertexAttribute a, int dim, int n)
    {
        if (!m.HasVertexAttribute(a)) return null;
        var fmt = m.GetVertexAttributeFormat(a);
        if (fmt != VertexAttributeFormat.Float32 && fmt != VertexAttributeFormat.Float16) return null;
        int stream = m.GetVertexAttributeStream(a), off = m.GetVertexAttributeOffset(a), stride = m.GetVertexBufferStride(stream);
        var vb = m.GetVertexBuffer(stream);
        var bytes = new Il2CppStructArray<byte>(vb.count * vb.stride);
        vb.GetData(bytes.Cast<Il2CppSystem.Array>());
        vb.Release();
        var raw = (byte[])bytes;
        var outp = new List<float[]>(n);
        for (int i = 0; i < n; i++)
        {
            var v = new float[dim];
            for (int c = 0; c < dim; c++)
            {
                int at = i * stride + off + c * (fmt == VertexAttributeFormat.Float32 ? 4 : 2);
                v[c] = fmt == VertexAttributeFormat.Float32 ? BitConverter.ToSingle(raw, at) : (float)BitConverter.ToHalf(raw, at);
            }
            outp.Add(v);
        }
        return outp;
    }

    // ---------- Spine 묶음 (skel/json + atlas + 그림) ----------
    // SkeletonAnimation·SkeletonGraphic 등의 skeletonDataAsset 을 따라가서 폴더 하나에 모은다 → 연결 프로그램이 zip 으로 묶는다
    public static void Spine(string id, GameObject go, JsonObject res)
    {
        // 한 프리팹에 Spine 이 여럿일 수 있다(몸·무기·효과) — 서로 다른 것을 모두 폴더별로
        var sdas = new List<Il2CppSystem.Object>();
        var names = new HashSet<string>();
        foreach (var c in go.GetComponentsInChildren<Component>(true))
        {
            if (c == null || sdas.Count >= 12) continue;
            Il2CppSystem.Object sda = null;
            try { sda = Get(c, "skeletonDataAsset"); } catch { }
            var n = sda?.TryCast<UnityEngine.Object>()?.name;
            if (n != null && names.Add(n)) sdas.Add(sda);
        }
        if (sdas.Count == 0) return;
        var dir = Path.Combine(Dir, id + ".spine");
        Directory.CreateDirectory(dir);
        var files = new JsonArray();
        foreach (var sda in sdas)
        {
            var baseName = Safe(sda.TryCast<UnityEngine.Object>().name).Replace("_SkeletonData", "");
            var sub = Path.Combine(dir, baseName);
            Directory.CreateDirectory(sub);
            var skel = Get(sda, "skeletonJSON")?.TryCast<TextAsset>();
            if (skel != null)
            {
                var b = (byte[])skel.bytes;
                bool json = b.Length > 0 && b[0] == (byte)'{';
                var fn = baseName + (json ? ".json" : ".skel");
                File.WriteAllBytes(Path.Combine(sub, fn), b);
                files.Add(baseName + "/" + fn);
            }
            var atlases = Get(sda, "atlasAssets")?.TryCast<Il2CppSystem.Collections.IList>();
            for (int i = 0; atlases != null && i < Len(atlases); i++)
            {
                var aa = atlases[i];
                if (aa == null) continue;
                var af = Get(aa, "atlasFile")?.TryCast<TextAsset>();
                if (af != null)
                {
                    var fn = Safe(af.name.EndsWith(".atlas") ? af.name : af.name + ".atlas");
                    File.WriteAllText(Path.Combine(sub, fn), af.text);
                    files.Add(baseName + "/" + fn);
                }
                var mats = Get(aa, "materials")?.TryCast<Il2CppSystem.Collections.IList>();
                for (int k = 0; mats != null && k < Len(mats); k++)
                {
                    var tex = mats[k]?.TryCast<Material>()?.mainTexture?.TryCast<Texture2D>();
                    if (tex == null) continue;
                    var fn = Safe(tex.name) + ".png";
                    AssetBrowser.WriteTexturePng(tex, Path.Combine(sub, fn));
                    files.Add(baseName + "/" + fn);
                }
            }
        }
        if (files.Count == 0) return;
        res["spine"] = id + ".spine";
        res["spineFiles"] = files;
    }

    static string Safe(string s) => new string(s.Select(ch => char.IsLetterOrDigit(ch) || ch is '_' or '-' or '.' ? ch : '_').ToArray());

    // ---------- 애니메이션 ----------
    public static void Clip(AnimationClip c, JsonObject res)
    {
        res["info"] = $"애니메이션 {c.length:0.00}초 · {c.frameRate:0}fps · {(c.legacy ? "레거시" : "메카님")} · {c.wrapMode} · 이벤트 {c.events?.Length ?? 0}개";
        var ev = c.events;
        if (ev != null && ev.Length > 0)
            res["text"] = string.Join("\n", ev.Take(200).Select(e => $"{e.time:0.000}초  {e.functionName}({e.stringParameter}{(e.intParameter != 0 ? ", " + e.intParameter : "")}{(e.floatParameter != 0 ? ", " + e.floatParameter : "")})"));
    }
}
