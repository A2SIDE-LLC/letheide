// 그림 말고 바꿔치기: TextAsset 내용, 에셋(ScriptableObject · 프리팹 컴포넌트)의 필드 값.
//   custom_replace/<키>              → 그 TextAsset 의 글·바이트를 이 파일로 (게임이 text/bytes 를 읽을 때 대신 준다)
//   custom_replace/<키>.fields.json  → {"fields":{이름:값}} (에셋 자체) 또는 {"components":{"<경로>|<형식>":{이름:값}}} (프리팹)
//     에셋 보기의 "JSON 덤프"와 같은 모양에서 고칠 필드만 남기면 된다. 중첩 객체 · 배열 칸도 같은 모양으로.
//     값은 숫자 · 글 · 참/거짓 · 열거형 이름. 다른 에셋을 가리키는 칸(pptr)은 못 바꾼다.
// 바꾼 객체는 AssetReplace 가 붙잡아 두므로 게임이 다시 불러와도 같은 객체(바뀐 값)를 쓴다.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using HarmonyLib;
using Il2CppInterop.Runtime.InteropTypes.Arrays;
using UnityEngine;
using BF = Il2CppSystem.Reflection.BindingFlags;

namespace LetheHotEnums;

static class ReplaceData
{
    // ---------- TextAsset ----------
    static readonly Dictionary<IntPtr, (string text, byte[] bytes)> texts = new();
    static bool patched;

    public static string Text(UnityEngine.Object obj, byte[] data)
    {
        var ta = obj.TryCast<TextAsset>();
        if (ta == null) return "글(TextAsset)이 아니에요 — " + obj.GetIl2CppType().Name;
        if (!patched)
        {
            var h = new Harmony("LetheHotEnums.ReplaceText");
            h.Patch(AccessTools.PropertyGetter(typeof(TextAsset), nameof(TextAsset.text)), prefix: new HarmonyMethod(typeof(ReplaceData), nameof(TextPrefix)));
            h.Patch(AccessTools.PropertyGetter(typeof(TextAsset), nameof(TextAsset.bytes)), prefix: new HarmonyMethod(typeof(ReplaceData), nameof(BytesPrefix)));
            patched = true;
        }
        var s = System.Text.Encoding.UTF8.GetString(data);
        if (s.Length > 0 && s[0] == '﻿') s = s.Substring(1);
        texts[ta.Pointer] = (s, data);
        return "ok";
    }

    static bool TextPrefix(TextAsset __instance, ref string __result)
    {
        if (__instance == null || !texts.TryGetValue(__instance.Pointer, out var t)) return true;
        __result = t.text;
        return false;
    }

    static bool BytesPrefix(TextAsset __instance, ref Il2CppStructArray<byte> __result)
    {
        if (__instance == null || !texts.TryGetValue(__instance.Pointer, out var t)) return true;
        __result = t.bytes;
        return false;
    }

    // ---------- 필드 값 ----------
    public static string Fields(UnityEngine.Object obj, string json)
    {
        JsonObject root;
        try { root = JsonNode.Parse(json, documentOptions: new System.Text.Json.JsonDocumentOptions { CommentHandling = System.Text.Json.JsonCommentHandling.Skip, AllowTrailingCommas = true })!.AsObject(); }
        catch (Exception e) { return "JSON 을 못 읽었어요: " + e.Message; }
        var log = new Log();
        if (root["components"] is JsonObject comps)
        {
            var go = obj.TryCast<GameObject>();
            if (go == null) return "\"components\" 는 프리팹(GameObject)에만 쓸 수 있어요";
            foreach (var (k, v) in comps)
            {
                var bar = k.LastIndexOf('|');
                var path = bar < 0 ? k : k[..bar];
                var type = bar < 0 ? null : k[(bar + 1)..];
                var tr = Find(go.transform, path);
                if (tr == null) { log.Err($"{k}: 그 경로의 오브젝트가 없어요"); continue; }
                var c = tr.GetComponents<Component>().FirstOrDefault(x => x != null && (type == null || x.GetIl2CppType().Name == type));
                if (c == null) { log.Err($"{k}: 그 형식의 컴포넌트가 없어요"); continue; }
                if (v is JsonObject fo) Set(c, fo, k, log);
            }
        }
        else Set(obj, root["fields"] as JsonObject ?? root, obj.name, log);
        return log.Result();
    }

    class Log
    {
        public int Ok;
        public List<string> Errs = new();
        public void Err(string s) { if (Errs.Count < 12) Errs.Add(s); }
        public string Result() => Errs.Count == 0
            ? (Ok > 0 ? $"ok · 값 {Ok}개 바꿈" : "바꾼 값이 없어요")
            : (Ok > 0 ? $"ok · 값 {Ok}개 바꿈, 못 바꾼 것: " : "못 바꿨어요: ") + string.Join(" · ", Errs);
    }

