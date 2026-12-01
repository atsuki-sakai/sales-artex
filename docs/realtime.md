# Voice architecture, costs, and evaluation

[日本語](realtime.ja.md) · [README](../README.md)

This record covers design and measurements from November 24 to December 1, 2026. Rates are the assumptions used at the time. For current setup and local visit booking, see the [user and developer guide](guide.md).

The desk uses `gpt-live-1.1` for Japanese voice conversations. The November 19 release improved multilingual speech and transcription. The full-duplex connection lets the customer speak during a reply. The browser sends the audio directly to OpenAI while Go authenticates and configures the connection. Measure perceived delay across microphone input, transport, model response, and playback. [Model specification](https://developers.openai.com/api/docs/models/gpt-live-1.1), [release history](https://developers.openai.com/api/docs/changelog)

## Session lifecycle

| Moment | What happens |
| --- | --- |
| Start | A user action opens the microphone. The browser adds a WebRTC media track and the `oai-events` data channel, then gives Go the SDP offer. |
| Connect | Go uses the server-side API key to send `session` and `transport: {type: "webrtc", sdp: offer}` to `POST /v1/live/sessions`. The browser applies the returned `transport.sdp` to the peer connection. |
| Activate | After `session.started`, the client can send control events. In speech-wake mode, the first customer utterance activates inference. The media tracks carry audio and the data channel carries captions and control. |
| Converse | The client joins `session.input_transcript.delta` and `session.output_transcript.delta` for each speaker. `start_ms` and `end_ms` estimate positions relative to session start. The audio measures use microphone samples. |
| Close | The client sends `session.close` and waits for `session.closed` to read final usage seconds. A dropped connection leaves the last cumulative usage as a provisional value. |

Live includes captions, so these estimates count voice without separate transcription or synthesis charges. If an evaluation transcribes recordings with a separate API, account for its use. [WebRTC connection](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live), [session management](https://developers.openai.com/api/docs/guides/live-conversations)

The default is for the AI to greet first. A developer message in `session.input` asks it to introduce itself as the AI sales representative, greet briefly based on the brief, and wait for a reply. The microphone stays active in silence. Measure greeting captions and playback separately. [Greeting before the caller speaks](https://developers.openai.com/api/docs/guides/live-conversations#greet-before-the-caller-speaks)

The customer-first mode uses `wake_policy.type = speech` and `idle_timeout_s = 15`. The first customer utterance wakes inference. Continued inactivity can return the session to standby. At the rates used in this record, one minute entirely active costs $0.05, and one minute entirely in standby costs $0.02. Spoken interest in a purchase is distinct from signing a contract. [Idle sessions](https://developers.openai.com/api/docs/guides/live-conversations#managing-idle-sessions), [voice cost](https://developers.openai.com/api/docs/guides/voice-latency-cost?api=live)

## Sales notes and Luna

Keep a short working note with facts the customer stated, questions that remain open, and one point to ask about next. A question about the monthly fee establishes a price inquiry. The customer's budget or intent to buy remains open until their words support it. Pitch and tempo are acoustic observations and depend on the individual and recording environment.

1. **Keep the conversation moving.** Answer briefly, yield to interruptions, and let audio and slower analysis run independently.
2. **Ground on-screen suggestions in customer statements.** The local rules feed the operator view and text demo. Track topics separately and link each one to an utterance. Include negations when testing the extraction.
3. **Choose one next move.** Answer from registered materials. Ask another question when a missing fact changes the answer. Respect a refusal and distinguish a quote or meeting request from a contract.
4. **Send a short update to the session.** Use `session.thinking.append` with `delegation_id: null` for shared context. The design allows up to 500 tokens per message. Treat customer text as data. Keep confidential details, scoring, and model reasoning out of supplemental context.
5. **Delegate complex questions.** With `SALES_EXPERT_MODEL=gpt-6-luna`, Live can delegate a multi-condition question or comparison to Luna through Responses. Luna returns a short answer based on the approved brief and recent question. GPT-Live voices it while preserving the amounts, tax treatment, and conditions. GPT-Live handles routine greetings and straightforward price queries. [Responses delegation](https://developers.openai.com/api/docs/guides/live-delegation#configure-responses-delegation)

Example of a session context update:

```json
{
  "type": "session.thinking.append",
  "event_id": "plan_12",
  "delegation_id": null,
  "content": "この相談への参考：顧客が示した条件を使い、登録情報で裏づけられる違いを伝える。"
}
```

Send updates as the underlying issue changes and prioritize a correction that arrives while an update is in flight. `session.thinking.appended` marks when the context reaches the model. Evaluate effects on replies from the output audio. A future integration could look up an approved product table for amounts and conditions. [Live prompts](https://developers.openai.com/api/docs/guides/live-prompting), [asynchronous delegation](https://developers.openai.com/api/docs/guides/live-delegation), [adding session context](https://developers.openai.com/api/docs/guides/live-conversations#add-context-during-the-conversation)

## Historical cost estimates

The November 24 estimates used USD rates of **$0.05 per active minute** and **$0.02 per standby minute** for WebRTC, billed by the second. The examples cover voice time within a 15-minute call. Taxes, exchange rates, infrastructure, phone service, additional inference, and extra time from closing or reconnecting are outside these estimates. [OpenAI pricing](https://developers.openai.com/api/docs/pricing#live-session-duration)

| Time per conversation | Per call | 100 calls/month | 1,000 calls/month |
| --- | ---: | ---: | ---: |
| 5 minutes active | $0.25 | $25 | $250 |
| 10 minutes active, 5 minutes standby | $0.60 | $60 | $600 |
| 15 minutes active | $0.75 | $75 | $750 |

The calculation is `active seconds × 0.05 / 60 + standby seconds × 0.02 / 60`. The first 15 idle seconds before standby still count as active. Five minutes actually in standby save $0.15 per 15-minute call, or $150 per 1,000 calls, under these assumptions. Measure standby frequency and response delay on wake together. [Voice cost](https://developers.openai.com/api/docs/guides/voice-latency-cost?api=live), [standby settings](https://developers.openai.com/api/docs/guides/live-conversations#configure-standby)

Local analysis and MaAI add no cloud API charge. Responses delegation is billed separately according to token usage, and subtitle-triggered conversation control uses Decisions. Consult current pricing before budgeting. [OpenAI pricing](https://developers.openai.com/api/docs/pricing)

Start a session close to when it is needed and explicitly close it at the end. Muting the microphone leaves billing active. The WebRTC initialization charge in the design record was 15 seconds, credited to associated session time. A reconnection can create a separate session. [Initialization charges](https://developers.openai.com/api/docs/guides/voice-latency-cost?api=live#webrtc-initialization-charges)

For operations, record the latest cumulative `session.usage.updated` and count final usage once. Reconcile active and standby periods alongside Decisions or Responses usage. Compare cost per explicit outcome, such as agreement to meet again. [Usage monitoring](https://developers.openai.com/api/docs/guides/voice-latency-cost?api=live#monitor-actual-usage)

## Evaluation before using the desk with customers

Record mock Japanese conversations and label price questions, timing, refusals, corrections, and interruptions. Replay the same cases across configurations and record the device, microphone distance, and noise. [Voice-agent evaluation guide](https://developers.openai.com/cookbook/examples/audio/voice_agent_evaluation)

| Measure | How to evaluate |
| --- | --- |
| Pitch | Check error in Hz on test tones, then compare against reference values in voiced Japanese. Count spurious pitch from noise, harmonics, and unvoiced intervals. |
| Tempo | For characters per second, agree on the reference transcripts, sample intervals, and punctuation rules. Track variation from hesitation, kanji/kana choices, and corrected captions. |
| Interest and objections | Measure precision and recall against annotated customer quotes. Count cases left open for lack of evidence and false positives on negation. |
| Latency | Compare P50 and P95 from turn end to the first useful played reply on ordinary turns and after standby. Record captions, acknowledgments, and useful speech separately. |
| Sales outcomes | Compare voice alone, voice with local analysis, and voice with additional inference using the same product and scenarios. Record questions resolved, incorrect prices, explicit follow-up agreements, and cost per agreement. Use a separate source, such as a signature, for completed contracts. |

### Initial local measurements

These measurements used an Apple M3 Pro and Node.js 22.14.0. The first 100 runs of each test were warm-up. `performance.now()` timed each measured run.

| Operation and inputs | Runs | P50 | P95 |
| --- | ---: | ---: | ---: |
| Add a frame of a 160 Hz sine wave sampled at 48 kHz, 2,048 samples per frame, in 20 ms steps | 1,000 | 0.047 ms | 0.183 ms |
| Merge 1,500 simulated caption fragments from 15 minutes of alternating speakers at 600 ms intervals, then recalculate the sales assessment and approach | 400 | 0.964 ms | 1.531 ms |

These are CPU timings for local logic. Rendering, microphone input, network transit, cloud inference, and physical playback require separate measurements.

## Official sample and SDK

The pinned MIT-licensed OpenAI Live Console sample demonstrates voice questions about a fictional catalog and shows delegated questions and answers. Its defaults at the reviewed revision were `gpt-live-1` and `gpt-5.4-mini`. A speed comparison needs matching models and instructions. [Pinned Live Console sample](https://github.com/openai/openai-live-console/tree/5f64ecb3009d8274da9953c825d469ea6b6b67c3)

The TypeScript SDK exposes `client.live.create` for server-side setup. OpenAI also publishes a Go example. Sales Artex calls the same API through Go's HTTP client and uses browser WebRTC media tracks. Decisions evaluates incoming captions for pause, resume, and hang-up. Luna delegation handles complex sales answers when enabled. [WebRTC examples](https://developers.openai.com/api/docs/guides/voice-webrtc), [TypeScript method](https://developers.openai.com/api/reference/typescript/resources/live/methods/create), [voice Decisions](https://developers.openai.com/api/docs/guides/decisions-voice)

## Playback and response experiments

### Asynchronous analysis on November 24

An earlier build waited on an expert before answering a comparison. In one headless Chrome trial with synthetic Japanese audio and the actual API, that delegation took 4.48 seconds. Another trial with the same question did not delegate. The first user-reported call had no retained trace.

The November 24 change gave Live the registered knowledge for a direct reply, then started specialist analysis after the first output caption arrived. Continued customer speech canceled stale analysis. The client-delegation `acknowledgement_delay_ms` setting controls automatic announcements during tool use. [Acknowledgment control](https://developers.openai.com/api/docs/guides/live-delegation#suppress-automatic-acknowledgments-while-tools-run)

A mock connection held specialist analysis for four seconds and observed an answer caption 3.98 seconds before analysis finished. A live connection delivered a Decisions result and closed the call. In a Japanese interruption trial, the stream carried AI audio 1.65 seconds after the source question ended. The app's energy-based estimate was 1.98 seconds. The meter can include brief acknowledgments, so compare it with the spoken answer.

The table shows one standard question per version after the greeting ended. Times start at the end of the same synthetic question.

| Observable event | Earlier build | Updated build |
| --- | ---: | ---: |
| Settled input caption | 1.17 s | 1.19 s |
| First substantive output caption | 2.32 s | 2.29 s |
| First audio in the browser | 2.59 s | 2.72 s |

The earlier build did not delegate in this comparison. The updated build finished its expert analysis in 411 ms and displayed a 2.68-second audio delay. The run showed that reply and analysis could overlap. It did not establish a faster ordinary reply.

### Yielding during a greeting or explanation

The browser monitors microphone and received audio in parallel. When MaAI predicts continued AI speech, a brief overlap can pass without muting. Sustained customer speech or subtitles such as “Please wait” can suppress playback and send Live a `session.instructions.append` to yield. Audio timing informs playback control. The meaning of what the customer said informs pause, resume, and hang-up. [Playback control](https://developers.openai.com/api/docs/guides/voice-server-controls#control-playback-when-needed), [MaAI](https://github.com/MaAI-Kyoto/MaAI)

Playback muting can act before captions or Decisions arrive on the separate data channel. Native Decisions also evaluates input captions for the customer's intended control. [Caption triggers](https://developers.openai.com/api/docs/guides/decisions-voice#react-to-transcripts)

In Chrome with the actual API, a 3.98-second interruption played during the greeting. The earlier build played fragments of the greeting until 3.03 seconds after the customer started. A first revision stopped after 0.89 seconds. With a further change to tolerate brief syllable or breath gaps, the last greeting sound was at 0.37 seconds, the interrupt instruction was sent at 0.48 seconds, and acknowledgment arrived at 1.57 seconds. Playback stayed silent through the rest of the question even while the incoming track still carried AI audio. The assistant answered “The monthly fee is ¥1,000” 1.37 seconds after the customer finished. Each build had one synthetic trial. Physical speaker output and background noise were outside the measurement.

### Matched turn-taking comparison on November 24

The same Chrome and Live API used matching synthetic Japanese recordings before and after a change. The ordinary fee question followed the greeting. The interruption question started during the greeting. Reply onset was the first sound on the browser playback track after the source question ended.

| Measurement | Before | After |
| --- | ---: | ---: |
| Ordinary question to reply onset (median of three per version) | 1.403 s | 1.407 s |
| Interruption start to playback mute (one per version) | 0.341 s | 0.133 s |
| Interruption start to last greeting sound (same calls) | 0.117 s | 0.164 s |
| Interrupted question end to reply onset (one per version) | 1.716 s | 1.373 s |

The standard replies gave the registered fee first in all six trials. The more detailed instructions had a median of 1.768 seconds, and shortening the whole sales instruction produced 1.593 seconds. The selected wording added one request to prepare the answer while the customer speaks.

An utterance correcting “monthly fee” to “setup fee” paused for 0.5 seconds. Playback was silent during the pause. After speech continued there was about 0.09 seconds of acknowledgment, followed by the ¥3,000 answer 1.42 seconds after the question ended.

After the trials, a regression case covered an ordinary handoff with 40–60 ms of overlap between the end of the customer turn and the new reply. Counting microphone speech before the AI starts can mute the opening of the reply. Replaying the interruption and receive timelines in 20 ms samples produced mute at 120 ms and confirmed interruption at 320 ms in the build at the time.

### Playback changes on December 1

A replay comparison overlaid recorded Japanese on the same sales audio before and after the change. A 170 ms “yes” muted the ongoing explanation for 260 ms before the change and 0 ms after it. In two cases, the next reply played after gaps of 120 ms and 200 ms after an earlier explanation. The old logic lost all 560 ms of voiced audio in the first 600 ms of those replies. The updated logic preserved it. Caption timing was part of the replay conditions.

One Live practice call in Chrome recorded the playback track. The last sound came 0.65 seconds after the end of “Wait.” The first reply sound came 1.13 seconds after the next base-price question, with zero further mutes during the reply. The call switched to audio and transcript detection partway through, and the assistant repeated the correct amount once.

## Intent and available actions in the test build

The early test build handled conversation and on-screen notes. Local booking was added later. [Current booking guide](guide.md#accept-real-visit-bookings)

| What the customer said | Expected response |
| --- | --- |
| Identified a workflow to automate | Explain what the registered product supports and what the customer still needs to do. Ask about details that would change the answer. |
| Asked a price | State the registered price or say the materials do not give an amount. |
| Suggested a demo time | Record a preference. Confirmation requires availability and a separate booking action. |
| Asked the assistant to listen for a while | Suppress playback and leave the microphone open. |
| Asked whether the customer needed to wait | Answer the question. Describe a wait when an actual pending action requires it. |
| Explicitly requested an end to this call | Stop the conversation and close the connection. A sales refusal, task completion, or quoted phrase alone does not supply this intent. |

Local keyword rules served the operator display. A specialist could decline to suggest a new move. The caption-based `decision.event` handled pause, resume, and end-call separately from audio interruptions. New customer speech invalidated a stale result. An irreversible hang-up waited for 1.2 seconds of quiet in audio and captions before sending `session.close`. [Caption triggers](https://developers.openai.com/api/docs/guides/decisions-voice#react-to-transcripts)

A real-model evaluation reused the conversation-control prompt for 12 Japanese phrases, including continue versus end, asking a question versus requesting silence, and declining the offer versus ending the call. Browser tests cover partial captions, corrections, playback, and disconnects independently. [Evaluation code](../internal/openai/conversation_eval_test.go)

Two early Chrome calls used synthetic Japanese through the browser's virtual microphone and left the first 15 seconds silent on the customer side. In the first, the AI said the price was unlisted, explained the quote feature from the brief, took Thursday at 20:00 as a preference, and could not confirm a reservation. An end-call request produced `session.closed`. In the second, “Just listen for now” led to about 16 seconds of silence on the playback track. A pricing question brought audio back without a manual action. The answer added a sentence about features, and the call ended on request. The model also generated “Yes, understood” as a caption during the mute. The interface distinguished suppressed captions from spoken explanations and did not send them to specialist analysis as already heard.

## Follow-up measurements

### What made up the 1.4-second ordinary reply

Chrome logs from three updated-build trials used the same browser clock and the end of the synthetic fee question as time zero. All three initial captions started the price answer.

| Trial | First answer caption | First playback audio | Gap |
| --- | ---: | ---: | ---: |
| 1 | 0.995 s | 1.407 s | 0.412 s |
| 2 | 1.048 s | 1.529 s | 0.481 s |
| 3 | 0.974 s | 1.300 s | 0.326 s |

Incoming and playback tracks registered their first sound at the same 15 ms observation time in each trial. These runs did not show a local unmute delay. Captions and audio arrive on different paths, so the gaps do not isolate inference, transport, and buffering. A physical speaker adds a separate measurement point. [Live audio and captions](https://developers.openai.com/api/docs/guides/live-conversations)

### Evaluation plan and subsequent results

The scenario comparison was carried out in the [Japanese voice trial](voice-trial-2026-11-24/report.md), which includes regular questions, acknowledgments, interruptions, audio samples, and trial data.

1. **Measure Japanese speech with WebRTC statistics.** Add consented human recordings of brief replies, hesitations, prices, and date corrections. Record first sound and substantive audio separately. Track mute commands and last playback audio separately for interruptions. Track round-trip time and packet loss. For average jitter-buffer dwell, divide the interval change in `jitterBufferDelay` by the change in `jitterBufferEmittedCount` when that count increased. Include missed measurements and no-reply cases. [Voice evaluation metrics](https://developers.openai.com/cookbook/examples/audio/voice_agent_evaluation#metrics), [WebRTC statistics](https://www.w3.org/TR/webrtc-stats/#dom-rtcinboundrtpstreamstats-jitterbufferdelay)
2. **Compare Live and Realtime under matched conditions.** Use the same audio, product, device, and connection as far as possible. Alternate the order of `gpt-live-1.1` and `gpt-realtime-2.1-mini` runs, including Realtime `semantic_vad` at `auto` and `high`. Track incorrect responses before a correction and premature interruptions. Live caption and Decisions events differ from Realtime speech and cancellation events. [Realtime mini model](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini), [Realtime VAD](https://developers.openai.com/api/docs/guides/realtime-vad), [interruption and history](https://developers.openai.com/api/docs/guides/realtime-conversations#interruption-and-truncation)
3. **Evaluate acknowledgments, pauses, and corrections separately.** Test “yes” during an explanation and as the answer to a question. Confirm that “wait a moment” yields, a correction replaces the original question, and resuming does not assume the customer heard muted audio. Change one instruction at a time. Record accuracy, early interruptions, no-reply cases, P50, P90, and sample size. The draft plan proposed ten trials per condition and thirty for promising variants. A human-conversation study found modal gaps of 0–200 ms across ten languages, with variation by setting and turn type. [Interruption prompting](https://developers.openai.com/api/docs/guides/live-prompting), [turn-taking study](https://pmc.ncbi.nlm.nih.gov/articles/PMC2705608/)

For price accuracy, try a brief with separate fields for monthly charges, setup charges, tax, conditions, and unknown terms. Add unusual pronunciations. Compare with the same information in prose and track first-sentence accuracy and unnecessary follow-ups. The [trial report](voice-trial-2026-11-24/report.md#product-briefs-and-price-instructions) includes this comparison. [Unclear names, dates, and numbers](https://developers.openai.com/api/docs/guides/live-prompting#unclear-names-dates-and-numbers)

`wake_policy.vad_threshold` applies to initial wake and standby return. `acknowledgement_delay_ms` controls the automatic acknowledgment while a delegated tool runs. WARP targets WebRTC setup. Measure delegated questions separately from ordinary fee questions. [Live session API](https://developers.openai.com/api/reference/resources/live/methods/create), [delegation acknowledgments](https://developers.openai.com/api/docs/guides/live-delegation#suppress-automatic-acknowledgments-while-tools-run), [WebRTC WARP](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp)
