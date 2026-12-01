# Visit-booking implementation record

[日本語](egm_lite_checklist.ja.md) · [README](README.md)

This checklist records the original implementation of the [visit-booking design](egm_lite_alternatives.md). Work began at commit `af2a956` with the existing GPT-Live, Luna, and MaAI flows.

## Implementation

| Work completed | Files |
| --- | --- |
| Brief, plan, progress, and availability UI | [desk.tsx](frontend/components/desk.tsx), [goal-desk.tsx](frontend/components/goal-desk.tsx), [use-desk.ts](frontend/lib/use-desk.ts), [globals.css](frontend/app/globals.css) |
| Transcript, correction, response, and save-result synchronization | [session.mjs](frontend/lib/session.mjs), [goal-flow.mjs](frontend/lib/goal-flow.mjs), [goal-flow.test.mjs](frontend/lib/goal-flow.test.mjs), [session.test.mjs](frontend/lib/session.test.mjs) |
| Goal planning, sales decisions, and voice capabilities | [OpenAI goal planning](internal/openai/goal.go), [goal API](internal/desk/goal.go), [Live session](internal/openai/session.go), [voice instructions](internal/openai/instructions.go), [session API](internal/desk/session.go), [goal tests](internal/desk/goal_test.go) |
| Persistent ledger, consent, concurrent booking, and routes | [Ledger](internal/desk/visits.go), [ledger tests](internal/desk/visits_test.go), [routes](internal/desk/handler.go), [Unix locks](internal/desk/visit_lock_unix.go), [Windows locks](internal/desk/visit_lock_windows.go) |
| Setup and practice instructions | [README](README.md), [user and developer guide](docs/guide.md) |

## Original verification

- [x] Tests covered regular and visit goals, acknowledgments, interruptions, opt-outs, holds, corrections, final consent, successful writes, conflicts, and retries.
- [x] Go tests with the race detector and `go vet` passed. The 77 frontend tests, type check, and production build passed.
- [x] Chrome ran a local text rehearsal and a GPT-Live plus Luna voice rehearsal. The voice rehearsal corrected a fictional name, read back the terms, and marked the booking as confirmed for practice after explicit approval. The confirmation message was sent. Its final audio was unverified.
- [x] An isolated ledger verified live-booking conflicts, saves, retries, and restart persistence.

The voice test fell back from MaAI to audio and transcript signals partway through. Physical home visits, third-party calls, microphone performance, and actual customer conversion were outside this verification. Real materials and actual availability are checked in operation.
