# ARTEX architecture notes

[日本語](artex.ja.md) · [README](../README.md)

The upstream ARTEX design that informed Sales Artex separates the main conversation from a secondary question asked against a stable snapshot. In a sales call, the same idea lets the assistant answer the customer while the desk works out what to ask next. The review used BaaRai/ARTEX at commit `0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9`, retrieved on November 24, 2026. [Pinned source tree](https://github.com/BaaRai/ARTEX/tree/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9)

## What the review found

| Upstream component | Observed behavior | Application to the sales desk |
| --- | --- | --- |
| Go HTTP server, Next.js/React interface, and PostgreSQL | Go coordinates work and events. A product build can bundle the interface in the Go binary. | A server that handles call setup and state has different work from one that relays every audio frame. Sales Artex sends audio directly from the browser to the model over WebRTC. [Architecture](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/docs/ARCHITECTURE.md#L25-L48) |
| Facts and records of attempts | References connect established facts to records of what was tried. Different roles make decisions, carry out actions, and record results. | Link a quote such as “Our budget starts next fiscal year” to a follow-up question and its answer. Keep the source utterance when the hypothesis changes. [State model](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/docs/ARCHITECTURE.md#L8-L22) |
| `sidequestion` snapshot | A snapshot groups the parent identifier, run number, version, timestamp, model, and structured request. An interrupted stream retains the last valid boundary. | Start secondary analysis from the last settled utterance. Check the call and turn identifiers before using the result. [Snapshot structure](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/sidequestion/capture.go#L46-L68), [stream handling](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/sidequestion/capture.go#L150-L184) |
| Dedicated side-answer service | It collects text and usage, distinguishes interruptions, cancellations, and empty answers, and keeps the side question independent of the main history. | Keep one voice on the call. Let it continue if the background analysis fails, and pass along only short advice. [Service implementation](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/sidequestion/service.go#L11-L69) |
| Context budget | It separates older context and recent turns, summarizes the older portion to fit the input budget, and reuses that summary. | Send recent turns and confirmed conditions for brief analysis. This avoids resending the full history as the call grows. [Context compression](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/sidequestion/context.go#L213-L252) |
| Interface event ordering | Request IDs and sequence numbers identify fresh events. A generation counter drops events from a previous parent conversation. | Discard notes from a closed call and advice superseded by an interruption. Ignore duplicate events after reconnecting. [Event merging](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/web/src/hooks/use-side-questions.ts#L19-L25), [generation check](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/web/src/hooks/use-side-questions.ts#L129-L151) |

One passage in the upstream overview describes pausing to ask a person a question. In the dedicated service and interface reviewed here, the operator asks the question and the model answers from the snapshot. The sales design adds a trigger based on the customer's turn and returns relevant advice to the voice model. [Side-question specification](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/sidequestion/README.md#L1-L28)

## Sales notes based on what the customer says

The desk updates a short working note before or after a turn. The note records what needs clarification, the customer's supporting words, and one next question. The assistant keeps that working note out of its spoken reply. For example, a customer might say, “I'm more worried about our month-end work stopping than the price.”

| Perspective | What to record | What to do next |
| --- | --- | --- |
| Customer needs | The customer mentioned month-end disruption, which may make continuity during a transition important. | Defer another price explanation. |
| Fit | The specific month-end tasks, acceptable downtime, and product guarantees still need checking. | Avoid promising a disruption-free transition. |
| Progress | The next step is to establish the requirement. | Ask which month-end task they most need to keep running. |

Give the voice model product information and conversation rules at the start. Use analysis in a later turn when the result is ready. A single initial analysis can cover several perspectives. If they later move to separate model calls, evaluate omissions, response delay, and added cost against recorded conversations.

Pitch and tempo can guide how quickly to ask a question or when to pause. Use questions and explicit statements as evidence of interest. Keep “asked for a brochure,” “agreed to meet,” and “signed a contract” as distinct outcomes.

## Scope of the review

REA's `analyze_javascript_application` parsed two files in the pinned public `web` tree and traversed 1,753 AST nodes. The parent evidence ID was `ev_b8ef7cf2e5a56fb8cc2b22e13770594aee3777d39b0f2e4d78dce25525d187af`. The directory SHA-256 was `1b42ad042b7f4aa178dd5f31aea1ad827edc4a08b37a51ab1fe97518eb3e7c25`. The other 206 files were outside this REA scan. The review checked the Go descriptions against the structures, functions, and side-question documentation at the same commit. Its scope was static inspection. [Frontend hook](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/web/src/hooks/use-side-questions.ts), [types and API boundary](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/web/src/lib/side-questions.ts)

The upstream root license is GNU AGPL v3. Section 13 addresses access to corresponding source for network users of a modified version. The upstream `web/LICENSE` also contains an MIT notice. Sales Artex used these design ideas as a reference for a separate implementation. [Root license](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/LICENSE#L540-L551), [web license](https://github.com/BaaRai/ARTEX/blob/0c64c3958ca8fb815aed6f1c1dc8cd499cd7dcf9/web/LICENSE)
