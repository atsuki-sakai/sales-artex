# Japanese sales calls: price answers and interruptions

[日本語](report.ja.md) · [README](../../README.md)

The November 24, 2026 trial led the desk to keep GPT-Live and ask it to give a requested price once in a single sentence. When a customer interrupted the greeting, the median time to the last greeting audio was 0.15 seconds with Live, 0.45 with Realtime auto, and 0.41 with Realtime high. Live also handled the acknowledgment and pause probes as intended. With the concise price instruction, all six known-price trials gave just the requested amount in one sentence.

The trial used synthetic Japanese audio in 81 real API calls. It included 48 calls in the main model comparison, 24 known-price calls with different Live instructions or product briefs, three calls with an unknown price, and six acknowledgment or pause probes. **Baseline Live** means the version before the concise price instruction.

## How long it took to hear the reply and the price

Each condition heard the Japanese question “What is the monthly fee for this software?” ten times. The expected answer was ¥1,000 including tax. Both timings start at the end of the question.

| Condition | First audio P50 | First audio P90 | Price onset P50 (sample) | Price onset P90 | Included the unrequested setup fee¹ |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline Live | 1.45 s | 1.64 s | 3.23 s (9/10) | 3.87 s | 0/10 |
| Realtime auto | 2.02 s | 2.25 s | 4.15 s (10/10) | 4.92 s | 6/10 |
| Realtime high | 1.79 s | 1.89 s | 3.59 s (9/10) | 4.43 s | 6/10 |

¹ The ¥3,000 setup fee was valid. This column uses API captions to show whether the assistant kept the answer to the monthly fee. Longer replies may have been cut short in playback when the trial ended.

In all 48 main comparison calls, the first amount in the answer captions matched the question. On the standard question, the median time from the end of input to Realtime's speech-end event reaching the browser was 1.10 seconds for auto and 1.06 for high. The underlying difference was about 47 ms, including transport time. Median WebRTC round-trip times were 0.11 seconds for Live and 0.19 seconds for both Realtime modes. These figures describe the specific model, voice, and connection used for each configuration.

## Corrections and interruptions

For the correction scenario, the customer asked “Um, the monthly fee … actually, how much is the setup fee?” with an approximately 0.5-second pause in mid-question. During the greeting, the customer said “Please wait. Just tell me the monthly fee.” The table reports medians from three calls per scenario and condition.

| Condition | Correction end to first audio | Correction end to ¥3,000 onset (sample) | Last greeting audio² | Interruption question end to first audio | Interruption question end to ¥1,000 onset (sample) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline Live | 1.48 s | 2.86 s (2/3) | 0.15 s | 1.33 s | 2.89 s (3/3) |
| Realtime auto | 1.85 s | 4.02 s (3/3) | 0.45 s | 1.85 s | 3.56 s (2/3) |
| Realtime high | 2.22 s | 3.83 s (3/3) | 0.41 s | 1.78 s | 3.68 s (3/3) |

² Time from the start of the interruption to the last audible part of the original greeting. In one call the greeting ended after 0.14 seconds, followed by a short acknowledgment about three seconds later and then the answer. The CSV records the last time of any AI audio separately. [Live interruption sample](audio/live-barge.wav)

The assistant stayed silent through all nine mid-question pauses. All three conditions eventually answered with the ¥3,000 setup fee.

## Acknowledgments and requests to pause

The customer asked for three features in order. While the assistant was introducing or explaining the first one, the test inserted a short utterance. Each table cell represents one call.

| Inserted utterance | Baseline Live | Realtime auto | Realtime high |
| --- | --- | --- | --- |
| “Yes” | Kept explaining the features in order. | Canceled the original reply and restarted the explanation. | Canceled the original reply and restarted the explanation. |
| “Please wait” | Gave a short acknowledgment. The last sound was 1.67 seconds after the request ended, followed by about 10 seconds of silence. | Stopped the original reply, then explained the items again. The last sound was 10.06 seconds after the request ended. | Stopped the original reply, then talked about being ready and about the next question. The last sound was 10.56 seconds after the request ended. |

A pause request tested both stopping the existing reply and leaving room for the customer to speak. [Live acknowledgment](audio/live-ack.wav), [Live pause request](audio/live-stop.wav), [Realtime auto pause request](audio/auto-stop.wav)

## Product briefs and price instructions

Each condition used three standard questions and three corrections. The first three conditions ran in sets of three calls during the same time window, separate from the main comparison. The concise instruction ran sequentially in a different time window.

The prose brief gave the tax-inclusive monthly fee of ¥1,000, the tax-inclusive setup fee of ¥3,000, and the ability to create quotes from a product list. The structured brief put the same information on four lines for product, monthly fee, setup fee, and feature. The amount-first instruction asked the assistant to start with the requested amount and currency, then give the tax status and conditions. The concise instruction asked it to say the requested amount and tax status once in one sentence, wait for the customer, and stick to what the brief supports when the amount is missing.

