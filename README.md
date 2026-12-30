# TraceRoom

**TraceRoom is a local workspace for investigating software outages and slowdowns—without jumping to conclusions.**

When a service suddenly slows down right after a code deployment, it is easy to blame the deploy. TraceRoom helps you act like a careful detective: give it a latency chart, logs, metrics, and change records, and it produces an explanation backed by **clickable citations** to the original lines of evidence.

You can run it completely offline using built-in rules and local search, or connect a language model (running locally on your CPU or through an API).

## What you can do

- **Ask questions in plain English** about an incident (with short follow-up memory).
- **Run a full investigation** that reads logs, metrics, and changes step by step, shows its tool trace, picks a diagnosis (or says evidence is insufficient), and suggests what to verify next.
- **Inspect every citation** by clicking an evidence ID (such as `L1` or `M1`) to highlight the exact original record.
- **Search evidence by meaning** using a compact, built-in embedding model—no internet connection needed.
- **Upload your own files** (`.log`, `.txt`, or structured `.json`) and keep working inside the same browser tab.
- **Export a report as Markdown** containing the diagnosis, citations, tool trace, and source records.
- **Check the benchmarks** in the **Evaluation** tab to see how the offline rules compare with a naive "blame the recent deploy" baseline.

## Quick start (offline, no setup)

You need **Node.js 22.9 or later**. TraceRoom has **zero external npm dependencies**, and its small search model is already included in `model/`.

```bash
npm start
```

Open **<http://127.0.0.1:4173>** in your browser.

1. Click **What happened?** in the left pane (or type your own question).
2. Click any cited ID (like `L1` or `M1`) to jump to the original record on the right.
3. Open **Full investigation report** and click **Run investigation** to see the step-by-step tool trace, structured diagnosis, and **Export Markdown** button.

## Upload your own incident data

In the right pane (**Logs & evidence**), drag and drop files or click **Upload files**:

| File type | How to upload | What TraceRoom does |
| --- | --- | --- |
| `.log` or `.txt` | Pick **Service logs**, **Metric notes**, or **Change records** first, then drop one or more files. | Turns each nonblank line into a record with a unique ID (like `R1`), keeping the filename and line number. Terminal color codes are removed, and large files are sampled (see below). Check **Add files to this upload** to combine multiple sources into one incident. |
| `.json` | Drop a single structured incident file (start from [examples/incident.json](examples/incident.json)). | Loads title, service, question, optional latency chart samples, and typed/timed evidence records. |

**Large logs:** An incident holds up to **60 records**. If a text upload (up to **10 MiB**) has more lines than there is room for, TraceRoom keeps at most 20: lines its rules recognise first, then failures, warnings, and one example of each other kind of message. Line numbers still point to the original file, and the app tells you how many lines were left out. A sample can miss something, so upload a narrower time range if a report looks incomplete.

**Limits and privacy:** Text lines over **550 characters** are shortened with `…`. JSON incidents are limited to **64 KiB**. Your uploaded incident and chat history live only inside your current browser tab—switching incidents or engines starts a fresh chat, and refreshing the page clears uploaded data.

## Optional: Run a local AI investigator on your CPU

TraceRoom works out of the box without a large language model (LLM). If you want to try the generative AI mode privately on your own machine, the launcher supports **Ubuntu 24.04 x86_64** with `bash`, `curl`, `flock`, `tar`, and `sha256sum`.

**Terminal 1 — start the local model:**

The first run downloads about **1.13 GB** (the `llama.cpp` runtime and quantized `Qwen3-1.7B` model) into the ignored `.local-model/` folder and verifies both SHA-256 checksums. Later runs reuse the cached files.

```bash
npm run model
```

**Terminal 2 — start TraceRoom pointing to the local model:**

```bash
npm run start:local
```

> If the offline app is already using port `4173`, run `PORT=4174 npm run start:local` instead.

Open the app, switch the **Engine** dropdown to **LLM · traceroom-qwen**, and ask a question or run a report.

- The local model listens on loopback port **`18173`**; the app defaults to port **`4173`**.
- CPU generation can take 20–60+ seconds per run. Use **Cancel investigation** anytime to abort it.
- To reproduce a live benchmark run while the model is running, use:
  - `npm run eval:local -- --case checkout` (one case)
  - `npm run eval:local` (all ten development cases)

## Optional: Use OpenAI or another compatible provider

Copy [.env.example](.env.example) to `.env`, add your credentials and model name, then run `npm start`:

```env
OPENAI_API_KEY=your-key-here
OPENAI_MODEL=gpt-4.1-mini
# Optional OpenAI-compatible base URL (including /v1)
# OPENAI_BASE_URL=http://127.0.0.1:11434/v1
# PORT=4173
```

Any compatible provider must support **Chat Completions**, **required function/tool calls**, and **strict JSON-schema responses**.

> **Privacy note:** In **LLM** mode, the active incident summary and evidence are sent to the configured provider. **Offline mode** and **semantic search** always stay on your machine.

## Verify tests and benchmarks

| Command | What it checks |
| --- | --- |
| `npm test` | All automated checks: rule logic, LLM protocol guards, citation validation, HTTP security, cancellation, uploads, and search |
| `npm run eval -- --check` | Runs the offline engine across 10 synthetic development incidents and exits non-zero if any check fails |
| `npm run eval:challenge` | Runs the offline engine across 8 altered incidents (missing, conflicting, flat, reordered, or renamed evidence) |
| `npm run eval:search` | Grades where an author-chosen target record ranks across 28 natural-language search queries |
| `npm run test:browser` | Launches the app in Chrome on desktop and mobile widths to verify UI flows, uploads, citations, export, search, and Evaluation tables |

To run `npm run test:browser`, Chrome must be installed (set `CHROME_BIN` if it is not on your `PATH`). To score a configured remote LLM, run `npm run eval -- --llm --json` (add `--challenge` for the altered suite; hosted providers may bill for these requests).

## Results at a glance

| Benchmark | Result | What it compares |
| --- | ---: | --- |
| Local Qwen3-1.7B on original incidents | **9 / 10** | One report (`dispatch`) was rejected because it cited only one source type |
| Offline rules on original incidents | **10 / 10** | Correctly diagnosed all 10 authored development cases |
| Timestamp baseline on original incidents | **3 / 10** | Simply blames a recent deploy before a latency spike |
| Offline rules on altered incidents | **8 / 8** | Abstains when evidence is missing/conflicting; still passes shuffled/renamed data |
| Timestamp baseline on altered incidents | **1 / 8** | Fails most altered cases |
| Semantic search, original queries (top 3) | **7 / 8** | Ranks a curated target record inside the top 3 results (top-1: 3/8, MRR: 0.594) |
| Semantic search, additional queries (top 3) | **20 / 20** | Same measure on easier queries added later (top-1: 15/20, MRR: 0.867) |

> **Keep in mind:** These are small, hand-authored development suites, and the offline rules were written alongside the original cases. Search is scored separately because finding a relevant line and proving a root cause are different jobs. Read [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for full details and limitations.

## Documentation guide

| Guide | Read this if you want to understand… |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the codebase is organized, what each file owns, HTTP API routes, and where to make changes |
| [PIPELINE.md](PIPELINE.md) | What happens step by step from uploading an incident to getting a cited answer or report |
| [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) | Why TraceRoom works this way, exact rules, LLM safety checks, JSON schema, glossary, and model provenance |
