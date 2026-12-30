# TraceRoom architecture

TraceRoom is a compact **single-process Node.js application** with zero external npm dependencies. One local server delivers the browser interface and handles all API requests. Both the built-in rule engine and the optional language model work through the exact same incident schema and tool interface.

```mermaid
flowchart LR
    B["Browser Workspace\n(public/app.js + public/ui/*)"] <-->|"HTTP / NDJSON stream\n127.0.0.1:4173"| S["Node.js Server\n(server.mjs)"]
    S --> V["Incident Validator\n(incident-input.mjs)"]
    S --> C["Chat & Search\n(chat.mjs, retrieval.mjs)"]
    S --> A["Investigation Coordinator\n(agent.mjs)"]
    A --> O["Offline Rule Engine\n(investigation/offline.mjs)"]
    A --> M["LLM Engine\n(investigation/model.mjs)"]
    C --> E["Bundled Model2Vec\n(model/)"]
    M --> P["Model Adapter\n(provider.mjs)"]
    P -.->|"Optional local CPU\n127.0.0.1:18173"| L["llama.cpp + Qwen3-1.7B"]
    P -.->|"Optional remote API"| R["OpenAI-compatible endpoint"]
```

## Module map (who owns what)

| Area | What it does | Files |
| --- | --- | --- |
| **Browser controller** | Tracks the selected incident, chat history, active requests, cancellation, and current report | [public/app.js](public/app.js) |
| **Browser UI modules** | Renders uploads, evidence timeline/highlighting, latency chart, report export, evaluation tables, and shared DOM helpers | [public/ui/](public/ui/) (`dom.js`, `evidence.js`, `evaluation.js`, `latency.js`, `report.js`, `uploads.js`) |
| **Page markup & styling** | Semantic HTML and responsive CSS with no inline scripts, inline styles, or inline event handlers | [public/index.html](public/index.html) · [public/style.css](public/style.css) |
| **HTTP server** | Serves an explicit allowlist of static files, enforces loopback/origin/CSP checks, validates request sizes, streams tool steps, and aborts upstream work on cancel | [server.mjs](server.mjs) |
| **Shared incident contract** | Normalizes and validates titles, timestamps, latency points, source types, IDs, filenames, and line numbers (shared by both browser and server) | [incident-input.mjs](incident-input.mjs) |
| **Signals & sampling** | Defines the patterns behind each diagnosis, and uses them to choose which lines of a large upload to keep (shared by both browser and server) | [signals.mjs](signals.mjs) · [sampling.mjs](sampling.mjs) |
| **Investigation coordinator** | Exposes the incident-scoped `logs` / `metrics` / `changes` toolset, records the ordered tool trace, dispatches to the chosen engine, and validates the final report | [agent.mjs](agent.mjs) |
| **Offline rule engine** | Filters evidence by time window and negations, matches the 4 failure mechanisms, picks competing/missing fallbacks, and optionally adds 1 related record via semantic search | [investigation/offline.mjs](investigation/offline.mjs) |
| **Model (LLM) engine** | Runs the strict `read_evidence` tool loop until all 3 sources are read, requests a JSON-schema report, and copies source text verbatim into claims | [investigation/model.mjs](investigation/model.mjs) |
| **Chat & semantic search** | Handles follow-up context, shortlists up to 10 records for LLM chat, validates chat citations, and ranks records using bundled Model2Vec weights | [chat.mjs](chat.mjs) · [retrieval.mjs](retrieval.mjs) |
| **Model adapter** | Reads `.env` / environment settings, keeps API keys server-side, enforces HTTP timeouts, and handles model refusals or errors | [provider.mjs](provider.mjs) |
| **Built-in data & grading** | Stores the 10 sample incidents, 8 altered challenge cases, diagnosis grader, and search ranker benchmark | [cases.mjs](cases.mjs) · [challenges.mjs](challenges.mjs) · [evaluate.mjs](evaluate.mjs) · [retrieval-eval.mjs](retrieval-eval.mjs) |
| **Local runner & checks** | Starts the optional `llama.cpp` server, launches the app pointing to it, and runs the automated Chrome browser verification | [scripts/local-model.sh](scripts/local-model.sh) · [scripts/local-app.mjs](scripts/local-app.mjs) · [scripts/browser-check.mjs](scripts/browser-check.mjs) |

