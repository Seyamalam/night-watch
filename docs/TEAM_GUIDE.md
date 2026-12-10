# Night Watch team guide

This guide explains what the service does, how the code is organized, and how teammates can test or explain it.

## What we built

Night Watch is a stateful fraud-decision HTTP API. The grader calls only:

- `GET /health` → returns `{"status":"ok"}`
- `POST /decide` → accepts every event type and returns the exact decision/error JSON

Public base URL:

```text
https://night-watch-byte-city.venue-mind.workers.dev
```

## High-level architecture

```text
grader
  → Cloudflare Worker (Hono v5 routes)
    → Durable Object selected by session_id
      → SessionCoordinator: sequencing/idempotency
        → NightState: validation, rules, ledger, consequences
```

The important design choice is **one Durable Object per `session_id`**. That gives each night isolated, strongly consistent state even when many requests arrive at once. Separate nights can still run in parallel.

Durable Object storage snapshots are written after accepted events. If Cloudflare evicts an idle object, the night can restore its balances, history, decisions, holds, frozen accounts, and sequence position.

## Main files

| File | Responsibility |
|---|---|
| `src/worker.ts` | Hono routes, `/health`, `/decide`, Durable Object persistence |
| `src/engine.ts` | validation, sequencing, idempotency, rule evaluation, money pipeline |
| `src/features.ts` | exact built-in facts and feature-table calculations |
| `src/compiler.ts` | deterministic compiler for standard spoken rule wording |
| `src/ai-compiler.ts` | AI-assisted compiler for free paraphrases, validation and failover |
| `src/util.ts` | JSON helpers, deep equality, timestamps, response helpers |
| `test/replay.ts` | exact local Night 0 practice replay |
| `test/public-replay.ts` | exact replay against the deployed HTTPS service |
| `test/public-smoke.ts` | deployed health, ledger, duplicate, mismatch, reverse-order checks |
| `test/adversarial.ts` | validation, verdicts, freezes, holds, internal transfers, rules updates |
| `test/sequencing.ts` | out-of-order buffering, gap timeout, stale seq, invalid replacement |
| `test/features.ts` | feature windows, inclusion rules, distinct keys, built-ins |
| `test/rush.ts` | 30-request reverse-order ledger rush |
| `test/compiler.ts` | compiler regression cases |

## Event ordering and idempotency

Events must be applied in `seq` order.

1. Exact duplicates return the stored first response exactly.
2. Same `seq` with a different payload returns `409 {"error":"PAYLOAD_MISMATCH"}`.
3. Future events are buffered if an earlier sequence is missing.
4. Missing slots are given up after `config.gap_timeout_ms`.
5. A dropped event arriving after that returns `409 {"error":"STALE_SEQ"}`.
6. Invalid `400` events do not consume their sequence, do not change state, and are not stored.
7. `422` compilation responses do consume the sequence and are stored.

The coordinator, not individual request arrival order, decides application order. This is what protects the ledger during rush-hour bursts.

## Money pipeline

For money-out events (`TRANSFER`, `MFS_CASHOUT`, `CARD_TXN`, `BILL_PAY`):

1. Money-in types are credited immediately and approved.
2. Frozen source accounts decline with `ACCOUNT_FROZEN`.
3. Insufficient available balance declines with `INSUFFICIENT_FUNDS`.
4. The live ruleset is evaluated in priority order.
5. Exceeded hourly hold capacity turns `HOLD` into `APPROVE` with `HOLD_CAPACITY_EXCEEDED`.
6. Matching decline-freeze rules emit the freeze action and freeze the account.
7. Ledger effects are applied and `balance_after` is returned.

Available balance is:

```text
opening balance + credits - final debits - reserved holds
```

Important consequences:

- `HOLD` reserves funds but does not finally debit them.
- `FRAUD` verdict releases the reservation.
- `LEGIT` verdict captures it.
- An approved `INTERNAL` transfer credits the receiver immediately.
- A held `INTERNAL` transfer credits the receiver only after `LEGIT`.
- A `FRAUD` verdict on a transfer marks its payee as confirmed fraud for later transfers.

## Rule compilation

Rules arrive as constrained English, not JSON conditions. Compilation has three layers:

1. `src/compiler.ts` handles common standard wording deterministically and quickly.
2. Cloudflare Workers AI handles paraphrases.
3. Vercel AI SDK Gateway cycles only free models as another fallback.

If a phrase is not defined by the official keyword table, it is treated as a missing fact instead of inventing a feature. Missing/null facts make comparisons false except `is_missing`; a surrounding `not` can flip that result, exactly as the specification requires.

The compiler output is validated before use. Outcome details are extracted from the English text: decision, fraud reason, freeze flag, and stop flag.

## Facts and features

`src/features.ts` implements the official keyword table:

- correct event-type filters
- correct shared keys: account, customer, card, device, payee
- inclusive time windows
- correct inclusion/exclusion of the current event
- `0` versus missing values
- distinct-value counting
- latest-event facts and whole-minute differences
- strict JSON type comparisons

Every response reaching the rule engine includes every enabled live rule's feature/built-in fact values. `event.*` fields are evaluated but not echoed in `facts`, as required.

## How to run locally

```bash
npm install
npm run typecheck
npm test
```

`npm test` runs the practice replay plus compiler, adversarial, sequencing, feature, and rush suites.

Run individual suites:

```bash
npx tsx test/replay.ts
npx tsx test/compiler.ts
npx tsx test/adversarial.ts
npx tsx test/sequencing.ts
npx tsx test/features.ts
npx tsx test/rush.ts
```

## How to test the deployed service

Health:

```bash
curl https://night-watch-byte-city.venue-mind.workers.dev/health
```

Expected:

```json
{"status":"ok"}
```

Practice replay against production:

```bash
npx tsx test/public-replay.ts
```

Deployment smoke test:

```bash
npx tsx test/public-smoke.ts
```

The smoke test creates fresh random session ids, so it does not interfere with old sessions.

## How to deploy

Only deploy before the hackathon freeze deadline:

```bash
npm run deploy
```

The Wrangler configuration is in `wrangler.jsonc`. `AI_GATEWAY_API_KEY` is stored as a Cloudflare Worker secret and must never be committed.

## How teammates should explain it

A short explanation can follow this order:

1. The grader tests HTTP behavior, not a UI.
2. Each night is isolated in one Durable Object.
3. The coordinator restores sequence order before applying events.
4. The ledger tracks credits, debits, reserved holds, freezes, capacity, verdicts, and internal transfers.
5. English rules compile into exact condition trees.
6. Features are calculated from valid processed history in sequence order.
7. The practice replay and adversarial suites verify the behavior end to end.

`docs/demo-video-script.md` has a concise spoken version for the teammate recording the final video.

## Motion video reference

- Silent motion reference: `docs/night-watch-motion-reference.mp4`
- Voiceover timing sheet: `docs/motion-video-voiceover-sheet.md`
- Poster/thumbnail frame: `docs/night-watch-motion-poster.png`
- Generator source: `tools/generate_motion_video.py`

The teammate recording the final explanation can use the motion reference as the visual layer and record their own voiceover over it.

## Freeze rules

After 10:00 PM:

- no commits
- no redeploys
- keep the service live and unchanged
- make the repository public by 10:05 PM
