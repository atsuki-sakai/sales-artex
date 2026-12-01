"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type VisitSource = "none" | "sample" | "ledger";
type VisitStatus = "available" | "booked";
type SampleVisit = { id: number; start: string; status: VisitStatus };
type TestMode = "ai" | "preview";
type Configuration = TestMode | "loading" | "error";
type ReferenceSource = { id: string; kind: "document" | "visit"; text: string };
type ReferenceAnswer = {
  mode: TestMode;
  status: "answered" | "insufficient" | "preview";
  answer: string;
  sources: ReferenceSource[];
};

const referenceLimit = 12_000;
const questionLimit = 500;
const visitLimit = 20;
const exampleReference = "架空の家庭用浄水器「澄音」\n本体価格は税込198,000円、標準設置費は税込11,000円です。\n交換フィルターは税込13,200円で、交換の目安は12か月です。設置可否は現地で確認します。";
const questionExamples = [
  { label: "価格を聞く", question: "交換フィルターはいくらですか？" },
  { label: "資料にない情報を聞く", question: "保証期間は何年ですか？" },
];

function futureJapanTime(days: number, hour: number) {
  const date = new Date(Date.now() + (9 + days * 24) * 3_600_000);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString().slice(0, 16);
}

function isReferenceSource(value: unknown): value is ReferenceSource {
  if (!value || typeof value !== "object") return false;
  const source = value as Partial<ReferenceSource>;
  return typeof source.id === "string" && typeof source.text === "string"
    && (source.kind === "document" || source.kind === "visit");
}

function isReferenceAnswer(value: unknown): value is ReferenceAnswer {
  if (!value || typeof value !== "object") return false;
  const answer = value as Partial<ReferenceAnswer>;
  return (answer.mode === "ai" || answer.mode === "preview")
    && (answer.status === "answered" || answer.status === "insufficient" || answer.status === "preview")
    && typeof answer.answer === "string" && Array.isArray(answer.sources) && answer.sources.every(isReferenceSource);
}

async function loadMode(signal: AbortSignal): Promise<TestMode> {
  const response = await fetch("/api/config", { cache: "no-store", signal });
  if (!response.ok) throw new Error();
  const config = await response.json();
  if (typeof config.configured !== "boolean") throw new Error();
  return config.configured ? "ai" : "preview";
}

const resultLabels = {
  answered: "回答あり",
  insufficient: "根拠不足",
  preview: "参照元のプレビュー",
};

const configLabels = {
  loading: "設定を確認中…",
  error: "設定を確認できません",
  ai: "AI回答を利用可能",
  preview: "プレビューモード",
};

