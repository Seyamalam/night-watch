# Night Watch — Pre-Freeze Audit & Fix Checklist (Commit `e51105a`)

> **Temporary team checklist:** Delete this file before the final 10:00 PM commit / 10:05 PM public repo flip.

Audited against `Night_Watch_Problem_Statement.pdf`, `Night_Watch_Rule_Language.pdf`, `Night_Watch_Night_0.json`, and Participant Guidelines.

**Quick status:** Core Cloudflare Workers + per-`session_id` Durable Object isolation and the 49 feature formulas in `src/features.ts` are worth keeping in place, but **4 brand-new regressions** and **10 critical blockers** remain open and will fail hidden nights (including production-only Cloudflare deadlocks that pass locally).

---

## 1. Four Brand-New Regressions (`f46c7f3..e51105a`)

- [ ] **R1 — `UNKNOWN_ACCOUNT` shadowed by `INVALID_FIELD` (`src/engine.ts:140-142` vs `210-214`, `test/adversarial.ts:161-168`)**
  - **Bug:** Lines 140–142 reject any event whose `customer.id` is not in `config.accounts` with `400 INVALID_FIELD` *before* lines 210–214 check `account_id` (`400 UNKNOWN_ACCOUNT`). Any `UNKNOWN_ACCOUNT` test carrying a bogus `(account_id, customer.id)` pair (e.g., `A-999` / `C-999`) returns the wrong error code (`INVALID_FIELD` instead of `UNKNOWN_ACCOUNT`), and non-money events without accounts in `config.accounts` are wrongly rejected (which forced patching `test/sequencing.ts:14`). Also allocates `[...state.accounts.values()]` on every customer event.
  - **Fix:** Remove lines 140–142 (keep `account_id` -> `UNKNOWN_ACCOUNT` check at lines 210–214, and only check ownership if the account exists).

- [ ] **R2 — 32.79 MB buggy video binary + 572-line Python script committed to git**
  - **Files:** `docs/night-watch-motion-reference.mp4` (**32.79 MB**, >99.5% of repo), `docs/night-watch-motion-poster.png` (524 KB), `tools/generate_motion_video.py` (572 lines), `docs/motion-video-voiceover-sheet.md`, `docs/demo-video-script.md`.
  - **Bugs baked into the rendered video frames:**
    - `tools/generate_motion_video.py:359-361`: displays invalid AST operator `"op":"contains"` (real operator is `"contains_any"` with an array).
    - `line 339`: invalid fraud reason `"because large rent risk"`.
    - `line 372`: backwards AI failover chain (`gateway -> workers ai`).
    - `lines 431-432`: wrong test counts (`12 passes` vs 11 in `public-smoke.ts`; `9 scenarios` vs 4 in `sequencing.ts`).
    - `line 476`: renders `"private until 10 PM"` internal copy on the closing slide.
    - `lines 37, 120-128`: Linux-only font path (`/usr/share/fonts/truetype/dejavu`) and a 906.8M-iteration no-op `pass` loop.
  - **Fix:** `git rm` the MP4, PNG, Python script, and internal video scripts, purge `*.mp4` from git history before 10:00 PM, add `*.mp4` to `.gitignore`, and share/upload the final corrected video externally.

- [ ] **R3 — Three-way contradiction on AI failover order across docs and code**
  - `README.md:17-18, 48-49` and `docs/demo-video-script.md:10` say **Vercel AI Gateway first -> Workers AI fallback**.
  - `docs/TEAM_GUIDE.md:96-98` says **Workers AI first -> Vercel AI Gateway fallback**.
  - `src/ai-compiler.ts:260-291` eagerly launches Gateway in parallel on *every* call while awaiting two sequential Workers AI attempts first (wasting Gateway quota/connections and blocking on Workers AI).
  - **Fix:** Pick one sequential failover order in `src/ai-compiler.ts` (do not launch an uncancelled parallel call on every request) and align `README.md` and `docs/TEAM_GUIDE.md` to match.

