# Sales Artex user and developer guide

[日本語](guide.ja.md) · [README](../README.md)

Start with local text practice or the reference answer test. Set up voice and real bookings when needed. The interface and sales conversations are in Japanese.

## Rehearse a visit by text

Choose **テキストで試す** to play the customer in the built-in 澄音 water purifier scenario. The app generates responses and practice bookings locally.

| What to enter | What to look for |
| --- | --- |
| `交換フィルターはいくらですか？` | The demo materials list the replacement filter at ¥13,200 including tax. |
| `自宅に来てほしい` → `1番でお願いします` | The desk offers practice times for the next Saturday and selects the first one. |
| `住所は東京都世田谷区架空町1-23` → `名前は山田太郎` | The desk reads back the time, purpose, address, and visit terms. |
| `ちょっと待って、午前は無理でした` → `2番でお願いします` | The desk replaces the morning option and asks you to confirm the afternoon details. |
| `はい、お願いします` after the readback | The screen marks the visit as confirmed for practice. |

## Start a voice conversation

1. From the repository root, copy `.env.example` to `.env` if you have yet to create one. Set `OPENAI_API_KEY` to a key with GPT-Live and Decisions access.
2. Reload the desk to pick up the new setting. Existing shell environment variables take precedence over `.env`. To use a different port, restart the Go server with `PORT=8788 go run .` and open the desk on that port.
3. Get the other participant's consent, choose **音声で商談を開始**, and grant microphone access. The browser sends and receives audio through WebRTC. A headset helps reduce feedback.
4. Use the end-call button when done. The browser requests closure after 15 minutes. A suspended tab or a network interruption can affect the timing of that request.

Open **マイクと音声設定** and choose **マイクを確認（6秒）** before a call to see the local input level. During a call, check **使用するマイク** if you hear the AI but see no customer transcript. If the input meter does not respond, select another microphone. Switching the microphone keeps the call and conversation open. The desk also indicates when it detects audio but still has no transcript.

With **AIから挨拶を始める** enabled, the AI introduces itself and asks if it may continue. It listens first if the customer starts speaking. Disable this option to start inference when the customer speaks and request standby after 15 seconds without input or output transcript activity.

A customer can interrupt with a question, ask the AI to listen with **少し黙って聞いて**, or explicitly ask to end the call. In listening mode, the desk keeps the microphone open and suppresses AI playback. A new question, a spoken request to continue, or the **会話を再開** control can resume the conversation.

## Set a sales goal

1. Enter approved facts under **商材と案内できる内容** and an outcome under **今回の目的**. Treat any advance information about the customer as a hypothesis to check during the conversation.
2. To preview an AI-generated plan, add `SALES_EXPERT_MODEL=gpt-6-luna` to `.env`, reload the desk, and choose **Lunaで計画を作成**. The same setting enables Luna for more complex sales reasoning.
3. Start voice mode. The desk uses a prepared plan when available. Otherwise it starts with a local plan and requests a Luna plan when configured. A compatible plan that arrives before the first turn can take effect in that call. The desk then updates progress from the conversation.

## Accept real visit bookings

