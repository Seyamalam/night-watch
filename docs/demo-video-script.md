# Night Watch demo video script (60–90 seconds)

1. **Introduction (10s)**
   - “Night Watch is a stateful fraud-decision API. The hard part is not just HTTP: events arrive duplicated, out of order, and sometimes never, while every decision changes real account balances.”

2. **Architecture (20s)**
   - “We use TypeScript, Hono v5, and Cloudflare Workers. Every `session_id` is routed to its own Durable Object, so nights are isolated and requests for one night are serialized. The coordinator buffers future sequence numbers, replays exact duplicates, detects payload mismatches, waits only for the configured gap timeout, and then marks missing slots stale. Durable Object storage snapshots protect the night if the object is evicted.”

3. **Rules and facts (25s)**
   - “Each English rule is compiled into a strict JSON condition tree. A deterministic compiler handles the standard desk wording first. For free paraphrases, we use the Vercel AI SDK Gateway with only free models in failover order, backed up by Cloudflare Workers AI. The evaluator implements exact operators, missing-fact semantics, built-ins, and the full feature table, so new rules can read all earlier night history immediately after a rules update.”

4. **Money pipeline (20s)**
   - “Money-in always credits. Money-out checks freeze status, available funds, rules, hourly analyst capacity, freeze actions, and then applies the ledger effect. Holds reserve funds; FRAUD releases them and LEGIT captures them, including internal-transfer receiver credit. Fraud verdicts also mark the payee for later transfers.”

5. **Verification (10s)**
   - “The complete Night 0 practice replay passes exactly against the public deployment, and our regression suites cover features, validation, verdicts, concurrency, reverse-order rushes, gaps, duplicates, and stale events.”

End with the deployed base URL on screen:
`https://night-watch-byte-city.venue-mind.workers.dev`
