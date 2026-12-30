# TraceRoom project context and investigation logic

## Problem and intended use

A deploy precedes a checkout slowdown. One explanation is a release regression. Another is that requests are waiting for database connections. Timing alone cannot settle the question. TraceRoom gives a student, interviewer, or developer a small workspace for inspecting evidence, comparing explanations, and deciding what to verify next.

The application runs on a single machine and binds its HTTP servers to loopback. It reads incident data supplied by the operator. It has no deployment controls or production telemetry connectors. The useful output is a report that someone can check against the original records.

The [architecture guide](ARCHITECTURE.md) maps modules and HTTP contracts. The [pipeline walkthrough](PIPELINE.md) follows an input through chat, search, and a full report.

## Follow one investigation

1. The browser requests the case library. Each entry includes a service, question, and sampled p95 latency. Expected answers and grading annotations stay server-side.
2. Running a case posts its ID and chosen engine to the server. For an imported case, the request carries the validated incident as JSON. The server validates those fields again and constructs a fresh case for that request.
3. Both engines read three sources through the same tool interface. Each read produces a trace event listing the returned evidence IDs, including an empty list when a source has no data.
4. The engine proposes one diagnosis, cited observations, and one follow-up. The server validates the report before streaming it to the browser. A failed model call is surfaced as a failed run.
5. A citation opens and focuses the original record. The user can run a semantic search over the same case or export the report, trace, and evidence to Markdown.

For **Checkout latency spike**, L1 records a timeout while acquiring a database connection. M1 records 16 of 16 connections in use and a queue of 92 requests. The offline investigator matches the database-pool rule. L2 is the version comparison a reviewer can inspect to challenge the release explanation. M3 describes the response to the capacity canary. Those are separate observations with different evidentiary roles.

## Chat and uploaded sources

The left pane accepts follow-up questions. The right pane shows uploaded files or a selected example, plus the original records. Plain log and text uploads preserve filenames, line numbers, and timestamp text inside each line. The app displays a latency chart only when the input contains latency samples. Additional text uploads can add service logs, metric notes, or change records to the same incident.

Chat supplies the last three completed turns and a shortlist of up to ten records from the active incident. The shortlist combines explicit evidence references, semantic matches and observations from the offline investigator. LLM mode generates a plain-language answer. The server checks that each citation belongs to the shortlist. If the model skips an explicitly requested source, the app can show the original observation. Offline mode returns a rule-based summary or retrieves matching observations. Open a citation to inspect the answer against the source. Switching incidents or engines clears chat history.

## How the two engines decide

### Offline engine

The engine checks each supported mechanism against evidence inside the time interval covered by the chart. A change event alone cannot satisfy a rule. Text patterns are deliberately narrow. Imported incidents with different wording can produce an inconclusive result.

| Candidate | Minimum matching observations |
| --- | --- |
| Database pool exhaustion | A connection acquisition timeout in logs and a measured positive capacity ratio with all slots occupied |
| Synchronized cache expiry | Concurrent misses, keys expiring in one window, and a measured decrease in hit rate |
| Retry amplification | Immediate worker retries and a measured retry-attempt multiplier greater than one |
| Release serialization regression | A matched successful and failing HTTP response, a low-error control cohort, and a serializer failure in logs |

Exactly one match produces a specific diagnosis. Multiple matches produce an inconclusive report with evidence from competing mechanisms. Zero matches also produce an inconclusive report. With missing sources the follow-up names the logs or metrics to collect. For a specific diagnosis, the embedding model can retrieve one additional related observation. The rule-matched records remain the basis for that decision.

### Language-model engine

The model receives the case summary, diagnosis catalog, and instructions for an evidence-grounded report. It chooses which remaining source to read on each turn. The server constrains each call to the current incident and the source names still available. After all three reads, the final turn requests a diagnosis, a list of evidence IDs, and a proposed verification step. The schema limits the selection to retrieved IDs. The server copies the source text into the report for each selection. On an early live run, the model inverted a canary measurement while paraphrasing it. Extracting the observation verbatim closes that failure mode.

