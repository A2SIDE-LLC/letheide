// letheide-link 가 -batchmode 로 부르는 빌드 스크립트.
// spec.json(파티클 설정) → 프리팹 → 윈도우용 AssetBundle. 게임 Motions 플러그인이 props 의 prefab 으로 띄운다.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

public static class LetheVfxBuild
{
    const string Root = "Assets/LetheVfx";
    const string Out = Root + "/Out";

    static string Arg(string name)
    {
        var a = Environment.GetCommandLineArgs();
        for (int i = 0; i < a.Length - 1; i++)
            if (a[i] == name) return a[i + 1];
        return null;
    }

    static void Log(string s) { Debug.Log("[Lethe] " + s); }

    public static void Build()
    {
        try
        {
            Run();
            EditorApplication.Exit(0);
        }
        catch (Exception e)
        {
            Debug.LogError("[Lethe] 실패: " + e.Message + "\n" + e.StackTrace);
            EditorApplication.Exit(1);
        }
    }

    static void Run()
    {
        string specPath = Arg("-lethespec"), outDir = Arg("-letheout");
        if (specPath == null || outDir == null) throw new Exception("-lethespec / -letheout 이 필요해요");
        var spec = (Dictionary<string, object>)Mini.Parse(File.ReadAllText(specPath, Encoding.UTF8));

        EnsurePipeline();
        if (AssetDatabase.IsValidFolder(Out)) AssetDatabase.DeleteAsset(Out);
        Folder(Out);

        var tex = spec.ContainsKey("textures") ? (Dictionary<string, object>)spec["textures"] : new Dictionary<string, object>();
        foreach (var kv in tex) ImportTex((string)kv.Value);

        var assets = new List<string>();
        foreach (var p in (List<object>)spec["prefabs"])
        {
            var pd = (Dictionary<string, object>)p;
            string name = (string)pd["name"];
            var s = (Dictionary<string, object>)pd["spec"];
            var go = new GameObject(name);
            try
            {
                int n = 0;
                Configure(go, s, tex, Out + "/" + name, ref n);
                string path = Out + "/" + name + ".prefab";
                PrefabUtility.SaveAsPrefabAsset(go, path);
                assets.Add(path);
                Log("프리팹 " + name + " (파티클 " + n + "개)");
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(go);
            }
        }
        AssetDatabase.SaveAssets();

        string bundle = (string)spec["bundle"];
        Directory.CreateDirectory(outDir);
        var build = new AssetBundleBuild { assetBundleName = bundle + ".bundle", assetNames = assets.ToArray() };
        var m = BuildPipeline.BuildAssetBundles(outDir, new[] { build }, BuildAssetBundleOptions.ChunkBasedCompression, BuildTarget.StandaloneWindows64);
        if (m == null) throw new Exception("BuildAssetBundles 실패 (위 로그 참고)");
        Verify(Path.Combine(outDir, bundle + ".bundle"), assets.Count);
        Log("번들 " + bundle + ".bundle");
    }

    // 만든 번들을 다시 열어 프리팹·파티클·셰이더가 들어 있는지 본다
    static void Verify(string file, int want)
    {
        AssetBundle.UnloadAllAssetBundles(true);
        var b = AssetBundle.LoadFromFile(file);
        if (b == null) throw new Exception("만든 번들을 다시 열 수 없어요");
        try
        {
            int ok = 0;
            foreach (var name in b.GetAllAssetNames())
            {
                if (!name.EndsWith(".prefab")) continue;
                var go = b.LoadAsset<GameObject>(name);
                var systems = go.GetComponentsInChildren<ParticleSystem>(true);
                if (systems.Length == 0) throw new Exception(name + " 에 파티클이 없어요");
                foreach (var ps in systems)
                {
                    var mat = ps.GetComponent<ParticleSystemRenderer>().sharedMaterial;
                    if (mat == null || mat.shader == null || !mat.shader.isSupported && mat.shader.name.Contains("Error"))
                        throw new Exception(name + " 의 재질/셰이더가 비었어요");
                }
                Log("확인 " + name + " · 파티클 " + systems.Length + " · 셰이더 " + systems[0].GetComponent<ParticleSystemRenderer>().sharedMaterial.shader.name);
                ok++;
            }
            if (ok != want) throw new Exception("프리팹 수가 달라요: " + ok + "/" + want);
        }
        finally
        {
            b.Unload(true);
        }
    }

