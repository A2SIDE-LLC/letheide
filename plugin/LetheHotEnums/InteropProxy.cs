// 유니티 기본 컴포넌트(Transform · SpriteRenderer …)의 속성은 IL2CPP 리플렉션으로 읽으면 엉터리 값이 나온다
// (속이 네이티브 함수라서). 인터롭이 만든 C# 래퍼 형식으로 감싸서 그 속성을 쓰면 제대로 읽고 쓸 수 있다.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text.Json.Nodes;
using Il2CppInterop.Runtime.InteropTypes;

namespace LetheHotEnums;

static class InteropProxy
{
    static readonly Dictionary<string, Type> types = new();

    static Type Find(string fullName)
    {
        if (types.TryGetValue(fullName, out var t)) return t;
        t = AppDomain.CurrentDomain.GetAssemblies()
            .Select(a => { try { return a.GetType(fullName); } catch { return null; } })
            .FirstOrDefault(x => x != null && typeof(Il2CppObjectBase).IsAssignableFrom(x));
        return types[fullName] = t;
    }

    public static object Wrap(Il2CppSystem.Object o)
    {
        var t = Find(o.GetIl2CppType().FullName);
        return t == null ? null : Activator.CreateInstance(t, o.Pointer);
    }

    // 꺼내 보면 안 되는 속성 (읽기만 해도 복사본을 만들거나 경고를 낸다)
    static readonly HashSet<string> Bad = new() { "gameObject", "transform", "tag", "hideFlags", "name", "material", "materials", "mesh", "runInEditMode", "useGUILayout", "isActiveAndEnabled" };

    static bool Shown(PropertyInfo p)
    {
        if (!p.CanRead || p.GetIndexParameters().Length > 0 || Bad.Contains(p.Name) || p.GetCustomAttribute<ObsoleteAttribute>() != null) return false;
        if (p.DeclaringType?.Namespace?.StartsWith("UnityEngine") != true) return false;
        var t = p.PropertyType;
        return t.IsPrimitive || t.IsEnum || t == typeof(string) || (t.IsValueType && t.Namespace?.StartsWith("UnityEngine") == true) || typeof(UnityEngine.Object).IsAssignableFrom(t);
    }

    public static IEnumerable<(string n, string t, string v)> Props(Il2CppSystem.Object o, int max)
    {
        var w = Wrap(o);
        if (w == null) yield break;
        int n = 0;
        foreach (var p in w.GetType().GetProperties(BindingFlags.Instance | BindingFlags.Public).Where(Shown))
        {
            if (n >= max) yield break;
            string v;
            try
            {
                var x = p.GetValue(w);
                v = x == null ? "없음" : x is UnityEngine.Object uo ? (uo == null ? "없음" : $"{uo.name} ({uo.GetIl2CppType().Name})") : x is IFormattable f ? f.ToString(null, CultureInfo.InvariantCulture) : x.ToString();
            }
            catch { continue; }
            n++;
            yield return (p.Name, p.PropertyType.Name, v);
        }
    }

    // m_Color → color 처럼 고쳐 찾아서 값을 넣는다. 구조체(Vector3 · Color …)는 {"x":…} 모양으로 칸별로
    public static bool Set(Il2CppSystem.Object o, string name, JsonNode v, out string err)
    {
        err = null;
        var w = Wrap(o);
        if (w == null) return false;
        var pn = name.StartsWith("m_") && name.Length > 2 ? char.ToLowerInvariant(name[2]) + name[3..] : name;
        var p = w.GetType().GetProperty(pn, BindingFlags.Instance | BindingFlags.Public);
        if (p == null || !p.CanWrite) return false;
        var t = p.PropertyType;
        if (v is JsonObject jo)
        {
            if (!t.IsValueType) { err = "이 칸은 안쪽 값을 못 바꿔요"; return true; }
            var cur = p.GetValue(w);
            foreach (var (k, x) in jo)
            {
                var f = t.GetField(k, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (f == null || x == null) continue;
                f.SetValue(cur, Prim(x, f.FieldType));
            }
            p.SetValue(w, cur);
            return true;
        }
        if (t.IsValueType && !t.IsPrimitive && !t.IsEnum) { err = $"{t.Name} 는 {{\"x\":…}} 처럼 칸별로 적어 주세요"; return true; }
        p.SetValue(w, Prim(v, t));
        return true;
    }

    static object Prim(JsonNode v, Type t)
    {
        var s = v is JsonValue jv && jv.TryGetValue<string>(out var str) ? str : v.ToJsonString();
        if (t == typeof(string)) return s;
        if (t == typeof(bool)) return s is "1" or "true" or "True";
        if (t.IsEnum) return long.TryParse(s, out var num) ? Enum.ToObject(t, num) : Enum.Parse(t, s, true);
        return Convert.ChangeType(s, t, CultureInfo.InvariantCulture);
    }
}
