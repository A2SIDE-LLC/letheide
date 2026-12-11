import { T } from "./i18n";
import { useEffect, useMemo, useState } from "react";
import {
  planUnit,
  suggestNewId,
  unitToIdentity,
  type UnitPlan,
} from "./importer";
import type { Lookup } from "./lethe";
import { api } from "./api";
import { Modal, useToast } from "./ui";

// 적 · 보스 · 어시스트를 수감자 인격 하나에 덮어씌운다: 외형(모션 · 효과음) · 스킬 · 패시브 · 능력치
type Slot = "" | "1" | "2" | "3" | "d";
const SLOT_NUMBER: Record<string, number> = { "1": 3, "2": 2, "3": 1 };

export function UnitToIdentity({
  lookup,
  mod,
  kind,
  id,
  onClose,
  onDone,
}: {
  lookup: Lookup;
  mod: string;
  kind: string;
  id: string;
  onClose: () => void;
  onDone: (paths: string[], main?: string) => void;
}) {
  const [plan, setPlan] = useState<UnitPlan | null>(null);
  const [err, setErr] = useState("");
  const [target, setTarget] = useState("");
  const [tq, setTq] = useState("");
  const [asNew, setAsNew] = useState(true);
  const [newId, setNewId] = useState("");
  const [appearance, setAppearance] = useState(true);
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const [passives, setPassives] = useState<Set<string> | null>(null);
  const [stats, setStats] = useState(true);
  const [ownCopy, setOwnCopy] = useState(true);
  const [restSkills, setRestSkills] = useState(true);
  const [keywords, setKeywords] = useState(true);
  const [withLocale, setWithLocale] = useState(true);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    planUnit(lookup, kind, id).then(
      (p) => {
        setPlan(p);
        // 처음엔 공격 스킬 앞의 셋을 스킬 1 · 2 · 3 에, 첫 방어 스킬을 수비에
        const s: Record<string, Slot> = {};
        let n = 0;
        let def = false;
        for (const k of p.skills) {
          if (k.type && k.type !== "ATTACK") {
            if (!def) s[k.id] = "d";
            def = true;
          } else if (n < 3) s[k.id] = String(++n) as Slot;
        }
        setSlots(s);
        setPassives(new Set(p.passives.map((x) => x.id)));
      },
      (e) => setErr((e as Error).message),
    );
  }, [lookup, kind, id]);

  // 빈 칸이면 인격 전체를 수감자 · 번호 순으로
  const picks = useMemo(
    () =>
      tq.trim()
        ? lookup.search(tq, "personality", 40)
        : lookup
            .search("", "personality", 400)
            .sort((a, b) => a.entry.id.localeCompare(b.entry.id)),
    [lookup, tq],
  );
  const pickTarget = (pid: string) => {
    setTarget(pid);
    setTq("");
    setNewId(suggestNewId(lookup, pid));
    // 6자리 이벤트 인격은 앞자리가 수감자가 아니라 원본의 characterId 로 다시 추천
    const e = lookup.get("personality", pid);
    if (!/^1\d{4}$/.test(pid) && e?.file)
      api
        .vanilla(e.file, e.pos ?? 0)
        .then((raw) => {
          const c = Number((raw as { characterId?: unknown } | null)?.characterId);
          if (c) setNewId(suggestNewId(lookup, pid, c));
        })
        .catch(() => {});
  };
  const tEntry = target ? lookup.get("personality", target) : undefined;

  const chosen =
    plan?.skills.filter((k) => ["1", "2", "3"].includes(slots[k.id] ?? "")) ??
    [];
  const defense = plan?.skills.filter((k) => slots[k.id] === "d") ?? [];
  const idErr =
    !asNew || !target
      ? ""
      : !/^1\d{4}$/.test(newId)
        ? T("1YYZZ 다섯 자리여야 해요 (YY = 수감자 번호)")
        : lookup.get("personality", newId)
          ? T("{0} 는 원작에 이미 있는 ID 예요", newId)
          : "";
  const ready = !!plan && !!target && !idErr && chosen.length > 0;

  const go = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await unitToIdentity(lookup, mod, plan, {
        target,
        newId: asNew ? newId : null,
        appearance,
        slots: chosen
          .sort((a, b) => Number(slots[a.id]) - Number(slots[b.id]))
          .map((k) => ({ id: k.id, number: SLOT_NUMBER[slots[k.id]] })),
        defense: defense.length ? defense.map((k) => k.id) : null,
        passives: passives ? [...passives] : null,
        stats,
        ownCopy,
        restSkills,
        keywords,
        withLocale,
        lang: "KR",
      });
      toast(
        T(
          "{0} → 인격 {1} 완료 — 파일 {2}개",
          plan.name || plan.id,
          asNew ? newId : target,
          r.written.length,
        ),
        "ok",
      );
      onDone(
        r.written.map((w) => w.path),
        r.mainPath,
      );
      onClose();
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(false);
    }
  };

  const raw = plan?.raw as Record<string, any> | undefined;
  const statLine = raw
    ? T(
        "체력 {0} · 속도 {1}~{2}",
        raw.hp?.defaultStat ?? "?",
        raw.minSpeedList?.[0] ?? "?",
        raw.maxSpeedList?.[0] ?? "?",
      )
    : "";
  const slotsN = Number(raw?.maxActionSlotNum ?? 1);

  return (
    <Modal
      title={T("인격에 덮어씌우기")}
      onClose={onClose}
      footer={
        <>
          <span className="dim">
            {!target
              ? T("덮어씌울 인격을 고르세요")
              : !chosen.length
                ? T("스킬을 하나 이상 고르세요")
                : ""}
          </span>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            {T("취소")}
          </button>
          <button
            className="btn primary"
            disabled={!ready || busy}
            onClick={go}
          >
            {T("덮어씌우기")}
          </button>
        </>
      }
    >
      <div className="iclone">
        <div className="iclone-head">
          <span className="mono amber">{id}</span> <b>{plan?.name}</b>{" "}
          <span className="dim mono">{plan?.appearance}</span>
        </div>
        {err && <div className="note err">{err}</div>}
        {!plan && !err && (
          <div className="dim">{T("딸린 항목을 찾는 중…")}</div>
        )}

        <div className="iclone-group">
          <div className="u-label">{T("덮어씌울 인격")}</div>
          {tEntry ? (
            <div className="row-form">
              <span className="mono amber">{target}</span>
              <b>{tEntry.name}</b>
              <span className="grow" />
              <button className="btn small" onClick={() => setTarget("")}>
                {T("바꾸기")}
              </button>
            </div>
          ) : (
            <div className="u-pick">
              <input
                className="field"
                autoFocus
                placeholder={T("인격 이름이나 ID (예: 검계 살수 이상, 10103)")}
                value={tq}
                onChange={(e) => setTq(e.target.value)}
                onKeyDown={(e) =>
                  e.key === "Enter" && picks[0] && pickTarget(picks[0].entry.id)
                }
              />
              <div className="u-list">
                {!picks.length && <div className="dim">{T("없음")}</div>}
                {picks.map((r) => (
                  <button
                    key={r.entry.id}
                    onClick={() => pickTarget(r.entry.id)}
                  >
                    <span className="mono">{r.entry.id}</span> {r.entry.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {target && (
          <>
            <div className="iclone-mode">
              <button
                className={asNew ? "on" : ""}
                onClick={() => setAsNew(true)}
              >
                <b>{T("새 인격으로")}</b>
                <span>
                  {T(
                    "원래 인격은 그대로 두고, 같은 수감자의 새 인격으로 만든다.",
                  )}
                </span>
              </button>
              <button
                className={!asNew ? "on" : ""}
                onClick={() => setAsNew(false)}
              >
                <b>{T("원작 덮어쓰기")}</b>
                <span>{T("고른 인격 자체가 바뀐다.")}</span>
              </button>
            </div>
            {asNew && (
              <div className="row-form">
                <span className="dim">{T("새 인격 ID")}</span>
                <input
                  className="field mono"
                  style={{ width: 110 }}
                  value={newId}
                  onChange={(e) => setNewId(e.target.value.trim())}
                />
                {idErr ? (
                  <span className="note err">{idErr}</span>
                ) : (
                  <span className="dim">
                    {T("같은 수감자에서 비어 있는 번호")}
                  </span>
                )}
              </div>
            )}
          </>
        )}

        {plan && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={appearance}
                onChange={(e) => setAppearance(e.target.checked)}
              />{" "}
              {T("외형 · 모션 · 효과음")}{" "}
              <span className="dim mono">{plan.appearance}</span>
            </label>
            {!appearance && (
              <div className="note err">
                {T(
                  "외형을 안 바꾸면 이 스킬들의 모션이 원래 인격에 없어 멈추거나 기본 동작으로 나올 수 있어요.",
                )}
              </div>
            )}

            <div className="iclone-group">
              <div className="u-label">{T("스킬 배치")}</div>
              <div className="note">
                {T("덱은 원작처럼 스킬 1·2·3(3·2·1장) + 수비. 덱 밖 스킬은 패시브·스킬의 Modular 스크립트로 꺼내 써요 — changeskill(<스킬ID>) 이번 스킬을 바꾸기, skillsend(Self, Target, <스킬ID>) 추가 공격, skillslotreplace 슬롯 바꾸기.")}
              </div>
              <div className="iclone-items u-skills">
                {plan.skills.map((k) => (
                  <div key={k.id}>
                    <select
                      className="field"
                      value={slots[k.id] ?? ""}
                      onChange={(e) =>
                        setSlots({ ...slots, [k.id]: e.target.value as Slot })
                      }
                    >
                      <option value="">{restSkills ? T("덱 밖 (가져오기만)") : T("안 씀")}</option>
                      <option value="1">{T("스킬 1")}</option>
                      <option value="2">{T("스킬 2")}</option>
                      <option value="3">{T("스킬 3")}</option>
                      <option value="d">{T("수비")}</option>
                    </select>
                    <span className="mono">{k.id}</span>
                    <span className="nm">{k.name}</span>
                    <span className="dim mono">
                      {k.motion} · {k.type} · {k.attr} ·{" "}
                      {T("코인 {0}", k.coins)}
                    </span>
                  </div>
                ))}
              </div>
              {!defense.length && (
                <div className="dim">
                  {T("수비 스킬을 안 고르면 원래 인격의 수비를 그대로 씁니다.")}
                </div>
              )}
            </div>

            {plan.passives.length > 0 && passives && (
              <div className="iclone-group">
                <div className="u-label">{T("전투 패시브")}</div>
                <div className="iclone-items">
                  {plan.passives.map((p) => (
                    <label key={p.id} className="check">
                      <input
                        type="checkbox"
                        checked={passives.has(p.id)}
                        onChange={() => {
                          const s = new Set(passives);
                          if (s.has(p.id)) s.delete(p.id);
                          else s.add(p.id);
                          setPassives(s);
                        }}
                      />{" "}
                      <span className="mono">{p.id}</span>{" "}
                      <span className="nm">{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <label className="check">
              <input
                type="checkbox"
                checked={stats}
                onChange={(e) => setStats(e.target.checked)}
              />{" "}
              {T("원본 능력치 그대로 — 체력 · 속도 · 내성 · 흐트러짐 · 패닉 종류")}{" "}
              <span className="dim">{statLine}</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={ownCopy}
                onChange={(e) => setOwnCopy(e.target.checked)}
              />{" "}
              {T(
                "스킬 · 패시브를 이 인격 전용 번호로 복사 (수치를 고쳐 쓰려면 · ID 로 도는 원작 패시브는 그대로 둠)",
              )}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={keywords}
                onChange={(e) => setKeywords(e.target.checked)}
              />{" "}
              {T("원본 키워드도 (크기·연출·스크립트가 보는 표식)")}{" "}
              <span className="mono faint">{((raw?.unitKeywordList as string[] | undefined) ?? []).join(" ")}</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={restSkills}
                onChange={(e) => setRestSkills(e.target.checked)}
              />{" "}
              {T(
                "슬롯에 안 넣은 스킬 {0}개도 가져오기 (number 0 — 덱엔 안 들어가고 바꿔 쓰기·수정용)",
                (plan?.skills.length ?? 0) - chosen.length - defense.length,
              )}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={withLocale}
                onChange={(e) => setWithLocale(e.target.checked)}
              />{" "}
              {T("텍스트(KR)도 — 이름 · 설명 · 스킬 문구")}
            </label>
            {(slotsN > 1 || kind === "abnormality") && (
              <div className="note">
                {slotsN > 1 &&
                  T(
                    "원본은 한 턴에 {0}번 행동하지만 인격은 1번입니다. 보스 행동 패턴(AI)도 넘어오지 않아요.",
                    slotsN,
                  )}{" "}
                {kind === "abnormality" &&
                  T(
                    "부위가 여러 개인 환상체는 외형이 깨질 수 있어요. 게임에서 꼭 확인하세요.",
                  )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