- [ ] **R4 — `enumAwareLeaf` & `compileRuleAsMissing` corrupt rules (`src/compiler.ts:329-358`, `606-623`)**
  - `enumAwareLeaf` (`lines 333-345`) runs unmasked, unscoped `enumValueFromWords(s)` on `neq`: uppercases quoted case-sensitive strings (`"npsb"` -> `"NPSB"`, violating Rule Language §1.4) and grabs enum words from the subject (`"elderly customer's age band is not equal to 26-35"` -> `value: "ELDERLY"`).
  - `compileRuleAsMissing` (`lines 615-619`) runs unmasked `/missing or null/i` on the entire unparsed condition: any failed compound, negated, or quoted rule containing `"missing or null"` becomes `{ fact: 'unknown.concept', op: 'is_missing', value: null }` — **matching every single money-out event for the rest of the night** and freezing innocent accounts.

---

## 2. Ten Critical 🔴 P0 Blockers (Must Fix Before 10:00 PM)

- [ ] **B1 — Cloudflare Production `Date.now()` Spectre Freeze + Early-Wakeup Gap-Timer Deadlock (`src/engine.ts:636-661`)**
  - **Bug:** In Cloudflare Workers production, Spectre mitigation freezes `Date.now()` until external I/O occurs — across a pure `setTimeout` wait, `Date.now() - this.gapStartedAt` can stay `0 < gapMs`. Even on regular clocks, waking 1 ms early hits `break` (line 660) **without re-arming `gapTimer`**, permanently deadlocking all buffered events until the 8s grader timeout kills them (passes locally, fails in production!). Also `gapTimer` is never cleared when a gap resolves (`lines 636, 642, 657`).
  - **Fix:** Remove `Date.now()` gating entirely. Use an epoch-stamped timer (`gapSeq`, `gapEpoch`, `gapExpired`, `clearGapTimer()`): when the `setTimeout(..., gapMs)` callback fires with matching `gapEpoch`, set `gapExpired = true` and call `scheduleAdvance()`; skip `nextSeq..future-1` immediately when `gapExpired && gapSeq === nextSeq`. Clear `gapTimer` whenever `nextSeq` advances or `pending` empties.

- [ ] **B2 — In-Flight `seq` Duplicate / `PAYLOAD_MISMATCH` Deadlock (`src/engine.ts:589-638`, `388`)**
  - **Bug:** `advanceLoop()` calls `this.pending.delete(this.nextSeq)` (line 625) *before* `await this.state.process(item.payload)` (line 631), while `this.results.set(this.nextSeq, stored)` runs only after (line 633). Any duplicate or conflicting payload arriving during async AI compilation (`SESSION_START` or `RULES_UPDATE`) misses both `results` and `pending`:
    - On `RULES_UPDATE`: re-inserted into `pending`, then orphaned forever after `nextSeq++` (8s timeout hang; never returns `409 PAYLOAD_MISMATCH`).
    - On `SESSION_START`: `this.initialize()` already set `state.started = true` (line 388), so concurrent retries fail with `400 INVALID_FIELD` instead of deduplicating / `409`.
    - Also: `await this.state.process()` has no `try/catch/finally`; any thrown error hangs all waiters forever.
  - **Fix:** Track `inFlight: { seq: number; item: PendingItem } | null`. Check `results` -> `inFlight` -> `pending` in `handle()` before `validate()`. Move `pending -> inFlight` before `await` and clear in `finally` after `results.set` + `nextSeq++`.

- [ ] **B3 — `neq` Returns `true` on Type Mismatch (`src/engine.ts:241-243`)**
  - **Spec (`Rule Language §1.4` WANTED box, p. 5):** *"For every operator except `is_missing`, the leaf is `false` if the fact is missing, `null`, or of a type the operator or value does not accept. This includes `neq` and `not_in`."*
  - **Bug:** `case 'neq'` runs `!compareStrictEqual(value, expected)`, returning **`true`** for `true neq 1`, `7000 neq "7000"`, and `x neq null`.
  - **Fix:** `if (missing || expected === null || typeof value !== typeof expected || typeof value === 'object') return false; return !compareStrictEqual(value, expected);`.

- [ ] **B4 — `ANALYST_VERDICT` Rejects Valid Future `ref_seq` With `400` (`src/engine.ts:190`, `test/adversarial.ts:172-174`)**
  - **Spec (`Problem Statement §10.4`, p. 14):** *"In every other case the verdict has no money effect: the event was not a HOLD, was already resolved, was never processed, was given up, **is still in the future**, or is not a money event."*
  - **Bug:** `event.ref_seq >= event.seq` returns `400 INVALID_FIELD` (stalling `seq`), and `test/adversarial.ts:172-174` encodes this bug.
  - **Fix:** Remove `|| event.ref_seq >= event.seq` from `src/engine.ts:190` and update `test/adversarial.ts:172-174` to expect `200 ACK`.

