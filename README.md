# Night Watch

Byte City AI Hackathon — Mission 01 preliminary submission.

Night Watch is a stateful HTTP fraud-rule engine exposing:

- `GET /health`
- `POST /decide`

## Stack

- TypeScript
- Cloudflare Workers
- Cloudflare Durable Objects for strongly consistent per-session ordering and state
- No database: each night is isolated inside its own Durable Object

## Setup

```bash
npm install
npm run typecheck
npm test
npm run dev
```

## Deployment

```bash
npx wrangler deploy
```

Current deployment: `https://night-watch-byte-city.venue-mind.workers.dev`

## Design notes

- One Durable Object per `session_id`, preserving isolation and ordering under concurrent bursts.
- Events are processed in `seq` order, with duplicate replay, payload-mismatch detection, out-of-order buffering, gap timeout handling, and stale-sequence errors.
- The bank ledger tracks opening balances, credits, final debits, reserved holds, freezes, analyst verdicts, hold capacity, internal transfers, and confirmed-fraud payees.
- The spoken rule compiler translates the constrained English rule language into exact condition trees and evaluates them using the official keyword/feature table.

## AI tools used

- Devin (Cognition AI coding assistant) for implementation, debugging, testing, and deployment assistance.

## Problem documents

Official problem-pack files are in `docs/problem-pack/` for the team's private reference during the round.