    // "Root/Child/Grand" — 첫 조각은 루트 이름
    static Transform Find(Transform root, string path)
    {
        var parts = path.Split('/');
        if (parts.Length == 0 || parts[0] != root.name) return parts.Length == 1 && path == "" ? root : null;
        var t = root;
        foreach (var p in parts.Skip(1))
        {
            Transform next = null;
            for (int i = 0; i < t.childCount; i++) if (t.GetChild(i).name == p) { next = t.GetChild(i); break; }
            if (next == null) return null;
            t = next;
        }
        return t;
    }

    static readonly HashSet<string> Skip = new() { "m_GameObject", "m_Script", "m_Name", "m_ObjectHideFlags", "m_CorrespondingSourceObject", "m_PrefabInstance", "m_PrefabAsset", "m_EditorHideFlags", "m_EditorClassIdentifier" };

    static void Set(Il2CppSystem.Object target, JsonObject vals, string where, Log log)
    {
        foreach (var (name, v) in vals)
        {
            if (Skip.Contains(name) || v == null) continue;
            var at = where + "." + name;
            try
            {
                if (!Member(target, name, out var get, out var set, out var type))
                {
                    // 유니티 기본 컴포넌트 속성 (m_Color · m_SortingOrder …)
                    if (InteropProxy.Set(target, name, v, out var perr)) { if (perr != null) log.Err($"{at}: {perr}"); else log.Ok++; }
                    else log.Err($"{at}: 그런 필드가 없어요");
                    continue;
                }
                if (v is JsonObject o)
                {
                    if (o.ContainsKey("pptr")) { log.Err($"{at}: 다른 에셋을 가리키는 칸은 못 바꿔요"); continue; }
                    var cur = get();
                    if (cur == null) { log.Err($"{at}: 비어 있는 칸이라 안쪽을 못 바꿔요"); continue; }
                    Set(cur, o, at, log);
                    if (type.IsValueType) set(cur); // 구조체는 복사본을 고쳤으니 다시 넣는다
                }
                else if (v is JsonArray arr)
                {
                    var list = get()?.TryCast<Il2CppSystem.Collections.IList>();
                    if (list == null) { log.Err($"{at}: 배열이 아니에요"); continue; }
                    var et = type.IsArray ? type.GetElementType() : type.IsGenericType ? type.GetGenericArguments()[0] : null;
                    int n = Math.Min(arr.Count, list.Cast<Il2CppSystem.Collections.ICollection>().Count);
                    if (arr.Count != n) log.Err($"{at}: 배열 길이는 못 바꿔요 (앞 {n}칸만)");
                    for (int i = 0; i < n; i++)
                    {
                        var e = arr[i];
                        if (e == null) continue;
                        if (e is JsonObject eo)
                        {
                            if (eo.ContainsKey("pptr")) continue;
                            var cur = list[i];
                            if (cur == null) continue;
                            Set(cur, eo, $"{at}[{i}]", log);
                            if (et != null && et.IsValueType) list[i] = cur;
                        }
                        else if (et != null) { list[i] = Convert(e, et); log.Ok++; }
                    }
                }
                else { set(Convert(v, type)); log.Ok++; }
            }
            catch (Exception e) { log.Err($"{at}: {e.GetType().Name} {e.Message}"); }
        }
    }

    // 필드, 없으면 속성 (유니티 기본 컴포넌트는 m_Color → color 처럼 속성으로만 열려 있다)
    static bool Member(Il2CppSystem.Object o, string name, out Func<Il2CppSystem.Object> get, out Action<Il2CppSystem.Object> set, out Il2CppSystem.Type type)
    {
        get = null; set = null; type = null;
        for (var t = o.GetIl2CppType(); t != null; t = t.BaseType)
        {
            var f = t.GetField(name, BF.Instance | BF.Public | BF.NonPublic | BF.DeclaredOnly);
            if (f == null) continue;
            get = () => f.GetValue(o);
            set = v => f.SetValue(o, v);
            type = f.FieldType;
            return true;
        }
        return false;
    }

    static Il2CppSystem.Object Convert(JsonNode v, Il2CppSystem.Type t)
    {
        var s = v is JsonValue jv && jv.TryGetValue<string>(out var str) ? str : v.ToJsonString();
        if (t.FullName == "System.String") return (Il2CppSystem.String)s;
        if (t.FullName == "System.Boolean") s = s is "1" ? "True" : s is "0" ? "False" : s;
        if (t.IsEnum)
            return long.TryParse(s, out var num)
                ? Il2CppSystem.Enum.ToObject(t, num)
                : Il2CppSystem.Enum.Parse(t, s, true);
        var inv = Il2CppSystem.Globalization.CultureInfo.InvariantCulture.Cast<Il2CppSystem.IFormatProvider>();
        return Il2CppSystem.Convert.ChangeType((Il2CppSystem.String)s, t, inv);
    }
}
