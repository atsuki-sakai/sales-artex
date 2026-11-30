"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import type { GoalPlan, GoalProgress, Visit, VisitSlot } from "@/lib/use-desk";

export const exampleProduct = "架空の高級浄水器「澄音」。商品名・社名に含まれる「澄音」の読みは「すみね」。本体価格は税込198,000円、標準設置費は税込11,000円、交換フィルターは税込13,200円。交換目安は12か月。設置可否は現地で確認します。";
export const exampleVisit: Visit = {
  company: "澄音ウォーター（架空）", agent: "AI営業担当", area: "東京都世田谷区",
  purpose: "家庭用浄水器の販売・商品説明", duration: "30分", fee: "無料"
};
const fields: [keyof Visit, string, number][] = [
  ["company", "販売事業者名", 160], ["agent", "案内担当の名称", 120], ["area", "訪問可能エリア", 320],
  ["purpose", "訪問の目的", 320], ["duration", "所要時間", 80], ["fee", "訪問費", 160]
];

const dateLabel = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "short", day: "numeric",
  weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
export function makePracticeSlots(): VisitSlot[] {
  const tokyoToday = new Date(Date.now() + 9 * 3600_000);
  const saturday = (6 - tokyoToday.getUTCDay() + 7) % 7 || 7;
  const first = Date.UTC(tokyoToday.getUTCFullYear(), tokyoToday.getUTCMonth(), tokyoToday.getUTCDate() + saturday, 1);
  return [first, first + 4 * 3600_000].map((start, i) => ({
    id: "practice-" + (i + 1), start: new Date(start).toISOString(), staff: "練習担当"
  }));
}

export function VisitConditions({ visit, onChange, disabled }: {
  visit: Visit; onChange: (v: Visit) => void; disabled: boolean
}) {
  return <details className="desk-details">
    <summary>事業者と訪問条件</summary>
    <div className="visit-fields">{fields.map(([key, label, max]) => <div key={key}>
      <Label htmlFor={"visit-" + key}>{label}</Label>
      <Input id={"visit-" + key} value={visit[key]} maxLength={max} disabled={disabled}
        onChange={e => onChange({ ...visit, [key]: e.target.value })}/>
    </div>)}</div>
  </details>;
}

export function GoalSteps({plan, progress, sessionOpen, busy, disabled, generate}: {
  plan: GoalPlan; progress: GoalProgress | null; sessionOpen: boolean; busy: boolean; disabled: boolean; generate: () => void
}) {
  return <section className="goal-steps" aria-labelledby="goal-plan-title">
    <div className="section-head">
      <h3 id="goal-plan-title">商談のステップ</h3>
      <span className="hint">{plan.source === "luna" ? "Lunaの計画" : "端末の計画"}</span>
    </div>
    <ol>{plan.steps.map(step => <li key={step.id} aria-current={progress?.stepId === step.id ? "step" : undefined}>
      <details>
        <summary>{step.title}</summary>
        <dl className="observations"><div><dt>完了の目安</dt><dd>{step.criterion}</dd></div>
          <div><dt>次に確認すること</dt><dd>{step.next}</dd></div></dl>
      </details>
    </li>)}</ol>
    {!sessionOpen && <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={generate}>
      {busy ? "計画を準備中…" : "Lunaで計画を作成"}
    </Button>}
    {progress && <dl className="observations goal-progress" aria-live="polite">
      <div><dt>現在のステップ</dt><dd>{plan.steps.find(s => s.id === progress.stepId)?.title ?? "進行を確認中"}</dd></div>
      {progress.evidence && <div><dt>判断の根拠になった発言</dt><dd>{progress.evidence}</dd></div>}
      {progress.next && <div><dt>次に確認すること</dt><dd>{progress.next}</dd></div>}
      {progress.analysis && <div><dt>進行の判定</dt><dd>{progress.analysis}</dd></div>}
      {plan.kind === "visit" && <div><dt>予約状況</dt><dd id="booking-status">{progress.bookingStatus || "未確定"}</dd></div>}
    </dl>}
  </section>;
}

