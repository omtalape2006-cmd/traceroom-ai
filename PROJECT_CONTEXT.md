# TraceRoom project context, rules, and limitations

This document explains *why* TraceRoom is designed the way it is, *how* both investigation engines make decisions, *what* the evaluation scores mean, and *where* the pretrained models come from.

- Want to run it? Start with [README.md](README.md).
- Want the file map and API? Read [ARCHITECTURE.md](ARCHITECTURE.md).
- Want the step-by-step data flow? Read [PIPELINE.md](PIPELINE.md).

## The problem TraceRoom teaches and solves

Imagine a checkout API slows down two minutes after a deployment.

- **One explanation:** the new release has a bug.
- **Another explanation:** the database connection pool ran out of slots and requests are waiting in line.

Timing alone cannot settle the question. TraceRoom gives students, interviewers, and engineers a small, safe sandbox to inspect original records, test competing explanations, spot missing telemetry, and decide **what to verify next**.

TraceRoom runs strictly on a single machine (`127.0.0.1`). It does not connect to production monitoring systems or run rollbacks—its job is to turn operator-supplied evidence into a **checkable report**.

## Walkthrough of one investigation

In the built-in **Checkout latency spike** sample (`checkout`), each record plays a distinct role:

| ID | Source | Role in the investigation |
| --- | --- | --- |
| `D1` | `changes` | A deploy (`v39`) happened right before the slowdown—a tempting red herring. |
| `L1` | `logs` | **Mechanism clue:** Database connection acquisition timed out; pool at capacity. |
| `M1` | `metrics` | **Measured proof:** Pool usage reached `16/16` and waiting requests jumped from `0` to `92`. |
| `L2` | `logs` | **Control comparison:** Both `v38` and `v39` had comparable timeout rates, weakening the release theory. |
| `M2` | `metrics` | **Ruled-out alternative:** Database CPU stayed at 38% and SQL execution stayed fast (24 ms). |
| `D2` / `M3` | `changes` / `metrics` | **Canary check:** Raising the pool limit from 16 to 32 in a canary cut waiting requests by 84%. |

Both engines read all three sources (`logs`, `metrics`, `changes`), emit a trace event for each read (even if a source is empty), and validate the report before streaming it back. Clicking any citation ID highlights that original record on the right.

## Chat and uploaded sources

