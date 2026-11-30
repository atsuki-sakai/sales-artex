"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDesk, type GoalPlan, type Workflow } from "@/lib/use-desk";
import { availableGoalSlots, isVisitGoal, localGoalPlan } from "@/lib/goal-flow.mjs";
import { exampleProduct, exampleVisit, GoalSteps, makePracticeSlots, useVisitLedger, VisitConditions, VisitLedger } from "./goal-desk";
import { MicrophoneSetup } from "./microphone-setup";

type Rows = [string, string][];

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
  const ledger = useVisitLedger(visitGoal, progress?.bookingStatus);
  const missingVisit = visitGoal && Object.values(visit).some(value => !value.trim());
  const canPlan = !locked && !!brief.product && !!brief.goal;
  const canStart = canPlan && !missingVisit;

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
    if (useRealSlots && (!ledger.loaded || !slots.length)) {
      setStartMessage(ledger.loaded ? "訪問予約台帳に将来の空き枠を登録してください。"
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
    if (!savedPlan?.plan) {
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

  return (
    <>
      <header className="topbar">
        <div className="brand"><span aria-hidden="true" className="wave"><i/><i/><i/><i/><i/></span>Sales Artex</div>
        <div className="session-state">
          <span id="status" role="status">{desk.status}</span>
          <span id="usage" aria-label="通話の利用状況">{desk.usage}</span>
        </div>
      </header>
      <main>
        <header className="intro">
          <h1>商談デスク</h1>
          <p>商材と今回の目的から商談のステップを作ります。初期設定では、架空の高級浄水器の訪問アポイントを練習できます。</p>
        </header>
        <div className="desk">
          <section className="settings" aria-labelledby="settings-title">
            <h2 id="settings-title">商談設定</h2>
            <Label htmlFor="product">商材と案内できる内容</Label>
            <Textarea id="product" rows={4} maxLength={1600} value={product} disabled={locked} onChange={e => setProduct(e.target.value)}/>
            <Label htmlFor="goal">今回の目的</Label>
            <Textarea id="goal" rows={3} maxLength={240} value={goal} disabled={locked} onChange={e => { setGoal(e.target.value); setRealVisits(false); setStartMessage(""); }}/>
            <Label htmlFor="target">商談相手の事前情報（任意）</Label>
            <Textarea id="target" rows={3} maxLength={1200} value={target} disabled={locked} onChange={e => setTarget(e.target.value)} placeholder="業種、役割、確認できた課題、未確認の仮説"/>
            {visitGoal && <>
              <VisitConditions visit={visit} onChange={setVisit} disabled={locked}/>
              <Label className="proactive" htmlFor="real-visits">
                <input id="real-visits" type="checkbox" checked={realVisits} disabled={locked} onChange={e => {
                  setRealVisits(e.target.checked); setStartMessage("");
                }}/>音声商談で本番の訪問予約を受け付ける
              </Label>
              <p className="hint">{realVisits
                ? "音声商談で成立した予約は訪問予約台帳に保存します。事業者名・商品資料・訪問条件を実際の内容に書き換えてください。"
                : "音声も練習用の訪問枠を使います。実際の予約は入りません。"}</p>
              {missingVisit && <p className="hint">開始前に「事業者と訪問条件」を入力してください。</p>}
            </>}
            <Label className="proactive" htmlFor="proactive">
              <input type="checkbox" id="proactive" checked={proactive} disabled={locked} onChange={e => setProactive(e.target.checked)}/>
              AI から挨拶を始める
            </Label>
            <p className="hint">オフにすると相手の声で開始し、15秒の無発話で省費用の待機状態に戻ります。</p>
            <MicrophoneSetup
              device={micDevice} select={setMicDevice} busy={locked} checkRef={micCheck}
              liveInput={desk.micStatus} liveLevel={desk.micLevelDbfs}
              reconnect={desk.micNeedsReconnect} changeError={desk.micChangeError}
              switchLive={desk.canChangeMic && !desk.closing ? desk.switchMicrophone : undefined}
            />
            <div className="controls">
              <Button id="start" size="lg" disabled={!canStart || !desk.readyToCall} onClick={startLive}>音声で商談を開始</Button>
              <Button id="demo" variant="outline" disabled={!canStart} onClick={startPractice}>テキストで試す</Button>
              {desk.waitingForUser && desk.mode === "live" && !desk.closing && (
                <Button id="resume" variant="outline" onClick={desk.resumeConversation}>会話を再開</Button>
              )}
              <Button id="stop" variant="outline" disabled={!sessionOpen || desk.closing} onClick={() => desk.stop()}>終了</Button>
            </div>
            {startMessage && <p className="error-note" role="alert">{startMessage}</p>}
            <p className="hint">音声通話では、相手のマイク音声を OpenAI に送り、AI 営業担当が声で応答します。相手の同意を得て開始してください。開始から15分で終了をリクエストします。</p>
            <p className="hint mt-2">テキスト練習は無料です。端末で応答例を作り、訪問予約は架空の枠で練習します。</p>
            <p className="config hint" id="config" role="status">{desk.configText}</p>
            <details>
              <summary>音声 API の設定方法</summary>
              <p className="hint">プロジェクト直下の <code>.env</code> を開き、<code>OPENAI_API_KEY=</code> の右側にキーを貼り付けて保存します。ファイルがない場合は <code>.env.example</code> を <code>.env</code> にコピーしてください。</p>
              <p className="hint">保存後にこの画面を再読み込みすると、次の通話に設定が反映されます。</p>
            </details>
          </section>
          <section className="conversation" aria-labelledby="log-title">
            <div className="section-head">
              <h2 id="log-title">会話ログ</h2>
              {demoLog && <span className="log-mode">テキストデモ</span>}
            </div>
            <div ref={logRef} id="transcript" role="log" aria-label="会話ログ" tabIndex={0} onScroll={e => {
              const log = e.currentTarget;
              followLog.current = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
            }}>
              {desk.turns.length === 0 && <p className="empty-log">商談を開始すると、ここに発言が並びます。</p>}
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
                <Input id="sampleText" required maxLength={1600} value={sample} onChange={e => setSample(e.target.value)} placeholder={visitGoal ? "たとえば「交換フィルターはいくらですか？」" : "顧客の発言を入力"} autoComplete="off"/>
                <Button type="submit" disabled={!sample.trim()}>送信</Button>
              </div>
            </form>
            <div className="playback" hidden={demoLog}>
              <Label htmlFor="audio">AI の音声</Label>
              <audio ref={desk.audioRef} id="audio" controls autoPlay playsInline aria-label="AI 営業担当の音声"/>
            </div>
          </section>
          <section className="insights" aria-labelledby="insights-title">
            <h2 id="insights-title">商談の進行</h2>
            <GoalSteps plan={plan} progress={progress} sessionOpen={sessionOpen} busy={planning} disabled={!canPlan || !desk.readyToCall}
              generate={() => { setActivePlan(null); void generatePlan(); }}/>
            {savedPlan?.message && <p className="hint" role="status">{savedPlan.message}</p>}
            {!progress && <Card className="plan">
              <CardContent className="px-4">
                <h3>端末の応答候補</h3>
                <p id="action">{desk.waitingForUser ? "相手が再び質問するか、会話の再開を希望するまで聞く。" : desk.action || "顧客の発言を待っています。"}</p>
                <span id="delivery">{desk.delivery}</span>
              </CardContent>
            </Card>}
            {(!progress || desk.advisors.length > 0) && <><h3>専門家の見立て</h3>
            <Observations id="advisors" rows={desk.advisors} empty="発言を受け取ると表示します。"/>
            </>}
            {progress && desk.mode === "live" && desk.delivery && <p id="delivery">{desk.delivery}</p>}
            {desk.expertState && <p id="expert-state" className="hint">{desk.expertState}</p>}
            {!demoLog && (desk.mode === 'live' || desk.latencyMs !== null) && <>
              <h3>直近の応答待ち時間</h3>
              <p id="reply-latency">{desk.latencyMs === null ? '計測待ち' : (desk.latencyMs / 1000).toFixed(2) + ' 秒'}</p>
              <p className="hint">相手が話し終えてから、ブラウザでAIの声が再生できるまでの推定値です。短い音や声が重なって区別できない区間は除きます。</p>
            </>}
            <h3>マイクの観測値</h3>
            {desk.maaiState && <p id="maai-state" className="hint" role="status">{desk.maaiState}</p>}
            <p className="hint period">直近5秒の音声</p>
            <Observations id="acoustic" rows={desk.acoustic} empty="音声通話中に計測します。"/>
          </section>
        </div>
        {visitGoal && <VisitLedger ledger={ledger} disabled={locked}/>}
      </main>
    </>
  );
}
