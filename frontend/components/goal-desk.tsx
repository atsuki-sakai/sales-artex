"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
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
      <Input id={"visit-" + key} name={key} autoComplete="off" value={visit[key]} maxLength={max} disabled={disabled}
        onChange={e => onChange({ ...visit, [key]: e.target.value })}/>
    </div>)}</div>
  </details>;
}

export function GoalSteps({plan, progress, sessionOpen, busy, disabled, generate}: {
  plan: GoalPlan; progress: GoalProgress | null; sessionOpen: boolean; busy: boolean; disabled: boolean; generate: () => void
}) {
  const currentStep = plan.steps.find(step => step.id === progress?.stepId);
  const nextAction = progress ? progress.next : plan.steps[0]?.next;

  return <section className="goal-steps" aria-labelledby="goal-plan-title">
    <div className="section-head">
      <h3 id="goal-plan-title">商談ステップ</h3>
      <span className="goal-source hint">{plan.source === "luna" ? "Lunaの計画" : "端末の計画"}</span>
    </div>
    <ol className="goal-timeline" role="list">
      {plan.steps.map((step, index) => {
        const current = step.id === currentStep?.id;
        return <li key={step.id} aria-current={current ? "step" : undefined}>
          <details>
            <summary className="goal-step-summary">
              <span className="step-number" aria-hidden="true">{index + 1}</span>
              <span className="step-title">{step.title}</span>
              {current && <span className="step-current" aria-hidden="true">現在</span>}
            </summary>
            <dl className="observations goal-step-detail">
              <div><dt>完了の目安</dt><dd>{step.criterion}</dd></div>
              <div><dt>次に確認すること</dt><dd>{step.next}</dd></div>
            </dl>
          </details>
        </li>;
      })}
    </ol>
    {progress ? (
      <dl className="observations goal-progress" aria-live="polite">
        <div><dt>現在のステップ</dt><dd>{currentStep?.title ?? "進行を確認中"}</dd></div>
        {nextAction && <div className="goal-next"><dt>次に確認すること</dt><dd>{nextAction}</dd></div>}
        {progress.evidence && <div><dt>判断の根拠になった発言</dt><dd>{progress.evidence}</dd></div>}
        {progress.analysis && <div><dt>進行の判定</dt><dd>{progress.analysis}</dd></div>}
        {plan.kind === "visit" && <div><dt>予約状況</dt><dd id="booking-status">{progress.bookingStatus || "未確定"}</dd></div>}
      </dl>
    ) : nextAction && (
      <dl className="observations goal-next">
        <div><dt>最初にすること</dt><dd>{nextAction}</dd></div>
      </dl>
    )}
    {!sessionOpen && <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={generate}>
      {busy ? "計画を準備中…" : "Lunaで計画を作成"}
    </Button>}
  </section>;
}

type Booking = VisitSlot & {slotId:string; name:string; address:string};
type Ledger = {slots: VisitSlot[]; bookings: Booking[]};
export function useVisitLedger(active: boolean) {
  const [data, setData] = useState<Ledger>({ slots: [], bookings: [] });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const version = useRef(0);
  const refresh = useCallback(async (signal?:AbortSignal) => {
    const current = ++version.current;
    setLoading(true);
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
    } finally {
      if (version.current === current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => { version.current++; window.removeEventListener("focus", onFocus); };
  }, [active, refresh]);
  return { data, error, loaded, loading, refresh };
}

export function VisitLedgerPage() {
  const ledger = useVisitLedger(true);
  const [date, setDate] = useState("");
  const [staff, setStaff] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function addSlot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const start = new Date(date + ":00+09:00");
    const startInput = form.elements.namedItem("start");
    const staffInput = form.elements.namedItem("staff");
    if (startInput instanceof HTMLInputElement && !(start.getTime() > Date.now())) {
      startInput.setCustomValidity("現在より後の日時を日本時間で入力してください。");
    }
    if (staffInput instanceof HTMLInputElement && !staff.trim()) {
      staffInput.setCustomValidity("訪問担当者を入力してください。");
    }
    if (!form.reportValidity()) return;

    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/visits/slots", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({start: start.toISOString(), staff: staff.trim()}) });
      if (!res.ok) throw new Error((await res.text()).trim() || "空き枠を登録できませんでした。");
      setMessage({ text: "空き枠を登録しました。" });
      setDate("");
      await ledger.refresh();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "空き枠を登録できませんでした。", error: true });
    } finally { setSaving(false); }
  }

  return <section className="visit-ledger" aria-labelledby="ledger-heading">
    <div className="section-head">
      <div>
        <h1 id="ledger-heading">訪問予約台帳</h1>
        <p className="hint">本番の空き枠と確定した訪問をこの端末に保存します。</p>
      </div>
      <Button type="button" variant="outline" size="sm" disabled={ledger.loading} onClick={() => void ledger.refresh()}>
        {ledger.loading ? "台帳を読み込み中…" : "台帳を更新"}
      </Button>
    </div>
    {ledger.error && <p role="alert" className="error-note">{ledger.error}「台帳を更新」で再試行できます。</p>}
    <div className="ledger-columns" aria-busy={ledger.loading}>
      <section aria-labelledby="slots-heading">
        <h2 id="slots-heading">空き枠</h2>
        {ledger.data.slots.length > 0 && <ul className="ledger-list" role="list">
          {ledger.data.slots.map(slot => <li key={slot.id}>
            <time className="ledger-time" dateTime={slot.start}>{dateLabel.format(new Date(slot.start))}</time>
            <span className="ledger-staff">{slot.staff}</span>
          </li>)}
        </ul>}
        {ledger.loaded && ledger.data.slots.length === 0 && <p className="hint ledger-empty">登録済みの空き枠はありません。</p>}
        <form className="slot-form" autoComplete="off" onSubmit={addSlot}>
          <div className="slot-form-field">
            <Label htmlFor="slot-start">訪問日時（日本時間）</Label>
            <Input id="slot-start" name="start" type="datetime-local" required disabled={saving}
              value={date} onChange={event => {
                event.currentTarget.setCustomValidity("");
                setDate(event.currentTarget.value);
              }}/>
          </div>
          <div className="slot-form-field">
            <Label htmlFor="slot-staff">訪問担当者</Label>
            <Input id="slot-staff" name="staff" required maxLength={80} disabled={saving}
              value={staff} onChange={event => {
                event.currentTarget.setCustomValidity("");
                setStaff(event.currentTarget.value);
              }}/>
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={saving}>
            {saving ? "空き枠を登録中…" : "空き枠を登録"}
          </Button>
        </form>
        <div role="status">{message && !message.error && <p className="hint">{message.text}</p>}</div>
        {message?.error && <p role="alert" className="error-note">{message.text}</p>}
      </section>
      <section aria-labelledby="bookings-heading">
        <h2 id="bookings-heading">確定した訪問</h2>
        {ledger.data.bookings.length > 0 && <ul className="ledger-list" role="list">
          {ledger.data.bookings.map(booking => <li key={booking.id}>
            <time className="ledger-time" dateTime={booking.start}>{dateLabel.format(new Date(booking.start))}</time>
            <span className="ledger-staff">{booking.staff}</span>
            <p className="ledger-address">{booking.name} 様　{booking.address}</p>
          </li>)}
        </ul>}
        {ledger.loaded && ledger.data.bookings.length === 0 && <p className="hint ledger-empty">確定した訪問はありません。</p>}
      </section>
    </div>
  </section>;
}