## Runtime boundaries (where data lives)

- **Browser tab:** Holds your uploaded incident, current chat turns, and latest report. There is no database—switching cases or engines resets the conversation, and refreshing clears uploaded data. Export Markdown if you want to keep a copy.
- **Node.js server (`127.0.0.1:4173`):** Verifies SHA-256 checksums of the bundled embedding model at startup, re-validates custom incidents on every request, and caches the offline benchmark results in memory after the first request. Uploaded evidence and chat history exist only for the duration of each request.
- **Security defaults:** Rejects non-loopback `Host` headers, checks `Origin` on `POST` requests, disables caching (`no-store`), sets `X-Content-Type-Options: nosniff`, and applies a strict Content Security Policy (`default-src 'self'`).
- **Configured LLM adapter:** The browser never talks directly to an LLM or sees an API key. The server sends only the active incident summary and evidence needed for the request, and aborts upstream calls on timeout (120s per completion, 300s per full investigation) or user cancellation.
- **Optional local model (`127.0.0.1:18173`):** Runs `llama-server` with a pinned Qwen3-1.7B GGUF file cached inside `.local-model/` (ignored by Git). See [README.md](README.md) for startup steps.

## HTTP API reference

| Endpoint | Request | Response |
| --- | --- | --- |
| `GET /api/cases` | None | Built-in sample incidents (public fields + evidence) and whether an LLM is configured |
| `POST /api/chat` | Query: `case` ID and `mode` (`offline` or `llm`). Body: JSON with `question`, up to 3 completed `history` turns, and `incident` if `case=custom`. | JSON `{ answer, citations }` |
| `POST /api/search` | Query: `case` ID and `q` (1–300 chars). Body: `incident` JSON if `case=custom`. | JSON `{ matches }` with up to 3 `{ id, score, match }` results, ordered by `match` |
| `POST /api/investigate` | Query: `case` ID and `mode`. Body: `incident` JSON if `case=custom`. | **NDJSON stream** (`application/x-ndjson`) emitting `{ type: "step", value }` events, followed by `{ type: "report", value }` or `{ type: "error", value }` |
| `GET /api/evaluation` | Optional query: `suite=challenge` | Offline benchmark summary and per-case results |

**Error handling:** Input or authorization errors before a stream starts return standard HTTP error codes (`400`, `403`, `404`, `502`). Once an investigation stream has opened (`200`), failures are sent as a final `{ "type": "error", "value": "..." }` line so the UI never treats a partial run as complete.

## Where to look when changing TraceRoom

| If you want to… | Start in… |
| --- | --- |
| Add a new input field or adjust upload limits | [incident-input.mjs](incident-input.mjs) (and [public/ui/uploads.js](public/ui/uploads.js) if UI changes) |
| Add or refine an offline diagnosis rule | [signals.mjs](signals.mjs) (decision logic is in [investigation/offline.mjs](investigation/offline.mjs), diagnosis labels in [cases.mjs](cases.mjs)) |
| Adjust LLM prompts, tool rules, or schema | [investigation/model.mjs](investigation/model.mjs) and [agent.mjs](agent.mjs) |
| Change chat behavior or follow-up matching | [chat.mjs](chat.mjs) |
| Change how search ranks records | [retrieval.mjs](retrieval.mjs) |
| Add a new evidence source type beyond `logs`/`metrics`/`changes` | [incident-input.mjs](incident-input.mjs), [agent.mjs](agent.mjs), [investigation/offline.mjs](investigation/offline.mjs), and [public/ui/](public/ui/) |
| Adjust the interface layout or styling | [public/index.html](public/index.html), [public/style.css](public/style.css), and [public/ui/](public/ui/) |

After any change, run `npm test`, `npm run eval -- --check`, `npm run eval:challenge`, `npm run eval:search`, and `npm run test:browser`. Recorded results from the local Qwen3-1.7B run live in [benchmarks/local-run.json](benchmarks/local-run.json).