- **Left pane (chat):** Accepts questions up to 700 characters and keeps the last **3 completed turns** as context.
- **Right pane (sources):** Shows uploaded files or the selected sample case, plus the original records. A latency chart appears only when the incident includes `series` samples.
- **Offline chat:** Returns a rule-based summary for broad questions (like *"What happened?"* or *"What should I check next?"*), or up to 2 matching records (including explicitly named IDs, follow-up referents, or records with semantic similarity ≥ 0.2).
- **LLM chat:** Builds a shortlist of up to **10 records** (explicitly named IDs, previous turn's citations, top semantic hits, and offline-rule findings). The model answers strictly from that shortlist, keeping the reply concise (prompted under 900 chars; server cap 1,200 chars). If you name an ID and the model forgets to cite it, the server quotes that record directly.
- **Session reset:** Switching incidents or engines clears the chat history so answers never mix data from two cases.

## How the two engines decide

### 1. Offline rule engine ([investigation/offline.mjs](investigation/offline.mjs))

First, the engine filters out records that shouldn't count as current evidence:
- If the incident has a latency chart (`series`), records **outside the chart's time window** (or without a timestamp) are excluded.
- Records containing words like `historical`, `hypothetical`, `false alarm`, `drill`, `ruled out`, or `simulated` are ignored.
- Explicit negations (like `no concurrent cache misses` or `zero connection acquisition timeouts`) do not trigger a match.

Next, it checks four supported failure mechanisms. **A deploy timestamp alone never triggers a diagnosis.**

| Diagnosis key | Plain-language meaning | Minimum required observations |
| --- | --- | --- |
| `db-pool` | Database connection pool exhausted | A connection acquisition timeout in `logs` **and** a full pool in `metrics` (`pool usage reached X/X` with `X > 0`, HikariCP pool stats with waiters, or `hikaricp_connections_pending` above 0). Recognises the timeout messages of HikariCP, SQLAlchemy, Prisma, ADO.NET, and Apache DBCP. |
| `cache-stampede` | Synchronized cache expiry overloaded the origin | Concurrent cache misses in `logs`, keys expiring inside one window in `logs`, **and** a measured drop in cache hit rate in `metrics` |
| `worker-retry` | Worker retries amplified queue backlog | Immediate worker retries in `logs` **and** a rise in retry attempts in `metrics` (a multiplier above `1×`, or `from A to B` with `B > A`) |
| `bad-release` | Application release broke response serialization | Same request returning HTTP 200 and HTTP 500 across versions in `logs`, response serialization failure in `logs`, **and** a low-error control cohort in `metrics` |

**Decision rule:**
- **Exactly 1 match:** Returns that specific diagnosis, plus up to 1 extra related record found by semantic search (if similarity > 0.35).
- **2 or more matches:** Returns `insufficient` and surfaces evidence from the competing mechanisms so the human can compare cohorts.
- **0 matches:** Returns `insufficient`. If `logs` or `metrics` are completely missing, the suggested next step names exactly which source to collect.

Database *server* limits such as `too many clients already` are deliberately not treated as pool exhaustion, because the fix differs.

Because the text patterns are intentionally strict, uploaded logs with very different wording often return `insufficient` rather than making a risky guess.

### 2. Language-model (LLM) engine ([investigation/model.mjs](investigation/model.mjs))

1. **Tool loop:** The model receives the incident summary, diagnosis catalog, and instructions telling it to treat evidence text as *data* (ignoring any embedded instructions). It must call `read_evidence` for each remaining source until all three (`logs`, `metrics`, `changes`) have been read. Repeated or unknown calls fail validation.
2. **Structured selection:** On the final turn, the model returns strict JSON containing a `diagnosis`, `evidenceIds` (chosen only from retrieved records), and one `nextStep`.
3. **Verbatim quoting:** Rather than letting the model paraphrase measurements, **the server copies the exact source text** for each chosen ID. (During early testing, a live model accidentally inverted a canary result while paraphrasing it; quoting verbatim eliminates that bug.)
4. **Report checks ([agent.mjs](agent.mjs)):**
   - Specific diagnosis: **2–5 claims** citing at least **2 distinct source types**.
   - Inconclusive diagnosis (`insufficient`): **1–5 claims**.
   - Every cited ID must exist in the retrieved evidence.
   - Timeouts: **120 seconds** per model call; **300 seconds** per full investigation. Cancelling in the browser aborts the upstream request.

> **Important limitation:** Citation validation guarantees *provenance* (the quote really exists in the source). It does not guarantee the model's diagnosis or suggested next step is logically right—human review still matters.

## How local semantic search works ([retrieval.mjs](retrieval.mjs))

TraceRoom ships with **Model2Vec `potion-base-2M`** (`model/`): a 29,528-row lookup table of 64-dimensional vectors.

1. At startup, the server verifies the **SHA-256 checksums** of both `tokenizer.json` and `model.safetensors`.
2. Text is lowercased, cleaned, stripped of accents, and split into **WordPiece** subword tokens.
3. Vectors for all tokens in a piece of text are summed and scaled to unit length (length = 1).
4. The **dot product** between the query vector and each record vector gives a **cosine similarity** (`score`, from `-1` to `1`), used for the relevance thresholds in chat and reports.
5. Records are **ordered** by `match`: each meaningful query word is compared with its closest word in the record, and those similarities are averaged. Unlike one averaged vector, this keeps a single decisive word from being diluted in a long record.

The UI shows the top **3 matches**. A similarity score only means *"these texts share similar vocabulary/meaning"*—it is **not** a probability that a record is the root cause.

## Custom incident JSON format

Use [examples/incident.json](examples/incident.json) as a template.

| Field | Rules and limits |
| --- | --- |
| `title` | Single-line string, 1–100 characters |
| `service` | Single-line string, 1–60 characters |
| `prompt` | Single-line string, 1–500 characters |
| `series` | Either `[]` (log-only incident, hides chart) **or** `2–96` `{ time, value }` points in strictly increasing UTC `HH:MM` order on one day, with finite `value` in ms (`0` to `86,400,000`) |
| `evidence` | `1–60` objects, each with: unique `id` (letter followed by up to 23 letters/digits/`_`/`-`), `type` (`logs`, `metrics`, or `changes`), `time` (`HH:MM` UTC or `null`), and single-line `body` (1–550 chars). Optional `file` and positive integer `line` are preserved when present. |
| `omitted` | Optional nonnegative integer: how many lines were left out when a large text upload was sampled |
| Total size | Maximum **64 KiB** (65,536 bytes). Extra top-level fields are discarded. |

Uploaded incidents live in memory for each request and inside the current browser tab. Export Markdown to save a copy.

## Evaluation design and honest limits

- **Development suite (10 cases):** Covers the 4 failure mechanisms (2 cases each) plus 2 telemetry-gap (`insufficient`) cases.
  - Offline engine: **10/10** diagnoses and **10/10** required key evidence.
  - Timestamp baseline: **3/10**.
- **Altered / challenge suite (8 cases):** Perturbs the original incidents to test partial saturation (`2/16` pool), changes-only input, missing cache expiry log, flat retry multiplier (`1×`), missing serialization log, competing mechanisms (two causes at once), reversed record order, and renamed IDs.
  - Offline engine: **8/8** diagnoses and **8/8** required key evidence.
  - Timestamp baseline: **1/8**.
- **How the timestamp baseline works:** Averages the first two latency samples as "normal." Finds the first later sample at least **2×** that average (`onset`). If a `changes` record exists within the preceding 10 minutes (inclusive), it blames `bad-release`; otherwise it abstains (`insufficient`).
- **Search benchmark (28 queries):** Checks where one author-selected target record ranks.
  - Original 8: Top-1 **3/8** · Top-3 **7/8** · Mean Reciprocal Rank (MRR) **0.594** (whole-text cosine ranking scored 2/8, 5/8, 0.445).
  - Additional 20: Top-1 **15/20** · Top-3 **20/20** · MRR **0.867** (previously 12/20, 20/20, 0.783). These were written before ranking methods were compared, but they were used to choose between them, so they are not a held-out test.
  - Example miss: *"Did expanding capacity reduce the wait?"* ranks the canary result (`M3`) **4th**—showing why full evidence inspection still matters.
- **How to interpret these numbers:** These are small, hand-written regression suites, and the altered cases reuse material from the original cases. They confirm TraceRoom behaves as designed on these scenarios—**not** how it would score on unseen real-world production incidents.

## Recorded live local model run

On a local CPU, **Qwen3-1.7B (Q4_K_M)** via `llama.cpp`:

- **Checkout latency spike (`checkout`):** Diagnosed `db-pool` in **23.4 s**, citing `L1`, `L2`, `M1`, `D1`.
- **Gateway telemetry gap (`gateway`):** Abstained (`insufficient`) in **29.0 s**, citing `L1`, `L2`, `M1`, `D1`.
- **Full 10-case development suite:** **9/10** correct. The `dispatch` case was **rejected by TraceRoom's validator** because the model cited only one source type; rejected runs count as misses.

Inspect the saved outputs in [benchmarks/live-examples.json](benchmarks/live-examples.json) and [benchmarks/local-run.json](benchmarks/local-run.json).

## Plain-language glossary

| Term | Meaning |
| --- | --- |
| **p95 latency** | The response time that 95% of requests are faster than (only the slowest 5% are slower). |
| **Connection pool** | A fixed set of reusable database connections. When all slots are busy, new requests wait in line. |
| **Cache stampede** | Many cached items expire at the same time, causing a flood of identical requests to hit the main backend at once. |
| **Retry amplification** | Workers immediately retrying failed jobs, multiplying traffic and making a slowdown worse. |
| **Canary / cohort** | A small group of users or servers receiving a change so you can compare it with the unchanged group (**control**). |
| **Cosine similarity** | A number measuring how closely two text vectors point in the same direction (higher = more similar wording/meaning). |
| **MRR (Mean Reciprocal Rank)** | Average of `1 / rank` across search queries (`1.0` means the target was always #1; `0.5` averages #2). |
| **NDJSON** | Newline-delimited JSON—one complete JSON object per line, streamed as steps finish. |
| **Loopback (`127.0.0.1`)** | Your own computer only; other devices on the network cannot connect. |
| **WordPiece** | A tokenizer method that splits unfamiliar words into smaller known pieces (e.g., `"timeouts"` → `"time"`, `"##outs"`). |

## Model and runtime provenance

- **Embedding model:** MinishLab `potion-base-2M` at revision `389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da` (MIT license). [Source files](https://huggingface.co/minishlab/potion-base-2M/tree/389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da) · [Included license](model/LICENSE)
- **Optional local runtime:** `llama.cpp` release `b13098`. [GitHub release](https://github.com/ggml-org/llama.cpp/releases/tag/b13098)
- **Optional local LLM weights:** Quantized `Qwen3-1.7B-Q4_K_M.gguf` at revision `d7f544eead698dbd1f15126ef60b45a1e1933222` (downloaded into `.local-model/` and verified by SHA-256). [Quantized weights](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/tree/d7f544eead698dbd1f15126ef60b45a1e1933222) · [Qwen model & Apache 2.0 license](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF)