- [ ] **B5 — Multi-Rule `evaluateRules`: `reason_codes` Duplicates / `"NONE"` Leakage & Decision Precedence (`src/engine.ts:430-436`)**
  - **Bug 1:** `matched.map((r) => r.then.reason || 'NONE')` emits duplicate codes (`["ACCOUNT_TAKEOVER", "ACCOUNT_TAKEOVER"]`) and mixes `"NONE"` with fraud codes (`["NONE", "MULE_ACTIVITY"]`).
  - **Bug 2:** `matched[matched.length - 1]` lets a lower-priority `HOLD` or `APPROVE` rule (`stop: false` on earlier rule) downgrade a higher-priority `DECLINE` and suppress its `FREEZE` action.
  - **Fix:** Deduplicate non-`"NONE"` `reason_codes` in first-seen evaluation order (fallback `['NONE']`), and resolve conflicting matched decisions by severity precedence `DECLINE > HOLD > APPROVE` (allowlist overrides stop evaluation via `stop: true`).

- [ ] **B6 — Silent Miscompilations in `src/compiler.ts` (Bypassing AI Fallback)**
  Because `engine.ts:335` trusts any non-null return from `compileRuleText()`, every false match silently installs a wrong rule and corrupts `facts`:
  1. **Unmasked regexes (`lines 181, 196-235, 360-542`):** Regexes match inside double-quoted literals (e.g., memo `"balance"` -> `account.balance`; memo `"home"` -> `txn.geo_is_home`; memo `"empty list"` -> `[]`; memo `"50 or more"` -> `gte 50`; payee `"Online Shop"` -> `event.entry_mode`). Mask quoted strings before matching fact keywords & operators.
  2. **Negative numbers broken (`lines 199, 201`):** `\b(-?\d+)` strips the minus sign on `"-5 or more"` -> `+5` (`-5` is an explicit §1.7 example). Change `\b(-?\d+)` to `(?<![\w-])(-?\d+)`.
  3. **`tailFeatureNumeric` broken (`lines 251-256`, `419`, `449`):** Fails for `"is at least 2"`, `"is more than 2"`, `"is less than 2"`, `"is no more than 2"`, falling back to the full clause and grabbing `100` (`f.small_card_10m`) or `10000` (`f.dev_big_60m`) as the threshold! Slice strictly after `/\bbefore this (?:event|one)\b/i` (or `/\bin the \d+ minutes?\b/i`).
  4. **Inclusive/exclusive flip & `"total number"` (`lines 400-405, 443`):** `"not counting this"` / `"not including this"` matches `/counting this|including this/` (flipping `f.out_sum_30m` -> `f.out_sum_30m_inc` and `f.payers_60m` -> `f.senders_to_cp_60m`), and `"total number of outgoing payments"` matches `sumLike` before `countLike`! Check negative exclusion first, and exclude `/\b(?:number|count)\b/` from `sumLike`.
  5. **Possessives, word boundaries & stolen undefined features (`lines 413-539`):**
     - `"merchant's category"` / `"merchant's country"` (exact §1.4/§2 wording!) miss lines 495–496 and hit `/merchant/` (line 497) -> `event.merchant.id`. Fix to `/merchant(?:'s)? category/`, `/merchant(?:'s)? country/` (same possessive fix for `payee(?:'s)?` / `beneficiary(?:'s)?`).
     - `/customer/` + `/id/` (`line 539`) has no word boundaries -> matches `"paid"`, `"outside"`, `"identity"`, `"valid"`. Use `/\bcustomer(?:'s)?\s+id\b/`.
     - `/place/` (`line 525`) lacks word boundaries -> matches `"replaced"`. Use `\b(?:geo|city|district|place)\b`.
     - `first paid this payee` (`line 462`) hijacks `"the date this customer first paid this payee"` (`event.counterparty.first_seen`). Require `days` in line 462.
     - `%` misses `/percent|percentage/` (`line 472`) and falls to `avg_monthly_out` (`line 493`).
     - Undefined out-of-table windows (`Rule Language §1.6 item 5`) fall through into `event.success`, `event.agent_id`, `f.card_count_10m`, `f.bills_20m`, `f.cust_amt_60m`. Immediately **`return null` (defer to AI)** if `windowOf(s) !== null` did not match an exact table feature, and guard count features against `sum|total|largest|maximum|biggest`.
  6. **Broken boolean grouping (`lines 49, 544-592`):**
     - `"A or both B and C"` splits `and` before `or` -> `all([any([A, B]), C])`.
     - `"either A or B, and C"` / `"both A and B, or C"` / `"it is not the case that A, and B"` mis-scope trailing clauses.
     - Unanchored empty-list short-circuit (`lines 554-555`) discards sibling branches in compound rules.
     - `scanSplitWord(..., 'or')` (`line 49`) skips logical `or` before `"more than ..."` / `"less than ..."`.
     - `splitCommaList` (`line 560`) shreds `contains_any`/`in` lists inside spoken groups (`"three things: ..."`).
     - `stripOutcome` (`line 160`) strips `"once that matches, don't check any further rules"` but NOT `"once that matches, keep checking the rest"`.
     - **Fast safe rule:** Fail closed (`return null` -> defer to AI) on any mixed/ambiguous grouping, spoken list with embedded quoted/clause commas, or `"the number"`/`"the string"` outside handled leaves!