| Live condition | Standard first audio | Standard price onset (sample) | Correction first audio | Correction price onset (sample) |
| --- | ---: | ---: | ---: | ---: |
| Baseline instruction, prose brief | 1.34 s | 2.69 s (2/3) | 1.52 s | 2.90 s (3/3) |
| Baseline instruction, structured brief | 1.49 s | 3.36 s (3/3) | 1.54 s | 3.29 s (3/3) |
| Amount-first instruction, prose brief | 1.27 s | 1.44 s (3/3) | 1.28 s | 1.76 s (3/3) |
| Concise instruction, prose brief (different time window) | 1.30 s | 2.85 s (2/3) | 1.27 s | 3.29 s (3/3) |

- With the structured brief, all 6/6 replies gave only the requested price in one sentence. The baseline prose brief included an extra price in 1/6 replies.
- With the amount-first instruction, the assistant repeated the requested amount in 3/3 standard questions and 1/3 corrections. It also mentioned the setup fee in 2/3 standard questions. An example was “One thousand yen. The monthly fee is one thousand yen including tax.”
- With the concise instruction, 6/6 replies gave the requested price once and ended there. The median first audio was 1.30 seconds for the standard question and 1.27 seconds after a correction. The instruction was chosen for brevity. Three calls per scenario in a different time window leave its effect on response time uncertain.
- A separate brief listed a custom quote for the monthly fee and ¥3,000 including tax for setup. In one trial each, the baseline, amount-first, and concise instructions all gave the right answer and then added the unrequested setup fee.

## Measurement method

The tests connected Chrome on the same Mac to OpenAI's APIs over WebRTC on November 24, 2026. The main comparison ran one call at a time and rotated the order of conditions. Live used the desk's start button. Realtime used a comparison page. All calls used the same synthetic Japanese audio and the same fictional quoting software. Each call started a fresh session. The test covered browser audio tracks. It used neither a physical microphone nor a speaker.

| Condition | Voice and conversation control |
| --- | --- |
| Baseline Live | `gpt-live-1.1`, `harema`, the desk's interruption detection, and conversation-control Decisions. |
| Realtime auto | `gpt-realtime-2.1-mini`, `marin`, `semantic_vad` with `eagerness: auto`, automatic responses, and interruption enabled. |
| Realtime high | The same Realtime setup with `eagerness: high`. |

The sales instructions, product information, and greeting instructions matched across conditions. Realtime used default inference settings. The Live/Realtime comparison included differences in the model, voice, endpoint, and interruption handling. Only the eagerness setting changed between auto and high. [Realtime VAD](https://developers.openai.com/api/docs/guides/realtime-vad), [Realtime model](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini)

**First audio** runs from the end of the synthetic utterance to the first detectable sound in the browser's playback track. **Price onset** runs from the same point to the start of the correct spoken price. The test recorded the playback track at 16 kHz and estimated the price boundaries with Japanese ASR. It matched independent audio transcriptions against the API captions and retained trials that met the amount-order, confidence, and timing checks. The analysis used Vosk Japanese word timestamps and local Whisper transcripts with no prompt containing the expected amount. Caption receipt times were recorded separately. Speaker hardware and speech boundary estimates can affect timing at a listener's ear.

P50 is the median. P90 is the value at rank `ceil(0.90 × n)` in ascending order. The smaller supplemental tests report medians and individual behavior. The brief and instruction comparisons and the acknowledgment and pause probes were separate from the main comparison.

Independent audio transcription verified the first amount in 70 of 72 known-price recordings. Of those, 66 met the onset-time criteria. The six omitted from onset statistics comprise two recordings whose first amount could not be confirmed and four whose amount was confirmed but whose onset failed the timing checks. See the per-trial CSV for details.

A study of natural conversation in ten languages found a modal gap of 0–0.2 seconds between question and answer. The study is a reference point for perceived timing. These synthetic trials did not measure naturalness with human speech or delays between physical speakers and listeners. [Turn-taking study](https://pmc.ncbi.nlm.nih.gov/articles/PMC2705608/)

## Audio and trial data

The standard-question clips are the trials closest to median first-audio time for each condition. Each clip aligns the same customer input with the AI playback track on the measurement timeline. Recording stopped after the price answer, so a longer response may end partway through the clip.

- [Baseline Live](audio/live.wav), [Realtime auto](audio/auto.wav), [Realtime high](audio/high.wav)
- [Live with amount first](audio/pricefirst-live.wav), [Live with the concise price instruction](audio/concise-live.wav)
- [Known-price trials (CSV)](trials.csv), [Acknowledgment, pause, and unknown-price probes (CSV)](probes.csv)

CSV times are in milliseconds. Reply timing starts at the end of customer speech. Greeting stop time starts at the beginning of the customer's interruption. `first_audio_ms` records first playback audio, `first_amount_audio_ms` records price onset, and `last_old_greeting_audio_ms` records the last sound from the greeting. `other_price_in_caption` indicates whether the captions included an unrequested price. If price onset is blank, `alignment` records the reason. The data uses fictional conversations.
