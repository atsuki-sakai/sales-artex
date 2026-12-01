# Home-visit appointment design

[日本語](egm_lite_alternatives.ja.md) · [README](README.md)

This is the original design record for the visit-booking feature. For current steps, see the [user guide](docs/guide.md#accept-real-visit-bookings).

Luna breaks the goal into steps and chooses the next move based on what the customer says. A visit counts as booked once the customer explicitly agrees to the readback and the desk saves the reservation against a time registered by a representative.

## Prepare the conversation

For the water purifier scenario, set a goal such as “Confirm one home visit to explain the premium water purifier.” Enter the merchant and representative names, product materials, service area, visit purpose, duration, fee, and actual representative availability. The product materials can include approved base prices, installation charges, and replacement costs. The design assumes a Japanese-language browser call for customers in Japan.

Luna proposes a purpose, evidence of completion, and one next question for each step. The operator can review the order and missing information before the conversation. The AI can adjust the order of product questions. Disclosure of the sales purpose, an end to solicitation after refusal, and the confirmation requirements apply to every visit. Other goals use their own plan, and slot operations apply to visit-booking goals.

| Step | Assistant action | Evidence to proceed |
| --- | --- | --- |
| 1. Introduce the merchant and purpose | Name the merchant, disclose that the representative is AI, explain the sales and visit purpose, and ask permission to speak. | The customer agrees to continue after hearing the purpose. |
| 2. Learn what matters | Ask what matters most when choosing a water purifier, or use the installation or replacement question the customer already raised. | The customer states a concern or requests a visit. |
| 3. Answer questions | Use registered materials to answer questions about price, replacement, or installation. Leave unknown costs or performance figures unconfirmed. | The assistant answers, then waits for the customer. |
| 4. Ask whether they want a visit | Describe what the visit can cover, how long it takes, and what it costs. Ask if the customer wants a home demonstration. | The customer asks for a visit for that purpose. |
| 5. Arrange the time and place | Check the service area, offer suitable registered slots, and collect the address and addressee. | A valid time and place are available. |
| 6. Confirm | Read back the purpose, date, time, place, duration, and fee. Ask for permission to book. | The customer explicitly agrees to the current terms and the ledger save succeeds. |

## Respond when the conversation changes

| Customer response | Next action |
| --- | --- |
| “Yes” during an explanation | Keep explaining and retain the same step and booking state. |
| “Yes, but how much is the filter?” | Yield and answer the filter question before returning to the visit. |
| “Please come explain it. Saturday morning works.” | Use the interest already expressed. Share the sales purpose and visit terms, then check Saturday availability. |
| “Wait, I can't do the morning” during the readback | Stop playback, take the correction, invalidate the morning offer, and ask about afternoon availability. |
| “I'll ask my family” or “I don't need a visit” | Put the first on hold and discuss follow-up if the customer requests it. Treat the second as a refusal and stop offering visits. |
| “Yes, please” after the final readback | Bind the approval to the latest terms. If a correction follows, ask for confirmation again. |

The desk shows the current step, supporting customer words, next question, and booking state. It carries verified details forward as priorities change.

## Responsibilities

- **GPT-Live and MaAI:** Handle listening, speech, and turn-taking. MaAI's timing signal helps determine when to yield. Customer speech supplies the evidence of interest and explicit approval.
- **Luna:** Plans before the call and updates the step for meaningful questions, corrections, refusals, or scheduling requests. Short acknowledgments leave the plan in place. Utterance IDs and revisions keep a stale result from overriding a correction. If an answer and progress update need the same information, they can share one inference call.
- **Go booking handler:** Manages availability and bookings in a persistent local ledger. It checks the approved terms and saves the reservation against an available slot in one operation. Repeated delivery or retries map to the same booking. A conflict returns the call to scheduling. If the save outcome is unclear, the desk checks for a receipt before reporting a result. The assistant announces confirmation after successful saving. A withdrawal before confirmation returns the request to hold or refusal.
- **Sales operator:** Uses the local ledger as the booking record for this implementation. If a different calendar is authoritative in deployment, tell the customer the requested time was received until that calendar can reserve it. Rehearsals use fictional availability.

The disclosure and refusal requirements drew on Japan's Consumer Affairs Agency guidance about identifying the merchant, solicitation purpose, and type of product, and stopping solicitation after a clear refusal. [Consumer Affairs Agency guidance](https://www.no-trouble.caa.go.jp/what/doortodoorsales/)

## Acceptance cases

- **Successful booking:** The assistant answers an interruption about price, the customer chooses a real slot, and the customer agrees to the readback. The ledger, screen, and spoken confirmation show the same time. The booking remains visible after reload.
- **No premature booking:** An acknowledgment during a product explanation, an uncertain response to a suggested date, or a correction during readback leaves the booking count unchanged. After a refusal, late inference does not restart the offer.
- **Failures and conflicts:** Two simultaneous attempts on one slot produce one booking. A failed save produces zero spoken confirmations. Retries of the same approval produce zero duplicate bookings.
- **Conversation quality and cost:** Compare the same recordings with the prior voice setup. Track false stops, time from interruption to stop, time to start an answer, repeated questions, and Luna calls. Count confirmed and erroneous bookings separately.

## Alternatives considered

| Approach | Benefit | Tradeoff |
| --- | --- | --- |
| **Chosen: Luna guides the flow and the desk books a registered slot** | Matches varied goals and follows the conversation. Explicit consent becomes an actionable booking in the ledger. | Operators maintain local availability and act on confirmed visits. |
| Live and Luna gather preferred times for later confirmation | Uses the existing conversation flow for a quick trial. | The call records a preference. Staff check availability and follow up. |
| Confirm directly in a representative's calendar | Keeps appointments and availability in one calendar. | Requires choosing a calendar, managing permissions and availability, and reconciling write results. |

Before the booking feature, the desk accepted free-form goals and captured a requested time as unconfirmed. This design added ledger results to the conversation and progress display for booking-enabled sessions. [Goal input](frontend/components/desk.tsx), [voice policy](internal/openai/instructions.go), [progress tests](frontend/lib/strategy.test.mjs)