- [ ] **B7 — Dead `422 COMPILATION_FAILED` (`src/engine.ts:331-347, 389-403`)**
  - **Bug:** `NightState.compile()` never returns `null` (always substitutes `compileRuleAsMissing`), making lines 390–393 and 400 unreachable dead code (contradicting `docs/TEAM_GUIDE.md:61`) and overwriting a working ruleset on a failed `RULES_UPDATE` instead of returning `422` and keeping the previous ruleset (`Rule Language §1.8`).
  - **Fix:** Return `null` from `compile()` when both deterministic and AI compilers fail on a rule so `422` actually fires and preserves the prior ruleset on `RULES_UPDATE`.

- [ ] **B8 — AI Compiler Spectre Timeout Amplification, Quota Burn, Normalization & `nodejs_compat` (`src/ai-compiler.ts`, `wrangler.jsonc:4`, `src/engine.ts:334`)**
  - **Bug 1 (8s timeout breach + Spectre retry amplification):** `6200ms` deadline (`line 259`) + `1500ms` gap > `8s`. Worse, when `withTimeout` rejects via `setTimeout`, frozen `Date.now()` keeps `Date.now() < deadline` true, triggering 2 × 6.2s Workers AI attempts + 3 × 6.2s Gateway attempts!
  - **Bug 2 (Workers AI 10k free neurons/day exhaustion + 6-connection / 50-subrequest limits):** Sends ~1,900-token `LANGUAGE_BRIEF` separately per rule (and compiles `enabled: false` rules at `engine.ts:334`!), burning ~84–370 neurons/rule (~60–115 rules/day cap), while firing uncancelled parallel Gateway fetches (`maxRetries: 2` default in AI SDK).
  - **Bug 3 (`normalizeCondition` & `outcomeFromText`, `lines 120-185`):** `validCondition` runs *before* `normalizeCondition`; `normalizeCondition` uppercases quoted case-sensitive literals and turns `"card payment"` -> `"CARD_PAYMENT"` / `"mfs cash-out"` -> `"MFS_CASH_OUT"` / `"bill payment"` -> `"BILL_PAYMENT"`; `outcomeFromText` unconditionally clobbers valid LLM `reason`/`freeze`/`stop` on paraphrased rules; `depth > 5` (`line 85`) rejects depth-6 leaves under 5-level nesting.
  - **Bug 4 (`wrangler.jsonc:4`):** `compatibility_date: "2025-12-01"` lacks `"compatibility_flags": ["nodejs_compat"]` for `ai@^7.1.4`. *(Note: `instructions:` at line 222 IS valid in `ai@^7.1.4` — keep it.)*
  - **Fix:** Skip `enabled === false` rules; batch all uncompiled enabled rules in one ruleset into **1** AI call; replace `Date.now() < deadline` with a single `AbortController` (`<= 4500ms`, `maxRetries: 0`, `temperature: 0`, clear timers in `finally`); run failover sequentially (no leaked parallel socket); normalize before validating using the exact `eventTypeValue` map without uppercasing quoted literals; trust LLM `then`/`stop` unless missing/invalid; raise depth limit to `10`; add `"compatibility_flags": ["nodejs_compat"]` to `wrangler.jsonc`.