A definite diagnosis needs two to five claims and citations from at least two distinct source types across the report. An inconclusive report may contain one claim. Each cited ID must exist in the retrieved evidence. Tool loops, claim sizes, request times, and report sizes have limits. The server aborts upstream inference when the browser cancels. Citation validation establishes provenance. Whether those observations justify the selected diagnosis and proposed next step still requires review.

### Local semantic retrieval

The bundled **potion-base-2M** model has a 29,528-row table of 64-dimensional token vectors. TraceRoom normalizes text, splits it into WordPiece tokens, sums the associated vectors, and normalizes the result to unit length. A dot product ranks records by cosine similarity. The browser displays up to three results. Similarity is a ranking signal and has no interpretation as the probability of a diagnosis.

The server loads the tokenizer and safetensors data after verifying their SHA-256 hashes. The Node implementation uses the published model weights with a compact tokenizer for the project's English incident text. The model authors describe the original training and architecture in the [model card](https://huggingface.co/minishlab/potion-base-2M).

## Bring an incident

The [example JSON](examples/incident.json) is an editable starting point.

| Field | Meaning and constraints |
| --- | --- |
| `title`, `service`, `prompt` | Single-line strings up to 100, 60, and 500 characters |
| `series` | An empty array for log-only incidents, or 2–96 samples on one UTC day, in strictly increasing HH:MM order. Each has a finite `value` in milliseconds from 0 to 86,400,000. The chart uses actual elapsed minutes. |
| `evidence` | 1–60 records. Each has a unique short `id`, a `type` of `logs`, `metrics`, or `changes`, a UTC `time` or null for untimed records, and a single-line `body` up to 550 characters. |
| Request size | Up to 64 KiB. Additional top-level fields are discarded. |

The tab holds one imported case at a time. A valid import replaces the previously imported case. Refreshing clears it. The server processes the case in memory for each investigation or search. Export a report if you want a copy. LLM mode sends case metadata and retrieved evidence to the configured model endpoint.

## Evaluation design

- **Development incidents.** Ten examples cover four specific causes and two telemetry gaps. The offline engine gets 10/10 diagnoses and cites every curated key record. The timestamp baseline gets 3/10.
- **Altered incidents.** Eight variations exercise partial saturation, missing evidence, a flat retry multiplier, competing mechanisms, record shuffling, and renamed IDs. The offline engine gets 8/8 diagnoses with the curated records. The baseline gets 1/8.
- **Baseline.** The first two latency samples establish a reference mean. The first later sample to reach double that mean marks onset. A change in the preceding ten minutes, including the onset minute, yields a release diagnosis. Otherwise the baseline abstains.
- **Search.** An author-selected target record is graded for each of eight queries. The embedding ranker puts the target first in 2/8 and in the top three in 5/8. Mean reciprocal rank is 0.445. For example, the capacity-expansion question ranks the canary outcome seventh. Users can still inspect the full evidence list.
- **Interpretation.** These are small authored development and regression suites. Altered incidents share source material with the originals. Scores describe behavior on these examples. Independent field performance requires independently collected incidents and human review.

## Live model verification

On the local CPU, Qwen3-1.7B selected database pool exhaustion for checkout in 23.4 seconds and abstained on the gateway telemetry gap in 29.0 seconds. Both runs called all three sources and returned source-verbatim observations. Inspect the recorded diagnoses, citation text, and next steps in [the live examples](benchmarks/live-examples.json).

The full development run returned 9 correct diagnoses in 10 attempts. TraceRoom rejected the dispatch report because the model cited only one source type. The rejected run counts as a miss. [All ten live results](benchmarks/local-run.json)

## Model provenance

- The included MinishLab model and tokenizer use revision `389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da`. The model card designates the MIT license. [Source files](https://huggingface.co/minishlab/potion-base-2M/tree/389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da) · [Included license](model/LICENSE)
- The optional launcher downloads llama.cpp release `b13098` and the Q4_K_M quantization of Qwen3-1.7B at revision `d7f544eead698dbd1f15126ef60b45a1e1933222`. The runtime and model remain in the ignored local cache. [Runtime release](https://github.com/ggml-org/llama.cpp/releases/tag/b13098) · [Quantized weights](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/tree/d7f544eead698dbd1f15126ef60b45a1e1933222) · [Qwen model and Apache 2.0 license](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF)
