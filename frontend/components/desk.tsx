"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDesk, type GoalPlan, type Workflow } from "@/lib/use-desk";
import { availableGoalSlots, isVisitGoal, localGoalPlan } from "@/lib/goal-flow.mjs";
import { exampleProduct, exampleVisit, GoalSteps, makePracticeSlots, useVisitLedger, VisitConditions } from "./goal-desk";
import { MicrophoneSetup } from "./microphone-setup";
import { WaveMark, WorkspaceHeader } from "./workspace-header";

type Rows = [string, string][];

const waveform = [6, 13, 9, 22, 38, 19, 56, 87, 49, 74, 108, 61, 32, 69, 120, 90, 54, 78, 44, 63, 30, 46, 23, 34, 15, 20, 9, 5];

function Observations({ id, rows, empty }: { id: string; rows: Rows; empty: string }) {
  return rows.length ? (
    <dl id={id} className="observations">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  ) : <p id={id} className="hint">{empty}</p>;
}

export function Desk() {
  const desk = useDesk();
  const [product, setProduct] = useState(exampleProduct);
  const [goal, setGoal] = useState("高級浄水器の商品説明のため、ご自宅への訪問アポイントを1件確定する。");
  const [target, setTarget] = useState("");
  const [visit, setVisit] = useState(exampleVisit);
  const [realVisits, setRealVisits] = useState(false);
  const [intent, setIntent] = useState<{goal:string; kind:string} | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planResult, setPlanResult] = useState<{key:string; plan?:GoalPlan; message:string} | null>(null);
  const [activePlan, setActivePlan] = useState<{key:string; plan:GoalPlan} | null>(null);
  const [startMessage, setStartMessage] = useState("");
  const pending = useRef<{key:string; controller:AbortController; result:Promise<GoalPlan | null>} | null>(null);
  useEffect(() => () => { pending.current?.controller.abort(); pending.current = null; }, []);
  const [proactive, setProactive] = useState(true);
  const [micDevice, setMicDevice] = useState("");
  const micCheck = useRef<AbortController | null>(null);
  const [sample, setSample] = useState("");
  const [demoLog, setDemoLog] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const sampleRef = useRef<HTMLInputElement>(null);
  const apiHelpRef = useRef<HTMLDetailsElement>(null);
  const stopRequested = useRef(false);
  const followLog = useRef(true);
  const sessionOpen = desk.mode !== "idle" || desk.closing;
  const locked = sessionOpen;
  const predictedKind = intent?.goal === goal.trim() ? intent.kind : "";
  const visitGoal = sessionOpen && activePlan ? activePlan.plan.kind === "visit"
    : predictedKind ? predictedKind === "visit" : isVisitGoal(goal);
  const brief = useMemo(() => ({
    product:product.trim(), goal:goal.trim(), target:target.trim(), visit:visitGoal ? visit : null
  }), [product, goal, target, visitGoal, visit]);
  const briefKey = JSON.stringify([brief.product, brief.goal, brief.target, visit]);
  useEffect(() => {
    if (pending.current && pending.current.key !== briefKey) {
      pending.current.controller.abort();
      pending.current = null;
      setPlanning(false);
    }
  }, [briefKey]);
  const localPlan: GoalPlan = useMemo(() => localGoalPlan(brief, predictedKind), [brief, predictedKind]);
  const savedPlan = planResult?.key === briefKey ? planResult : null;
  const showingSession = activePlan?.key === briefKey && !!desk.goalProgress;
  const plan = showingSession && activePlan ? activePlan.plan : savedPlan?.plan ?? localPlan;
  const progress = showingSession ? desk.goalProgress : null;
  const ledger = useVisitLedger(visitGoal && realVisits);
  const missingVisit = visitGoal && Object.values(visit).some(value => !value.trim());
  const canStart = !locked && !!brief.product && !!brief.goal && !missingVisit;
  const startHint = startMessage
    || (!brief.product || !brief.goal ? "商材と今回の目的を入力すると開始できます。" : "")
    || (missingVisit ? "「事業者と訪問条件」の必須項目を入力してください。" : "")
    || (desk.readyToCall
      ? "音声商談ではマイク音声をOpenAIに送信します。相手の同意を得て開始してください。"
      : "テキスト練習にマイクやAPIキーは不要です。");

  function generatePlan(): Promise<GoalPlan | null> {
    if (pending.current?.key === briefKey) return pending.current.result;
    pending.current?.controller.abort();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    setPlanning(true);
    const result = (async () => {
      try {
        const res = await fetch("/api/goal/plan", {method:"POST", signal:controller.signal,
          headers:{"Content-Type":"application/json"}, body:JSON.stringify(brief)});
        if (!res.ok) throw new Error((await res.text()).trim() || "Lunaの計画を取得できませんでした。");
        const plan: GoalPlan = await res.json();
        if (pending.current?.controller !== controller) return null;
        if (!plan.steps?.length || !["visit","general"].includes(plan.kind)) throw new Error("計画を読み取れませんでした。");
        setIntent({goal:brief.goal, kind:plan.kind});
        setPlanResult({key:briefKey, plan, message:""});
        return plan;
      } catch (err) {
        if (pending.current?.controller !== controller) return null;
        const cause = controller.signal.aborted ? "計画の取得がタイムアウトしました。"
          : err instanceof Error ? err.message : "Lunaに接続できませんでした。";
        setPlanResult({key:briefKey, message:cause + " 端末の計画で続けられます。"});
        return null;
      } finally {
        clearTimeout(timer);
        if (pending.current?.controller === controller) {
          pending.current = null;
          setPlanning(false);
        }
      }
    })();
    pending.current = {key:briefKey, controller, result};
    return result;
  }

  function startLive() {
    if (!canStart) return;
    const prepared = savedPlan?.plan ?? localPlan;
    const conditions = prepared.kind === "visit" ? visit : null;
    const useRealSlots = !!conditions && realVisits;
    const slots = useRealSlots
      ? availableGoalSlots(ledger.data.slots)
      : conditions ? makePracticeSlots() : [];
    if (useRealSlots && (ledger.loading || !ledger.loaded || !slots.length)) {
      setStartMessage(ledger.loaded && !ledger.loading ? "訪問予約台帳に将来の空き枠を登録してください。"
        : ledger.error || "訪問予約台帳の読み込み中です。空き枠が表示されたら開始してください。");
      if (!ledger.loaded && ledger.error) void ledger.refresh();
      return;
    }
    setStartMessage("");
    micCheck.current?.abort();
    setActivePlan({key:briefKey, plan:prepared});
    setDemoLog(false);
    followLog.current = true;
    const workflow: Workflow = {plan:prepared, visit:conditions, slots, practice:!useRealSlots};
    desk.startLive(brief.product, brief.goal, brief.target, proactive, micDevice, workflow);
    if (!savedPlan?.plan && desk.readyToPlan) {
      void generatePlan().then(generated => {
        if (generated && desk.applyOpeningPlan(workflow, generated)) {
          setActivePlan({key:briefKey, plan:generated});
        }
      });
    }
  }

  function startPractice() {
    if (!canStart) return;
    setStartMessage("");
    setDemoLog(true);
    setSample("");
    setActivePlan({key:briefKey, plan:localPlan});
    followLog.current = true;
    desk.startDemo(brief.product, brief.goal, brief.target, proactive, {
      plan:localPlan, visit:brief.visit, slots:visitGoal ? makePracticeSlots() : [], practice:true
    });
  }

  useEffect(() => {
    const log = logRef.current;
    if (log && followLog.current) log.scrollTop = log.scrollHeight;
  }, [desk.turns]);

  useEffect(() => {
    if (desk.mode === "demo") sampleRef.current?.focus();
    else if (desk.mode === "live" || stopRequested.current) {
      logRef.current?.focus();
      if (desk.mode === "idle") stopRequested.current = false;
    }
  }, [desk.mode]);

  return (
    <>
      <WorkspaceHeader page="desk" session={{
        active: sessionOpen,
        label: desk.closing ? "終了処理中" : desk.mode === "live" ? "音声商談" : desk.mode === "demo" ? "テキスト練習" : "待機中",
      }}/>
      <main id="main-content" tabIndex={-1}>
        <header className="intro">
          <div className="intro-content">
            <h1>商談デスク</h1>
            <p className="intro-description">商材と目的から進め方を組み立て、AIとの会話と商談の進行を確認できます。</p>
            {sessionOpen ? (
              <div className="start-actions">
                <Button asChild size="lg" className="start-primary"><a href="#log-title">会話ログへ</a></Button>
              </div>
            ) : (
              <>
                <div className="start-actions">
                  <Button type="button" id="demo" size="lg" className="start-primary" disabled={!canStart} onClick={startPractice}>テキストで試す</Button>
                  <Button type="button" id="start" size="lg" className="start-secondary" variant="outline" disabled={!canStart || !desk.readyToCall} onClick={startLive}>音声で商談を開始</Button>
                </div>
                <p className="start-hint" role={startMessage ? "alert" : undefined}>
                  {startHint}
                  {!desk.readyToCall && canStart && !startMessage && <> <a href="#audio-setup" onClick={() => {
                    if (apiHelpRef.current) apiHelpRef.current.open = true;
                  }}>音声APIの設定</a></>}
                  {startMessage && visitGoal && realVisits && <> <Link href="/visits/" prefetch={false}>訪問予約台帳を開く</Link></>}
                  {desk.readyToCall && canStart && visitGoal && realVisits && !startMessage && <><br/>音声商談で確定した訪問予約は台帳に保存します。</>}
                </p>
              </>
            )}
          </div>
          <div className="signal-field" aria-hidden="true">
            <span className="signal-axis"/>
            <div className="signal-bars">
              {waveform.map((height, index) => <span key={index} style={{ height: `${height / 1.2}%` }}/>)}
            </div>
          </div>
        </header>
        <div className="desk">
          <section className="settings" aria-labelledby="settings-title">
            <div className="panel-head">
              <h2 id="settings-title" tabIndex={-1}>商談設定</h2>
            </div>
            <div className="setting-fields">
              <div className="field">
                <Label htmlFor="product">商材と案内できる内容</Label>
                <Textarea id="product" name="product" rows={4} maxLength={1600} required value={product} disabled={locked} onChange={e => { setProduct(e.target.value); setStartMessage(""); }}/>
              </div>
              <div className="field">
                <Label htmlFor="goal">今回の目的</Label>
                <Textarea id="goal" name="goal" rows={2} maxLength={240} required value={goal} disabled={locked} onChange={e => { setGoal(e.target.value); setRealVisits(false); setStartMessage(""); }}/>
              </div>
              <div className="field">
                <Label htmlFor="target">商談相手の事前情報 <span className="optional">任意</span></Label>
                <Textarea id="target" name="target" rows={2} maxLength={1200} value={target} disabled={locked} onChange={e => setTarget(e.target.value)} placeholder="業種、役割、確認できた課題など…"/>
              </div>
            </div>
            {visitGoal && <>
              <VisitConditions visit={visit} onChange={value => { setVisit(value); setStartMessage(""); }} disabled={locked}/>
              {missingVisit && <p className="hint validation-note">事業者と訪問条件をすべて入力してください。</p>}
            </>}
            <div className="option-group">
              <Label className="option-label" htmlFor="proactive">
                <input type="checkbox" id="proactive" name="proactive" aria-describedby="proactive-hint" checked={proactive} disabled={locked} onChange={e => setProactive(e.target.checked)}/>
                AIから挨拶を始める
              </Label>
              <p className="hint option-hint" id="proactive-hint">オフにすると相手の声で始まり、音声商談で15秒間発言が途切れると待機します。</p>
            </div>
            {visitGoal && <div className="option-group">
              <Label className="option-label" htmlFor="real-visits">
                <input id="real-visits" name="realVisits" type="checkbox" aria-describedby="visit-mode-hint" checked={realVisits} disabled={locked} onChange={e => {
                  setRealVisits(e.target.checked); setStartMessage("");
                }}/>
                音声商談で本番の訪問予約を受け付ける
              </Label>
              <p className="hint option-hint" id="visit-mode-hint">{realVisits
                ? "事業者名・商品資料・訪問条件を実際の内容に変更し、訪問予約台帳に空き枠を登録してください。"
                : "初期設定では、音声商談も練習用の訪問枠を使います。"}</p>
              {realVisits && !sessionOpen && <p className="hint option-hint"><Link className="workspace-link" href="/visits/" prefetch={false}>訪問予約台帳を開く</Link></p>}
            </div>}
            <details className="desk-details voice-settings" open={desk.mode === "live" || undefined}>
              <summary>マイクと音声設定</summary>
              <div className="detail-content">
                <MicrophoneSetup
                  device={micDevice} select={setMicDevice} busy={locked} checkRef={micCheck}
                  liveInput={desk.micStatus} liveLevel={desk.micLevelDbfs}
                  reconnect={desk.micNeedsReconnect} changeError={desk.micChangeError}
                  switchLive={desk.canChangeMic && !desk.closing ? desk.switchMicrophone : undefined}
                />
                <p className="hint">マイク音声をOpenAIに送信します。開始から15分で終了をリクエストします。</p>
              </div>
            </details>
            <div className="config">
              <p id="config" className="hint" role="status">{desk.configText}</p>
              <details ref={apiHelpRef} className="desk-details">
                <summary id="audio-setup">音声APIの設定方法</summary>
                <div className="detail-content">
                  <p className="hint">プロジェクト直下の <code>.env</code> に <code>OPENAI_API_KEY</code> を設定します。ファイルがなければ <code>.env.example</code> を <code>.env</code> にコピーしてください。</p>
                  <p className="hint">保存後、このページを再読み込みしてください。</p>
                  <p className="hint">Lunaで計画を作る場合は、<code>SALES_EXPERT_MODEL=gpt-6-luna</code> も設定します。</p>
                </div>
              </details>
            </div>
          </section>
          <section className="conversation" aria-labelledby="log-title">
            <div className="panel-head section-head">
              <h2 id="log-title" tabIndex={-1}>会話ログ</h2>
              {demoLog && <span className="log-mode">テキスト練習</span>}
              {desk.mode === "live" && visitGoal && <span className="log-mode">{realVisits ? "本番の訪問予約" : "訪問予約の練習"}</span>}
            </div>
            <div className="conversation-status">
              <div className="status-copy">
                <span id="status" role="status">{desk.status}</span>
                {!demoLog && (sessionOpen || desk.usage !== "0 秒") && <span id="usage" aria-label="通話の利用状況">{desk.usage}</span>}
              </div>
              {sessionOpen && <div className="session-actions">
                {desk.waitingForUser && desk.mode === "live" && !desk.closing && (
                  <Button type="button" id="resume" size="sm" variant="outline" onClick={desk.resumeConversation}>会話を再開</Button>
                )}
                <Button type="button" id="stop" size="sm" variant="outline" disabled={desk.closing} onClick={() => {
                  stopRequested.current = true;
                  desk.stop();
                }}>{desk.mode === "demo" ? "練習を終了" : "商談を終了"}</Button>
              </div>}
            </div>
            <div ref={logRef} id="transcript" role="log" aria-label="会話ログ" tabIndex={0} onScroll={e => {
              const log = e.currentTarget;
              followLog.current = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
            }}>
              {desk.turns.length === 0 && <div className="empty-log">
                <WaveMark/>
                <p>{sessionOpen ? "最初の発言を待っています" : "会話はまだありません"}</p>
                <span>{desk.mode === "demo" ? "下の入力欄から顧客役の発言を送れます。"
                  : desk.mode === "live" ? "接続後、発言がここに表示されます。"
                  : "テキスト練習または音声商談を始めると、ここに発言が表示されます。"}</span>
              </div>}
              {desk.turns.map((turn, i) => (
                <article key={turn.role + "-" + turn.start + "-" + i} className={"turn " + turn.role}>
                  <strong>{turn.role === "user" ? "顧客" : demoLog ? "応答例" : turn.playbackSuppressed ? "AI 営業担当（消音中に受信した字幕）" : "AI 営業担当"}</strong>
                  <p>{turn.text}</p>
                </article>
              ))}
            </div>
            <form id="sampleForm" hidden={desk.mode !== "demo"} onSubmit={e => {
              e.preventDefault();
              const text = sample.trim();
              if (!text) return;
              desk.sendDemo(text);
              setSample("");
            }}>
              <Label htmlFor="sampleText">顧客役の発言</Label>
              <div className="compose">
                <Input ref={sampleRef} id="sampleText" name="message" required maxLength={1600} value={sample} onChange={e => setSample(e.target.value)} placeholder={visitGoal ? "交換フィルターはいくらですか？" : "顧客の発言を入力…"} autoComplete="off"/>
                <Button type="submit" disabled={!sample.trim()}>送信</Button>
              </div>
            </form>
            <div className="playback" hidden={desk.mode !== "live"}>
              <span id="audio-label">AI営業担当の音声</span>
              <audio ref={desk.audioRef} id="audio" controls autoPlay playsInline aria-labelledby="audio-label"/>
            </div>
          </section>
          <section className="insights" aria-labelledby="insights-title">
            <div className="panel-head"><h2 id="insights-title" tabIndex={-1}>商談の進行</h2></div>
            <GoalSteps plan={plan} progress={progress} sessionOpen={sessionOpen} busy={planning} disabled={!canStart || !desk.readyToPlan}
              generate={() => { setActivePlan(null); void generatePlan(); }}/>
            {!sessionOpen && desk.readyToCall && !desk.readyToPlan && <p className="hint plan-hint">Lunaは音声APIの設定から有効にできます。</p>}
            {savedPlan?.message && <p className="hint" role="status">{savedPlan.message}</p>}
            {!progress && sessionOpen && <div className="response-note">
                <h3>端末の応答候補</h3>
                <p id="action">{desk.waitingForUser ? "相手が再び質問するか、会話の再開を希望するまで聞く。" : desk.action || "顧客の発言を待っています。"}</p>
                {desk.delivery && <span id="delivery">{desk.delivery}</span>}
            </div>}
            {desk.advisors.length > 0 && <div className="analysis-block">
              <h3>専門家の見立て</h3>
              <Observations id="advisors" rows={desk.advisors} empty="発言を受け取ると表示します。"/>
            </div>}
            {progress && desk.mode === "live" && desk.delivery && <p id="delivery">{desk.delivery}</p>}
            {desk.expertState && <p id="expert-state" className="hint">{desk.expertState}</p>}
            <details className="desk-details diagnostics">
              <summary>音声の計測結果</summary>
              <div className="detail-content">
                {!demoLog && (desk.mode === "live" || desk.latencyMs !== null) && <div className="analysis-block">
                  <h3>直近の応答待ち時間</h3>
                  <p id="reply-latency">{desk.latencyMs === null ? "計測待ち" : (desk.latencyMs / 1000).toFixed(2) + " 秒"}</p>
                  <p className="hint">顧客が話し終えてから、AIの音声をブラウザで再生できるまでの推定値です。短い音や声が重なった区間は除きます。</p>
                </div>}
                <h3>マイクの観測値</h3>
                {desk.maaiState && <p id="maai-state" className="hint" role="status">{desk.maaiState}</p>}
                <p className="hint">直近5秒の音声</p>
                <Observations id="acoustic" rows={desk.acoustic} empty="音声商談中に計測します。"/>
              </div>
            </details>
          </section>
        </div>
      </main>
    </>
  );
}