- [ ] **B9 — DO Monolithic 3× Snapshot Write Storm + `catch (_) {}` + O(N²) CPU Hotspots (`src/worker.ts:7-75`, `src/engine.ts:485-486, 538-542`, `src/features.ts:26-102`)**
  - **Bug 1:** Every event payload is stored **3×** (`results`, `history`, dead `processed.payload`) in a single `'snapshot'` key, rewritten **30× concurrently** on a 30-request rush (and even on read-only duplicates!), risking torn overwrites and Workers Free **10ms CPU limit (`Error 1102`)**; `givenUp` is not persisted if the post-gap event returns `400`; `catch (_) {}` (`worker.ts:61, 71`) silently boots an empty session on storage read error.
  - **Bug 2:** `processMoney()` computes every feature **twice** (`ruleFacts` then `evaluateRules`); `timedCandidates` scans forward calling `Date.parse()` twice per event; `validateSequencedEvent` scans full history on every customer event (`O(N²)`).
  - **Fix:** Delete unused fields from `processed` (keep only `{ type, counterparty }`); persist incrementally using `this.ctx.storage.sql` (`transactionSync` — already enabled by `new_sqlite_classes` in `wrangler.jsonc:20`) from inside `advanceLoop()` once per drain batch (and on `givenUp` updates), zero writes on duplicate replays, remove silent `catch (_) {}`; pass a per-event fact `Map` from `ruleFacts` into `evaluateRules`; cache `historyTs: number[]` + `customerProfiles` Map and scan `history` backwards stopping at `tsMs < cutoffMs`.

- [ ] **B10 — Broken `npm test` Path & Severe Test Blind Spots (`test/replay.ts:5`, `test/public-replay.ts:5`)**
  - **Bug:** Both replay scripts hardcode `/tmp/bytecity-pack/extracted/problem_set/Night_Watch_Night_0.json`, crashing `npm test` immediately on Windows/macOS/fresh clones before any other suite runs (contradicting `README.md` & `TEAM_GUIDE.md`). Also `if (done.has(d.event.seq)) continue;` (`replay.ts:36`, `public-replay.ts:47`) skips duplicate deliveries in replay packs.
  - **Coverage gaps:** **34/49 features**, **Isolation (0 tests, 6 marks)**, **`worker.ts`/DO (0 tests)**, **`ai-compiler.ts` (0 tests)**, **`MALFORMED_JSON`/`MISSING_FIELD`/`UNKNOWN_SESSION`/`422` (0 tests)**, `neq` type mismatches, multi-rule `stop: false`, Bangla NFC, and post-`RULES_UPDATE` money duplicates are completely untested.
  - **Fix:** Support `process.env.NIGHT0_PATH || process.argv[2]` with a clean relative fallback, make `npm test` self-contained, and add regression tests across all 9 scoring dimensions.

---

## 3. Additional Spec Edge Cases (🟡 Major)

- [ ] **JSON float integers (`100.0`, `2.0`) accepted as integers (`src/worker.ts:84, 100`, `src/engine.ts:42-44`):** `c.req.json()` parses `100.0` as JS `100` (`Number.isInteger(100) === true`), missing `400 INVALID_FIELD` (§8.4). Read `c.req.text()`, check numeric tokens on integer fields (or use `JSON.parse` `ctx.source` reviver where available), and forward raw text to the DO (also avoiding double `JSON.stringify`/`JSON.parse`).
- [ ] **`getPath()` allows array indexing & prototype properties (`src/util.ts:33`):** Rule Language §1.5 says *"Array elements cannot be addressed."* Change line 33 to `if (!isObject(cur) || !Object.hasOwn(cur, part)) return undefined;`.
- [ ] **`txn.geo_is_home` leaks extra unlisted `geo` on `CARD_TXN`/`BILL_PAY` (`src/features.ts:232`):** Gate on `(event.type === 'TRANSFER' || event.type === 'MFS_CASHOUT')` (§7.2, §2).
- [ ] **Large-integer overflow in `txn.amount_pct_of_monthly_avg` (`src/features.ts:236`):** Use `BigInt`: `Number((BigInt(event.amount) * 100n) / BigInt(Math.max(1, event.customer?.avg_monthly_out ?? 0)))`.
- [ ] **Spec-exceeding `400` rejections (`src/engine.ts:125, 150, 202-208, 217`):** `§8.4` does not list `ts` outside `[night_start, night_end]`, `INTERNAL` self-transfer, `received_at < ts` (`§7.2`: *"No rule and no pipeline step uses it"*), or `first_seen > event.ts` as `INVALID_FIELD`. Review and relax `[night_start, night_end]` and self-transfer so valid edge-case nights are not rejected.
- [ ] **Unvalidated `rules` object crashes `advanceLoop()` (`src/engine.ts:114, 193`):** Validate `rules.default` and `rules.rules[]` fields (`id`, `priority`, `enabled`, `text`) so malformed rulesets cannot throw uncaught `TypeError`s.
- [ ] **Empty `session_id: ""` (`src/worker.ts:92`):** Reject empty string as `400 INVALID_FIELD`.
- [ ] **Non-schema `device_id` in `test/features.ts:18`:** `cash()` helper attaches `device_id` to `MFS_CASHOUT`, which §7.3 does not carry.

