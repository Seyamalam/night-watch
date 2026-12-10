# Night Watch motion video voiceover sheet

Use `docs/night-watch-motion-reference.mp4` as the silent visual reference. Record the voiceover separately, then place it over the video.

| Time | Suggested voiceover |
|---:|---|
| 0:00–0:06 | “Night Watch is a stateful fraud-decision API built for fast-moving transaction nights.” |
| 0:06–0:15 | “The input is adversarial. Events may be duplicated, delayed, concurrent, or arrive out of order, so correctness starts before fraud evaluation.” |
| 0:15–0:28 | “The public surface is intentionally small: Hono validates and routes each request, while one Durable Object per session owns the complete night state.” |
| 0:28–0:42 | “The sequence engine buffers future events, waits through gaps, replays exact duplicates, rejects changed payloads, and preserves one ordered transaction history.” |
| 0:42–0:55 | “Fraud rules are written in constrained natural English, compiled into validated JSON conditions, with deterministic parsing first and free AI models as fallback capacity.” |
| 0:55–1:07 | “Every ordered money event updates the ledger exactly once. Approvals debit, holds reserve funds, declines mutate nothing, and verdicts capture or release the original hold.” |
| 1:07–1:17 | “Before freezing the service, we verified the practice replay, public smoke tests, sequencing, adversarial ledger behavior, compiler behavior, features, and reverse-order bursts.” |
| 1:17–1:22 | “Night Watch is deployed, tested, and frozen for evaluation: correctness under pressure.” |

## Recording notes

- Keep the narration calm and precise; the video already contains the main technical labels.
- The video has silent audio, so no existing narration needs to be removed.
- If the final video must be shorter, cut pauses between scenes rather than deleting the architecture or testing scenes.
- The poster/thumbnail frame is `docs/night-watch-motion-poster.png`.
- The generator source is `tools/generate_motion_video.py` if the team needs a visual timing change.
