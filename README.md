# Sales Artex

[日本語](README.ja.md)

Sales Artex is a local workspace for Japanese-language sales conversations. Rehearse by text, talk with GPT-Live, test answers against product materials and visit availability, and manage visit bookings.

## Run locally

Install Go 1.23+ and Node.js 22.13+. If you use nvm, run `nvm use` first. From the repository root:

```sh
npm --prefix frontend ci
npm --prefix frontend run build
go run .
```

Go serves the Next.js static build and the API on the same local port. Rebuild the frontend after making UI changes.

## Open a workspace

- [Sales desk · 商談デスク](http://127.0.0.1:8787/) runs text practice and voice conversations.
- [Reference answer test · 参照回答テスト](http://127.0.0.1:8787/reference/) tests one question against pasted material and optional visit slots. With no API key, the page previews sources. [Try the fictional example](docs/guide.md#test-reference-based-answers)
- [Visit ledger · 訪問予約台帳](http://127.0.0.1:8787/visits/) registers actual availability and lists confirmed visits. [Booking guide](docs/guide.md#accept-real-visit-bookings)

## Try a conversation

- **Text practice:** Keep the sample scenario and choose **テキストで試す**. Enter `交換フィルターはいくらですか？` to ask about the replacement filter. Practice runs locally and requires neither a microphone nor an API key.
- **Voice:** Create a root `.env` from [`.env.example`](.env.example), or edit your existing `.env`. Set `OPENAI_API_KEY` to a key with GPT-Live and Decisions access. Reload the desk, choose **音声で商談を開始**, and grant microphone access. The [user guide](docs/guide.md#start-a-voice-conversation) covers microphone setup and voice controls.

Voice visits start in practice mode. Enable real bookings from the sales desk when ready.

## Documentation

- [User and developer guide](docs/guide.md) covers reference answer testing, visit bookings, MaAI, and the code layout.
- [Voice architecture and cost estimates](docs/realtime.md) records the Live integration and evaluation approach.
- [Japanese voice trial](docs/voice-trial-2026-11-24/report.md) includes the results, audio samples, and CSV data.
- [ARTEX architecture notes](docs/artex.md) documents the upstream design that informed the project.

## Run checks

```sh
go test ./...
go vet ./...
npm --prefix frontend test
npm --prefix frontend run typecheck
```

The [developer guide](docs/guide.md#run-additional-checks) covers optional MaAI and paid model evaluations.