    // ── 파이프라인: 게임이 URP 라서 URP 셰이더로 만들고, 변형 제거도 URP 기준이 되게 한다
    static void EnsurePipeline()
    {
        var target = BuildTarget.StandaloneWindows64;
        PlayerSettings.SetUseDefaultGraphicsAPIs(target, false);
        PlayerSettings.SetGraphicsAPIs(target, new[] { GraphicsDeviceType.Direct3D12, GraphicsDeviceType.Direct3D11, GraphicsDeviceType.Vulkan });
        if (GraphicsSettings.defaultRenderPipeline is UniversalRenderPipelineAsset) return;
        try
        {
            Folder(Root + "/Settings");
            var data = ScriptableObject.CreateInstance<UniversalRendererData>();
            AssetDatabase.CreateAsset(data, Root + "/Settings/Renderer.asset");
            var asset = UniversalRenderPipelineAsset.Create(data);
            AssetDatabase.CreateAsset(asset, Root + "/Settings/URP.asset");
            GraphicsSettings.defaultRenderPipeline = asset;
            QualitySettings.renderPipeline = asset;
            AssetDatabase.SaveAssets();
            Log("URP 설정 만듦");
        }
        catch (Exception e)
        {
            Debug.LogWarning("[Lethe] URP 설정을 못 만들었어요: " + e.Message);
        }
    }

    static void Folder(string path)
    {
        if (AssetDatabase.IsValidFolder(path)) return;
        string parent = Path.GetDirectoryName(path).Replace('\\', '/');
        Folder(parent);
        AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
    }

