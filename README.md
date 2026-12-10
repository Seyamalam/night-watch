# Night Watch

Byte City AI Hackathon — Mission 01 preliminary submission.

Night Watch is a stateful HTTP fraud-rule engine exposing:

- `GET /health`
- `POST /decide`

## Stack

- TypeScript
- Hono v5 HTTP framework
- Cloudflare Workers
- Cloudflare Durable Objects for strongly consistent per-session ordering and state
- Durable Object storage snapshots so night state survives object eviction
- Vercel AI SDK and Vercel AI Gateway for constrained free-model rule compilation fallback
- Cloudflare Workers AI as an additional rule-compilation fallback
- No external database: each night is isolated inside its own Durable Object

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
- Vercel AI SDK / AI Gateway, using only zero-cost models in a failover chain: `reflection/beam-contributor`, `subquadratic/subq-savant-1.4`, and `recursive/flint-v1.1`.
- Cloudflare Workers AI model `@cf/meta/llama-3.3-70b-instruct-fp8-fast` as fallback compilation capacity.

## Explanation assets

- Silent motion reference: `docs/night-watch-motion-reference.mp4`
- Voiceover timing sheet: `docs/motion-video-voiceover-sheet.md`
- Concise script: `docs/demo-video-script.md`
- Poster frame: `docs/night-watch-motion-poster.png`

## Problem documents

Official problem-pack files are in `docs/problem-pack/` for the team's private reference during the round.