type Booking = VisitSlot & {slotId:string; name:string; address:string};
type Ledger = {slots: VisitSlot[]; bookings: Booking[]};
export function useVisitLedger(active: boolean, bookingStatus?: string) {
  const [data, setData] = useState<Ledger>({ slots: [], bookings: [] });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const version = useRef(0);
  const refresh = useCallback(async (signal?:AbortSignal) => {
    const current = ++version.current;
    try {
      const res = await fetch("/api/visits", { cache: "no-store", signal });
      if (!res.ok) throw new Error("訪問予約台帳を読み込めませんでした。");
      const next: Ledger = await res.json();
      if (!Array.isArray(next.slots) || !Array.isArray(next.bookings)) throw new Error("台帳の応答を読み取れませんでした。");
      if (version.current === current) {
        setData(next);
        setError("");
        setLoaded(true);
      }
      return next;
    } catch (err) {
      if (version.current === current) {
        setError(err instanceof Error ? err.message : "訪問予約台帳を読み込めませんでした。");
        setLoaded(false);
      }
      return null;
    }
  }, []);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => { version.current++; window.removeEventListener("focus", onFocus); };
  }, [active, refresh, bookingStatus === "予約確定"]);
  return { data, error, loaded, refresh };
}

export function VisitLedger({ledger, disabled}: { ledger: ReturnType<typeof useVisitLedger>; disabled: boolean }) {
  const [date, setDate] = useState("");
  const [staff, setStaff] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  async function addSlot(e: React.FormEvent) {
    e.preventDefault();
    const start = new Date(date + ":00+09:00");
    if (!(start.getTime() > Date.now()) || !staff.trim()) {
      setResult("将来の訪問日時と担当者を入力してください。");
      return;
    }
    setSaving(true);
    setResult("");
    try {
      const res = await fetch("/api/visits/slots", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({start: start.toISOString(), staff: staff.trim()}) });
      if (!res.ok) throw new Error((await res.text()).trim() || "空き枠を登録できませんでした。");
      setResult("空き枠を登録しました。");
      setDate("");
      await ledger.refresh();
    } catch (err) {
      setResult(err instanceof Error ? err.message : "空き枠を登録できませんでした。");
    } finally { setSaving(false); }
  }
  return <section className="visit-ledger" aria-labelledby="ledger-heading">
    <div className="section-head"><h2 id="ledger-heading">訪問予約台帳</h2>
      <Button type="button" variant="ghost" size="sm" onClick={() => void ledger.refresh()}>台帳を更新</Button></div>
    <p className="hint">本番の訪問枠と予約をこの端末に保存します。日時は日本時間です。</p>
    {ledger.error && <p role="alert" className="error-note">{ledger.error}</p>}
    <div className="ledger-columns">
      <section><h3>空き枠</h3>
        {ledger.data.slots.length ? <ul>{ledger.data.slots.map(slot => <li key={slot.id}>
          <time dateTime={slot.start}>{dateLabel.format(new Date(slot.start))}</time>　{slot.staff}
        </li>)}</ul> : <p className="hint">{ledger.loaded ? "登録済みの空き枠はありません。" : "台帳の読み込み待ち"}</p>}
        <form className="slot-form" onSubmit={addSlot}>
          <div><Label htmlFor="slot-start">訪問日時（日本時間）</Label><Input id="slot-start" type="datetime-local" required disabled={disabled || saving}
            value={date} onChange={e => setDate(e.target.value)}/></div>
          <div><Label htmlFor="slot-staff">訪問担当者</Label><Input id="slot-staff" required maxLength={80} disabled={disabled || saving}
            value={staff} onChange={e => setStaff(e.target.value)}/></div>
          <Button type="submit" size="sm" variant="outline" disabled={disabled || saving || !date || !staff.trim()}>空き枠を登録</Button>
        </form>
        {result && <p role="status" className="hint">{result}</p>}
      </section>
      <section><h3>確定した訪問</h3>
        {ledger.data.bookings.length ? <ul>{ledger.data.bookings.map(b => <li key={b.id}>
          <time dateTime={b.start}>{dateLabel.format(new Date(b.start))}</time>　{b.staff}<br/>{b.name} 様　{b.address}
        </li>)}</ul> : <p className="hint">{ledger.loaded ? "確定した訪問はありません。" : "台帳の読み込み待ち"}</p>}
      </section>
    </div>
  </section>;
}