    static void ImportTex(string path)
    {
        AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceSynchronousImport);
        var imp = AssetImporter.GetAtPath(path) as TextureImporter;
        if (imp == null) return;
        imp.textureType = TextureImporterType.Default;
        imp.alphaIsTransparency = true;
        imp.wrapMode = TextureWrapMode.Clamp;
        imp.sRGBTexture = true;
        imp.SaveAndReimport();
    }

    static Texture2D softTex;
    static Texture2D Soft()
    {
        if (softTex != null) return softTex;
        string path = Root + "/soft.png";
        if (!File.Exists(path))
        {
            Folder(Root);
            var t = new Texture2D(64, 64, TextureFormat.RGBA32, false);
            for (int y = 0; y < 64; y++)
                for (int x = 0; x < 64; x++)
                {
                    float d = Vector2.Distance(new Vector2(x + 0.5f, y + 0.5f), new Vector2(32, 32)) / 32f;
                    float a = Mathf.Clamp01(1 - d);
                    t.SetPixel(x, y, new Color(1, 1, 1, a * a));
                }
            File.WriteAllBytes(path, t.EncodeToPNG());
            UnityEngine.Object.DestroyImmediate(t);
        }
        ImportTex(path);
        softTex = AssetDatabase.LoadAssetAtPath<Texture2D>(path);
        return softTex;
    }

    // ── 파티클 하나 (+ children)
    static void Configure(GameObject go, Dictionary<string, object> s, Dictionary<string, object> tex, string matBase, ref int n)
    {
        int idx = n++;
        var ps = go.AddComponent<ParticleSystem>();
        var r = go.GetComponent<ParticleSystemRenderer>();
        ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);

        var main = ps.main;
        main.duration = Mathf.Max(0.05f, F(s, "duration", 1f));
        main.loop = B(s, "loop", false);
        main.prewarm = main.loop && B(s, "prewarm", false);
        main.startLifetime = Range(s, "lifetime", 0.4f, 0.8f, 1);
        main.startSpeed = Range(s, "speed", 1f, 3f, 1);
        main.startSize = Range(s, "size", 0.2f, 0.4f, 1);
        if (s.ContainsKey("rotation")) main.startRotation = Range(s, "rotation", 0, 0, Mathf.Deg2Rad);
        main.startColor = Col(Str(s, "color", "#ffffff"));
        main.gravityModifier = F(s, "gravity", 0f);
        main.maxParticles = (int)F(s, "maxParticles", 300);
        main.simulationSpace = Str(s, "space", "local") == "world" ? ParticleSystemSimulationSpace.World : ParticleSystemSimulationSpace.Local;
        main.scalingMode = ParticleSystemScalingMode.Hierarchy;
        main.playOnAwake = true;

        var em = ps.emission;
        em.rateOverTime = F(s, "rate", 0f);
        if (s.ContainsKey("bursts"))
        {
            var list = new List<ParticleSystem.Burst>();
            foreach (var o in (List<object>)s["bursts"])
            {
                var b = (Dictionary<string, object>)o;
                list.Add(new ParticleSystem.Burst(F(b, "time", 0), (short)F(b, "count", 10)));
            }
            em.SetBursts(list.ToArray());
        }

        var sh = ps.shape;
        sh.enabled = true;
        sh.shapeType = ParticleSystemShapeType.Sphere;
        sh.radius = 0.05f;
        if (s.ContainsKey("shape"))
        {
            var d = (Dictionary<string, object>)s["shape"];
            switch (Str(d, "type", "sphere"))
            {
                case "cone": sh.shapeType = ParticleSystemShapeType.Cone; break;
                case "hemisphere": sh.shapeType = ParticleSystemShapeType.Hemisphere; break;
                case "circle": sh.shapeType = ParticleSystemShapeType.Circle; break;
                case "edge": sh.shapeType = ParticleSystemShapeType.SingleSidedEdge; break;
                case "box": sh.shapeType = ParticleSystemShapeType.Box; break;
                default: sh.shapeType = ParticleSystemShapeType.Sphere; break;
            }
            sh.angle = F(d, "angle", 25);
            sh.radius = Mathf.Max(0.0001f, F(d, "radius", 0.05f));
            sh.arc = F(d, "arc", 360);
            if (d.ContainsKey("rotation")) sh.rotation = V3(d["rotation"], Vector3.zero);
            if (d.ContainsKey("scale")) sh.scale = V3(d["scale"], Vector3.one);
        }

        if (s.ContainsKey("colorOverLifetime"))
        {
            var cols = new List<GradientColorKey>();
            var alphas = new List<GradientAlphaKey>();
            foreach (var o in (List<object>)s["colorOverLifetime"])
            {
                var k = (Dictionary<string, object>)o;
                float t = Mathf.Clamp01(F(k, "t", 0));
                if (k.ContainsKey("color") && cols.Count < 8) cols.Add(new GradientColorKey(Col(Str(k, "color", "#ffffff")), t));
                if (k.ContainsKey("alpha") && alphas.Count < 8) alphas.Add(new GradientAlphaKey(F(k, "alpha", 1), t));
            }
            if (cols.Count == 0) cols.Add(new GradientColorKey(Color.white, 0));
            if (alphas.Count == 0) alphas.Add(new GradientAlphaKey(1, 0));
            var g = new Gradient();
            g.SetKeys(cols.ToArray(), alphas.ToArray());
            var col = ps.colorOverLifetime;
            col.enabled = true;
            col.color = new ParticleSystem.MinMaxGradient(g);
        }

        if (s.ContainsKey("sizeOverLifetime"))
        {
            var curve = new AnimationCurve();
            foreach (var o in (List<object>)s["sizeOverLifetime"])
            {
                var k = (Dictionary<string, object>)o;
                curve.AddKey(Mathf.Clamp01(F(k, "t", 0)), F(k, "v", 1));
            }
            var sol = ps.sizeOverLifetime;
            sol.enabled = true;
            sol.size = new ParticleSystem.MinMaxCurve(1f, curve);
        }

        if (s.ContainsKey("spinSpeed"))
        {
            var rot = ps.rotationOverLifetime;
            rot.enabled = true;
            rot.z = Range(s, "spinSpeed", 0, 0, Mathf.Deg2Rad);
        }

        if (s.ContainsKey("drag"))
        {
            var lim = ps.limitVelocityOverLifetime;
            lim.enabled = true;
            lim.drag = F(s, "drag", 0);
            lim.limit = 1000f;
        }

        if (s.ContainsKey("noise"))
        {
            var d = (Dictionary<string, object>)s["noise"];
            var nz = ps.noise;
            nz.enabled = true;
            nz.strength = F(d, "strength", 0.5f);
            nz.frequency = F(d, "frequency", 0.5f);
        }

        if (s.ContainsKey("sheet"))
        {
            var a = (List<object>)s["sheet"];
            var tsa = ps.textureSheetAnimation;
            tsa.enabled = true;
            tsa.numTilesX = Mathf.Max(1, (int)Num(a[0]));
            tsa.numTilesY = a.Count > 1 ? Mathf.Max(1, (int)Num(a[1])) : 1;
        }

        // 렌더러
        if (Str(s, "render", "billboard") == "stretched")
        {
            r.renderMode = ParticleSystemRenderMode.Stretch;
            var st = s.ContainsKey("stretch") ? (Dictionary<string, object>)s["stretch"] : new Dictionary<string, object>();
            r.lengthScale = F(st, "length", 2);
            r.velocityScale = F(st, "speed", 0.1f);
        }
        else r.renderMode = ParticleSystemRenderMode.Billboard;
        r.sortingOrder = (int)F(s, "order", 1001);
        r.sharedMaterial = MakeMaterial(s, tex, matBase + "_" + idx + ".mat");

        if (s.ContainsKey("position")) go.transform.localPosition = V3(s["position"], Vector3.zero);
        float scale = F(s, "scale", 1);
        if (scale > 0) go.transform.localScale = Vector3.one * scale;

        if (s.ContainsKey("children"))
        {
            int i = 0;
            foreach (var o in (List<object>)s["children"])
            {
                var child = new GameObject(go.name + "_" + i++);
                child.transform.SetParent(go.transform, false);
                Configure(child, (Dictionary<string, object>)o, tex, matBase, ref n);
            }
        }
    }

    static Material MakeMaterial(Dictionary<string, object> s, Dictionary<string, object> tex, string path)
    {
        var shader = Shader.Find("Universal Render Pipeline/Particles/Unlit");
        if (shader == null) throw new Exception("URP 파티클 셰이더를 못 찾았어요 (URP 패키지 확인)");
        var mat = new Material(shader);
        Texture2D t = null;
        string key = Str(s, "texture", "");
        if (key != "" && tex.ContainsKey(key)) t = AssetDatabase.LoadAssetAtPath<Texture2D>((string)tex[key]);
        if (key != "" && t == null) Debug.LogWarning("[Lethe] 텍스처 " + key + " 를 못 읽어서 기본 원형을 써요");
        mat.SetTexture("_BaseMap", t != null ? t : Soft());
        mat.SetColor("_BaseColor", Color.white);
        bool add = Str(s, "blend", "alpha") == "additive";
        mat.SetFloat("_Surface", 1);
        mat.SetFloat("_Blend", add ? 2 : 0);
        mat.SetOverrideTag("RenderType", "Transparent");
        mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
        mat.SetFloat("_DstBlend", (float)(add ? BlendMode.One : BlendMode.OneMinusSrcAlpha));
        mat.SetFloat("_SrcBlendAlpha", (float)BlendMode.One);
        mat.SetFloat("_DstBlendAlpha", (float)(add ? BlendMode.One : BlendMode.OneMinusSrcAlpha));
        mat.SetFloat("_ZWrite", 0);
        mat.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
        mat.renderQueue = (int)RenderQueue.Transparent;
        // URP 에디터가 있으면 그쪽 규칙으로 키워드를 한 번 더 맞춘다
        var gui = Type.GetType("UnityEditor.BaseShaderGUI, Unity.RenderPipelines.Universal.Editor");
        var setup = gui?.GetMethod("SetupMaterialBlendMode", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(Material) }, null);
        try { setup?.Invoke(null, new object[] { mat }); } catch (Exception) { }
        AssetDatabase.CreateAsset(mat, path);
        return mat;
    }

    // ── 값 읽기
    static double Num(object o)
    {
        if (o is double d) return d;
        if (o is bool b) return b ? 1 : 0;
        if (o is string s && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return v;
        return 0;
    }

    static float F(Dictionary<string, object> s, string k, float def) => s.ContainsKey(k) && s[k] != null ? (float)Num(s[k]) : def;
    static bool B(Dictionary<string, object> s, string k, bool def) => s.ContainsKey(k) && s[k] is bool b ? b : def;
    static string Str(Dictionary<string, object> s, string k, string def) => s.ContainsKey(k) && s[k] is string v ? v : def;

    static ParticleSystem.MinMaxCurve Range(Dictionary<string, object> s, string k, float a, float b, float mul)
    {
        if (s.ContainsKey(k))
        {
            if (s[k] is List<object> l && l.Count > 0)
            {
                a = (float)Num(l[0]);
                b = l.Count > 1 ? (float)Num(l[1]) : a;
            }
            else a = b = (float)Num(s[k]);
        }
        return a == b ? new ParticleSystem.MinMaxCurve(a * mul) : new ParticleSystem.MinMaxCurve(a * mul, b * mul);
    }

    static Vector3 V3(object o, Vector3 def)
    {
        if (!(o is List<object> l)) return def;
        return new Vector3(l.Count > 0 ? (float)Num(l[0]) : def.x, l.Count > 1 ? (float)Num(l[1]) : def.y, l.Count > 2 ? (float)Num(l[2]) : def.z);
    }

    static Color Col(string hex)
    {
        return ColorUtility.TryParseHtmlString(hex.StartsWith("#") ? hex : "#" + hex, out var c) ? c : Color.white;
    }
}