export function ReferenceTest() {
  const [configuration, setConfiguration] = useState<Configuration>("loading");
  const [configAttempt, setConfigAttempt] = useState(0);
  const [referenceText, setReferenceText] = useState("");
  const [question, setQuestion] = useState("");
  const [visitSource, setVisitSource] = useState<VisitSource>("none");
  const [sampleVisits, setSampleVisits] = useState<SampleVisit[]>([]);
  const [showExamples, setShowExamples] = useState(false);
  const [pendingMode, setPendingMode] = useState<TestMode | null>(null);
  const busy = pendingMode !== null;
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ question: string; answer: ReferenceAnswer; attemptedAI: boolean } | null>(null);
  const slotId = useRef(1);
  const request = useRef<AbortController | null>(null);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const resultTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void loadMode(controller.signal).then(mode => {
      if (!controller.signal.aborted) setConfiguration(mode);
    }, () => {
      if (!controller.signal.aborted) setConfiguration("error");
    });
    return () => controller.abort();
  }, [configAttempt]);

  useEffect(() => () => {
    const controller = request.current;
    request.current = null;
    controller?.abort();
  }, []);

  function clearResult() {
    setResult(null);
    setError("");
  }

  function updateQuestion(value: string) {
    questionInput.current?.setCustomValidity("");
    setQuestion(value);
    clearResult();
  }

  function fillExample() {
    setReferenceText(exampleReference);
    updateQuestion(questionExamples[0].question);
    setVisitSource("sample");
    setSampleVisits([
      { id: slotId.current++, start: futureJapanTime(1, 10), status: "available" },
      { id: slotId.current++, start: futureJapanTime(2, 15), status: "booked" },
      { id: slotId.current++, start: futureJapanTime(3, 13), status: "available" },
    ]);
    setShowExamples(true);
  }

  function addVisit() {
    if (sampleVisits.length >= visitLimit) return;
    setSampleVisits([...sampleVisits, { id: slotId.current++, start: "", status: "available" }]);
    clearResult();
  }

  function updateVisit(id: number, change: Partial<Omit<SampleVisit, "id">>) {
    setSampleVisits(sampleVisits.map(visit => visit.id === id ? { ...visit, ...change } : visit));
    clearResult();
  }

  async function testQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || (configuration !== "ai" && configuration !== "preview")) return;
    const form = event.currentTarget;
    const submittedQuestion = question.trim();
    if (!submittedQuestion) {
      questionInput.current?.setCustomValidity("質問を入力してください。");
      form.reportValidity();
      return;
    }

    const visits = visitSource === "sample" ? sampleVisits.map(visit => ({
      start: new Date(visit.start + "+09:00"),
      status: visit.status,
    })) : [];
    if (visits.some(visit => !Number.isFinite(visit.start.getTime()))) {
      setError("テスト用の訪問日時を日本時間で入力してください。");
      return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const allowAI = configuration === "ai" && submitter?.getAttribute("value") === "ai";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    request.current = controller;
    setPendingMode(allowAI ? "ai" : "preview");
    clearResult();
    try {
      const response = await fetch("/api/reference-answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          question: submittedQuestion,
          referenceText,
          visitSource,
          sampleVisits: visits.map(visit => ({ start: visit.start.toISOString(), status: visit.status })),
          allowAI,
        }),
      });
      if (!response.ok) {
        const detail = response.status === 400 ? (await response.text()).trim() : "";
        throw new Error(detail || "質問をテストできませんでした。もう一度お試しください。");
      }
      const answer: unknown = await response.json();
      if (!isReferenceAnswer(answer)) throw new Error("テスト結果を読み取れませんでした。もう一度お試しください。");
      setResult({ question: submittedQuestion, answer, attemptedAI: allowAI });
      resultTitle.current?.focus();
    } catch (cause) {
      if (request.current !== controller) return;
      if (controller.signal.aborted) setError("応答が時間内に届きませんでした。もう一度お試しください。");
      else if (cause instanceof TypeError) setError("通信に失敗しました。もう一度お試しください。");
      else setError(cause instanceof Error && cause.message ? cause.message : "質問をテストできませんでした。");
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setPendingMode(null);
      }
    }
  }

  return <main className="reference-page" id="main-content" tabIndex={-1}>
    <header className="reference-intro">
      <div>
        <h1>資料・訪問枠の質問テスト</h1>
        <p>商材の資料や訪問枠を指定して、質問への回答とその根拠を確認できます。</p>
      </div>
      <p className="reference-mode" role="status">{configLabels[configuration]}</p>
    </header>

    <div className="reference-workspace">
      <section className="reference-panel" aria-labelledby="reference-form-title">
        <header className="reference-panel-head">
          <h2 id="reference-form-title">質問と参照元</h2>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={fillExample}>架空の例を入れる</Button>
        </header>

        <form className="reference-form" onSubmit={testQuestion} autoComplete="off">
          <fieldset className="reference-controls" disabled={busy}>
            <div className="reference-field">
              <div className="reference-label">
                <Label htmlFor="reference-text">参照資料 <span className="optional">任意</span></Label>
                <span id="reference-text-count" className="reference-count">{referenceText.length.toLocaleString("ja-JP")} / {referenceLimit.toLocaleString("ja-JP")}</span>
              </div>
              <Textarea id="reference-text" name="referenceText" rows={7} maxLength={referenceLimit}
                aria-describedby="reference-text-count" value={referenceText}
                placeholder="商品説明、料金、訪問条件などを貼り付ける…"
                onChange={event => {
                  setReferenceText(event.currentTarget.value);
                  clearResult();
                }}/>
            </div>

            <div className="reference-field">
              <Label htmlFor="reference-visit-source">訪問枠の参照元</Label>
              <select id="reference-visit-source" name="visitSource" value={visitSource}
                aria-describedby={visitSource === "ledger" ? "reference-ledger-note" : undefined}
                onChange={event => {
                  setVisitSource(event.currentTarget.value as VisitSource);
                  clearResult();
                }}>
                <option value="none">使わない</option>
                <option value="sample">テスト用の枠</option>
                <option value="ledger">訪問予約台帳</option>
              </select>
              {visitSource === "ledger" && <p className="hint" id="reference-ledger-note">
                訪問予約台帳から日時と空き状況を読み取ります。氏名や住所は参照せず、テストによる予約の登録・変更はありません。
              </p>}
            </div>

            {visitSource === "sample" && <div className="reference-sample">
              <div className="reference-panel-head">
                <h3>テスト用の訪問枠</h3>
                <span className="reference-count">{sampleVisits.length} / {visitLimit}件</span>
              </div>
              {sampleVisits.length === 0 && <p className="hint">日時と空き状況を入力して、訪問枠に関する質問を試せます。</p>}
              {sampleVisits.length > 0 && <ol className="reference-slots" role="list">
                {sampleVisits.map((visit, position) => <li key={visit.id} className="reference-slot">
                  <div className="reference-field">
                    <Label htmlFor={`reference-start-${visit.id}`}>訪問日時（日本時間）<span className="sr-only">{position + 1}件目</span></Label>
                    <Input id={`reference-start-${visit.id}`} name="sampleStart" type="datetime-local" value={visit.start}
                      required max="9999-12-31T23:59"
                      onChange={event => updateVisit(visit.id, { start: event.currentTarget.value })}/>
                  </div>
                  <div className="reference-field">
                    <Label htmlFor={`reference-status-${visit.id}`}>空き状況<span className="sr-only">{position + 1}件目</span></Label>
                    <select id={`reference-status-${visit.id}`} name="sampleStatus" value={visit.status}
                      onChange={event => updateVisit(visit.id, { status: event.currentTarget.value as VisitStatus })}>
                      <option value="available">空きあり</option>
                      <option value="booked">予約済み</option>
                    </select>
                  </div>
                  <Button type="button" size="sm" variant="ghost" aria-label={`${position + 1}件目のテスト用の枠を削除`}
                    onClick={() => {
                      setSampleVisits(sampleVisits.filter(item => item.id !== visit.id));
                      clearResult();
                    }}>削除</Button>
                </li>)}
              </ol>}
              <Button type="button" variant="outline" size="sm" disabled={sampleVisits.length >= visitLimit}
                onClick={addVisit}>テスト用の枠を追加</Button>
            </div>}

            <div className="reference-field">
              <div className="reference-label">
                <Label htmlFor="reference-question">質問</Label>
                <span id="reference-question-count" className="reference-count">{question.length} / {questionLimit}</span>
              </div>
              <Textarea ref={questionInput} id="reference-question" name="question" rows={2} maxLength={questionLimit} required
                aria-describedby="reference-question-count" value={question} placeholder="交換フィルターはいくらですか？"
                onChange={event => updateQuestion(event.currentTarget.value)}/>
              {showExamples && <div className="reference-example-questions">
                {questionExamples.map(example => <Button key={example.label} type="button" size="sm" variant="secondary"
                  onClick={() => updateQuestion(example.question)}>{example.label}</Button>)}
                {visitSource !== "none" && <Button type="button" size="sm" variant="secondary"
                  onClick={() => updateQuestion("訪問できる一番早い空き枠はいつですか？")}>空き枠を聞く</Button>}
              </div>}
            </div>
          </fieldset>

          <div className="reference-submit">
            <p className="hint" id="reference-disclosure">
              {configuration === "ai"
                ? "「AI回答を試す」を選ぶと、質問と関連する資料の抜粋、訪問枠の日時・空き状況を OpenAI に送信します。プレビューは送信しません。"
                : configuration === "preview"
                  ? "APIキーが未設定のため、参照候補だけを表示します。OpenAI へは送信しません。"
                  : configuration === "error"
                    ? "接続設定を読み込めませんでした。再確認してから質問を試せます。"
                    : "APIキーの設定を確認しています。"}
            </p>
            {configuration === "error"
              ? <Button type="button" variant="outline" onClick={() => {
                setConfiguration("loading");
                setConfigAttempt(configAttempt + 1);
              }}>接続設定を再確認</Button>
              : <div className="reference-submit-actions">
                <Button type="submit" value="preview" aria-describedby="reference-disclosure" disabled={busy || configuration === "loading"}
                  variant={configuration === "ai" ? "outline" : "default"}>
                  {pendingMode === "preview" ? "参照元を確認中…" : "参照候補をプレビュー"}
                </Button>
                {configuration === "ai" && <Button type="submit" value="ai" aria-describedby="reference-disclosure" disabled={busy}>
                  {pendingMode === "ai" ? "回答を作成中…" : "AI回答を試す"}
                </Button>}
              </div>}
          </div>
          {error && <p role="alert" className="error-note reference-error">{error}</p>}
        </form>
      </section>

      <section className="reference-panel reference-output" aria-labelledby="reference-result-title">
        <header className="reference-panel-head">
          <h2 id="reference-result-title" ref={resultTitle} tabIndex={-1}>回答と根拠</h2>
          {result && <p className="reference-result-status" data-result={result.answer.status}>{resultLabels[result.answer.status]}</p>}
        </header>
        <div role="status" className="sr-only">
          {busy ? "質問をテスト中です。" : result ? `テスト結果。 ${resultLabels[result.answer.status]}。` : ""}
        </div>
        {busy ? (
          <div className="reference-empty">
            <p>質問をテスト中…</p>
            <p className="hint">参照資料や訪問枠から根拠を探しています。</p>
          </div>
        ) : result ? (
          <div className="reference-result">
            <dl className="reference-result-question"><div><dt>テストした質問</dt><dd>{result.question}</dd></div></dl>
            {result.attemptedAI && result.answer.mode === "preview" && <p className="hint">
              AI回答を利用できなかったため、参照候補を表示します。設定の変更はページを再読み込みすると反映されます。
            </p>}
            {result.answer.status === "insufficient" && <p className="reference-result-warning">参照元の情報だけでは、この質問に答えられません。</p>}
            {result.answer.answer && <p className="reference-answer">{result.answer.answer}</p>}
            <section aria-labelledby="reference-sources-title">
              <h3 id="reference-sources-title">参照元</h3>
              {result.answer.sources.length > 0 ? <ul className="reference-sources" role="list">
                {result.answer.sources.map(source => <li key={source.id}>
                  <p className="reference-source-heading"><span>{source.kind === "document" ? "資料の抜粋" : "訪問枠"}</span> <span>{source.id}</span></p>
                  <p>{source.text}</p>
                </li>)}
              </ul> : <p className="hint">該当する参照元はありません。</p>}
            </section>
          </div>
        ) : (
          <div className="reference-empty">
            <span className="reference-empty-mark" aria-hidden="true"><i/><i/><i/></span>
            <p>テスト結果はここに表示されます</p>
            <p className="hint">参照元と質問を入力して実行してください。</p>
          </div>
        )}
      </section>
    </div>
  </main>;
}
