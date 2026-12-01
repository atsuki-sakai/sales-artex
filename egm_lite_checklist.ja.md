# 訪問アポイントの実装チェックリスト

[English](egm_lite_checklist.md) · [README](README.ja.md)

> 訪問予約機能を初めて実装した際の確認記録です。

[合意した設計](egm_lite_alternatives.ja.md)に基づく。

## 開始点

実装開始時点のコミットは `af2a956`。既存のGPT-Live・Luna・MaAIの作業を引き継いだ。

## 入力・計画・進行・訪問枠の操作画面

- [x] [frontend/components/desk.tsx](frontend/components/desk.tsx)
- [x] [frontend/components/goal-desk.tsx](frontend/components/goal-desk.tsx)
- [x] [frontend/lib/use-desk.ts](frontend/lib/use-desk.ts)
- [x] [frontend/app/globals.css](frontend/app/globals.css)

## セッションで字幕・訂正・応答・保存結果を同期

- [x] [frontend/lib/session.mjs](frontend/lib/session.mjs)
- [x] [frontend/lib/goal-flow.mjs](frontend/lib/goal-flow.mjs)
- [x] [frontend/lib/goal-flow.test.mjs](frontend/lib/goal-flow.test.mjs)
- [x] [frontend/lib/session.test.mjs](frontend/lib/session.test.mjs)

## ゴールの構造化・営業判断・実行能力を音声と共有

- [x] [internal/openai/goal.go](internal/openai/goal.go)
- [x] [internal/desk/goal.go](internal/desk/goal.go)
- [x] [internal/openai/session.go](internal/openai/session.go)
- [x] [internal/openai/instructions.go](internal/openai/instructions.go)
- [x] [internal/desk/session.go](internal/desk/session.go)
- [x] [internal/desk/goal_test.go](internal/desk/goal_test.go)

## 永続台帳・同意確認・同時実行・API経路

- [x] [internal/desk/visits.go](internal/desk/visits.go)
- [x] [internal/desk/visits_test.go](internal/desk/visits_test.go)
- [x] [internal/desk/handler.go](internal/desk/handler.go)

- [x] [internal/desk/visit_lock_unix.go](internal/desk/visit_lock_unix.go)
- [x] [internal/desk/visit_lock_windows.go](internal/desk/visit_lock_windows.go)

## 実機での起動・試用・運用手順

- [x] [README.ja.md](README.ja.md)


## 受入確認

- [x] 通常ゴールと訪問ゴールの計画、相槌、割り込み、辞退、保留、訂正、最終同意、保存成功・競合・再送を対象別テストで確認する。
- [x] Go・フロントエンドの回帰テスト、型検査、ビルドを通す。
- [x] ブラウザから架空の商談を行い、計画表示・進行・確認結果を観察する。本番の訪問依頼にはしない。

初回の実装検証では、Goの競合検査付きテストと `go vet`、フロントエンドの77テスト・型検査・本番ビルドが通過。Chromeで無料のテキスト練習とGPT-Live＋Lunaの音声練習を確認した。音声では架空の氏名の訂正、訪問条件の復唱、顧客の明示了承を経て「練習で確定」を表示。成立案内の送信まで確認し、その音声の末尾は未検証。音声試験の途中でMaAIから音響・字幕判定に切り替わった。実予約の競合・保存・再送・再起動は隔離した台帳で検証した。

実際の住宅での訪問や第三者への発信は対象外。実マイクの聞こえ方、販売資料・空き枠の実在性は運用時に確認する。実顧客での成約率は試作の自動試験では判定しない。

---

### 前提の凡例

- [⚠️ UNVERIFIED] 外部の仕様・状態を未確認。
- [⏳ ACK] 実装後の実地確認に回す前提。