---

## 4. Repo Bloat, Packaging & 10:05 PM Public-Flip Hygiene

- [ ] **Remove organizer PDFs before going public at 10:05 PM:** `git rm -r docs/problem-pack` (and purge `docs/problem-pack/*.pdf` + `*.mp4` from git history so they don't remain in public commits); delete `## Problem documents` in `README.md:58-60`; add `docs/problem-pack/`, `*.pdf`, `*.mp4` to `.gitignore`.
- [ ] **Clean `package.json`:** Move `wrangler` from `dependencies` (`line 15`) to `devDependencies`; remove unused `@hono/cli` (`line 19`).
- [ ] **Remove dead code:** Unused exports `compileRuleset` (`src/compiler.ts:625`), `compilerInternals` (`src/compiler.ts:643`), `compileRulesetWithAI` (`src/ai-compiler.ts:295`), `clone` (`src/util.ts:26` — deduplicate with `cloneJson`), `MONEY_TYPES` (`src/features.ts:5` — use it in `src/engine.ts`), and unused import `parseTs` (`src/features.ts:1`).
- [ ] **Update `README.md`:** Document `wrangler secret put AI_GATEWAY_API_KEY`, align failover order with code, remove links to deleted video/problem-pack files, and list **all** AI coding assistants used before 10:00 PM.
- [ ] **Keep `wrangler.jsonc` DO class/migration intact** and check whether the Cloudflare account is on Workers Paid (recommended for 30s CPU + metered Workers AI) vs Free (10 ms CPU / 10k neurons/day).

---

## 5. Mandatory Live Production Smoke Checks (Before 9:45 PM Freeze)

Run against `https://night-watch-byte-city.venue-mind.workers.dev` after final `npm run deploy`:

1. `GET /health` -> `200 {"status":"ok"}`.
2. Full Night 0 replay (`test/public-replay.ts`) -> exact field-by-field pass.
3. **Real dropped-event gap test (`seq 1` -> `seq 3` with `gap_timeout_ms: 1500` -> late `seq 2` after 4s):** proves production Cloudflare Spectre `Date.now()` freeze does **not** deadlock and returns `200` on `seq 3` (~1.5s) and `409 STALE_SEQ` on late `seq 2`.
4. **30-request reverse-order rush burst** -> exact sequential balances, zero 500s / Error 1102 CPU timeouts.
5. **AI-compiled rule + concurrent duplicate `RULES_UPDATE`** -> compiles under 5s, duplicate coalesces cleanly, no hang.
6. **Spec checks:** `neq` type mismatch (`false`), future `ANALYST_VERDICT` (`200 ACK`), `100.0` float (`400 INVALID_FIELD`), `UNKNOWN_ACCOUNT` with unknown customer (`400 UNKNOWN_ACCOUNT`), multi-rule `stop: false` (`reason_codes` deduplicated, no `"NONE"` leakage), two concurrent sessions with same `account_id` (zero bleed).
7. **After 10:00 PM:** zero commits, zero redeploys; flip GitHub repo from private to public by **10:05 PM**; keep service live and unchanged until **14 Dec 10:00 PM**.