// 작은 JSON 읽기 (Dictionary / List / double / string / bool / null)
static class Mini
{
    public static object Parse(string s)
    {
        int i = 0;
        var v = Value(s, ref i);
        return v;
    }

    static void Ws(string s, ref int i)
    {
        while (i < s.Length && char.IsWhiteSpace(s[i])) i++;
    }

    static object Value(string s, ref int i)
    {
        Ws(s, ref i);
        if (i >= s.Length) throw new Exception("JSON 이 끝났어요");
        char c = s[i];
        if (c == '{')
        {
            var d = new Dictionary<string, object>();
            i++;
            Ws(s, ref i);
            if (s[i] == '}') { i++; return d; }
            while (true)
            {
                Ws(s, ref i);
                string k = Str(s, ref i);
                Ws(s, ref i);
                if (s[i++] != ':') throw new Exception("JSON ':' 가 없어요");
                d[k] = Value(s, ref i);
                Ws(s, ref i);
                if (s[i] == ',') { i++; continue; }
                if (s[i] == '}') { i++; return d; }
                throw new Exception("JSON 객체가 이상해요");
            }
        }
        if (c == '[')
        {
            var l = new List<object>();
            i++;
            Ws(s, ref i);
            if (s[i] == ']') { i++; return l; }
            while (true)
            {
                l.Add(Value(s, ref i));
                Ws(s, ref i);
                if (s[i] == ',') { i++; continue; }
                if (s[i] == ']') { i++; return l; }
                throw new Exception("JSON 배열이 이상해요");
            }
        }
        if (c == '"') return Str(s, ref i);
        if (s.Substring(i).StartsWith("true")) { i += 4; return true; }
        if (s.Substring(i).StartsWith("false")) { i += 5; return false; }
        if (s.Substring(i).StartsWith("null")) { i += 4; return null; }
        int st = i;
        while (i < s.Length && "+-0123456789.eE".IndexOf(s[i]) >= 0) i++;
        return double.Parse(s.Substring(st, i - st), NumberStyles.Float, CultureInfo.InvariantCulture);
    }

    static string Str(string s, ref int i)
    {
        if (s[i] != '"') throw new Exception("JSON 문자열이 아니에요");
        i++;
        var sb = new StringBuilder();
        while (s[i] != '"')
        {
            if (s[i] == '\\')
            {
                i++;
                char e = s[i];
                if (e == 'n') sb.Append('\n');
                else if (e == 't') sb.Append('\t');
                else if (e == 'r') sb.Append('\r');
                else if (e == 'b') sb.Append('\b');
                else if (e == 'f') sb.Append('\f');
                else if (e == 'u') { sb.Append((char)Convert.ToInt32(s.Substring(i + 1, 4), 16)); i += 4; }
                else sb.Append(e);
                i++;
            }
            else sb.Append(s[i++]);
        }
        i++;
        return sb.ToString();
    }
}