1. Enter the company name, representative name, service area, purpose, duration, and fee under **事業者と訪問条件** on the sales desk.
2. Open [訪問予約台帳](http://127.0.0.1:8787/visits/), register available times in Japan Standard Time, and assign a representative.
3. Return to the sales desk and choose **音声商談で本番の訪問予約を受け付ける**. Voice visits default to practice, and text practice uses fictional slots.
4. Let the AI read back the visit terms and wait for explicit customer approval. The desk confirms a visit only after it saves the booking successfully.

Check **確定した訪問** in the ledger. The server stores availability and bookings in the local file `.env.sales-artex/visits.json`. The desk runs in the browser and the ledger is local. Calendar synchronization and phone dialing are outside this workflow. [Booking design and acceptance criteria](../egm_lite_alternatives.md), [implementation record](../egm_lite_checklist.md)

## Test reference-based answers

Open [参照回答テスト](http://127.0.0.1:8787/reference/) to check how a single text question is answered from the supplied sources. Results stay on the test page. Live voice and booking actions run in the sales desk and ledger.

1. To test product or policy text, paste it into **参照資料**. To load a ready-made example, choose **架空の例を入れる**.
2. Under **訪問枠の参照元**, select **使わない** for a materials-only question. Choose **テスト用の枠** to add fictional times and set each time to **空きあり** or **予約済み**. Enter times in Japan Standard Time. Choose **訪問予約台帳** to read actual visit dates, times, and availability status. The test uses those fields only and leaves customer names, addresses, and staff names out.
3. Enter a question in **質問** and choose **AI回答を試す**. Review the answer or **根拠不足** and any accompanying excerpts under **回答と根拠**.

To generate an answer, set `OPENAI_API_KEY` to a key that can use `gpt-6-luna` through the Responses API and reload the page. The Go server sends the question, selected text excerpts, and selected visit times and statuses to OpenAI. Choose **参照候補をプレビュー** to check retrieval locally. Preview is available with or without an API key.

### Fictional example

Choose **架空の例を入れる** to load fictional product info and three test slots. The earliest available slot is tomorrow at 10:00 JST. The slot two days from today at 15:00 JST is booked. A third slot is available three days from today at 13:00 JST.

| Question to test | What a passing result shows |
| --- | --- |
| **価格を聞く** | The ¥13,200 tax-inclusive filter price and the snippet that supports it. |
| **空き枠を聞く** | The earliest available slot at 10:00 JST on the date shown in the first row. |
| Ask whether 15:00 on the date shown in the second row is available. | That slot is already booked, with the matching excerpt. |
| **資料にない情報を聞く** | **根拠不足** because the material gives no warranty period. |

An invented amount, a booked slot offered as available, or a claim the shown excerpts cannot support is a failed answer. In preview mode, check whether the relevant excerpts are selected. Use API mode to evaluate the generated answer.

## Add local turn-taking with MaAI

On an Apple Silicon Mac with Homebrew and uv, run this in a terminal separate from the Go server. Wait for the model to load before starting a voice conversation. The first run downloads the model.

```sh
brew install portaudio
uv run --python cpython-3.12-macos-aarch64-none tools/maai_server.py
```

MaAI listens on `127.0.0.1:8790` and analyzes microphone and AI playback audio for one conversation at a time. If MaAI is unavailable, the desk uses audio and transcript signals. MaAI runs locally with the Japanese `vap_jp_kyoto` model. [Model card](https://huggingface.co/maai-kyoto/vap_jp_kyoto)

## Understand what the desk measures and stores

- The desk estimates pitch, loudness, internal pauses, and voiced-segment timing locally. Its segments per minute are distinct from words or morae per minute. Microphone distance, input gain, noise, and shared microphones can change the measures.
- The desk estimates recent response delay from the end of the customer's turn until AI audio is ready for browser playback. It accounts for muting due to interruptions and excludes manually suppressed playback. Use the transcript and audio to distinguish acknowledgments from substantive replies.
- The browser keeps the sales brief and transcripts in memory and retains up to two minutes of acoustic measurements. The Go server persists registered visit slots and confirmed real bookings locally. Live sends session configuration and audio to OpenAI with `store: false`. When enabled, Luna receives the material, recent utterances, candidate visits, and availability relevant to planning. MaAI processing remains local.

## Find the code

| Area | Entry point |
| --- | --- |
| Local HTTP server and port | [main.go](../main.go) |
| Environment settings | [internal/config](../internal/config) |
| Browser API and visit ledger | [internal/desk](../internal/desk) |
| Live sessions, Decisions, and Luna | [internal/openai](../internal/openai) |
| Next.js workspaces and shadcn/ui components | [frontend/app](../frontend/app), [frontend/components](../frontend/components) |
| Browser audio and conversation state | [frontend/lib/session.mjs](../frontend/lib/session.mjs) |
| Optional MaAI server | [tools/maai_server.py](../tools/maai_server.py) |

The Go server keeps the API key server-side and negotiates Live sessions. The browser exchanges audio directly with OpenAI. For MaAI, the browser sends audio through the same-origin Go server to the local process. See the [voice integration notes](realtime.md) for event names and evaluation details.

## Run additional checks

The [README](../README.md#run-checks) lists the standard checks. The optional tests below cover different boundaries.

- To test audio-frame handling with simulated MaAI models, run `uv run --with 'numpy>=1.26,<3' --with 'websockets==15.0.1' tools/test_maai_server.py`.
- To run the paid Japanese conversation-control evaluation, configure `OPENAI_API_KEY` and run `SALES_RUN_SEMANTIC_EVAL=1 go test -run TestLiveConversationMeanings -count=1 -v ./internal/openai`.
