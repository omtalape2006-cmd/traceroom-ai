# TraceRoom architecture

TraceRoom is a local Node.js application for investigating service incidents. One server serves the browser workspace and the investigation API. Local rules, embedding search, and the optional language model all operate on the same incident record. The browser carries the active incident between requests.

## Components and ownership

| Component | Owns | Implementation |
| --- | --- | --- |
| Browser workspace | Selected incident, chat turns, active requests, and the current report | [Browser controller](public/app.js) |
| Browser views | Upload parsing, evidence display and navigation, chart drawing, report export, evaluation tables, and shared DOM operations | [View modules](public/ui/) |
| Presentation | Semantic page markup and responsive layout. The page loads its scripts and styles as external files. | [HTML](public/index.html) · [CSS](public/style.css) |
| HTTP server | Static asset allowlist, loopback and origin checks, request limits, response streaming, and cancellation | [Server](server.mjs) |
| Incident contract | Input normalization, field limits, source types, unique IDs, filenames, and line numbers. Both the browser and server use this module. | [Incident schema](incident-input.mjs) |
| Investigation service | Incident-scoped evidence reads, ordered tool trace, engine dispatch, and final report validation | [Coordinator](agent.mjs) · [Rule engine](investigation/offline.mjs) · [Model engine](investigation/model.mjs) |
| Conversation and retrieval | Follow-up context, question-specific evidence selection, answer validation, token embeddings, and similarity ranking | [Chat](chat.mjs) · [Retrieval](retrieval.mjs) |
| Model adapter | Provider configuration, server-side credentials, HTTP transport, deadlines, and model response handling | [Provider](provider.mjs) |
| Evaluation | Labelled synthetic incidents, altered cases, diagnosis grading, and search ranking metrics | [Cases](cases.mjs) · [Alterations](challenges.mjs) · [Diagnosis grading](evaluate.mjs) · [Search grading](retrieval-eval.mjs) |

## Runtime boundaries

- **The tab** holds the uploaded incident and conversation. A new incident or engine selection clears the conversation. The UI discards stale responses and can cancel an active request. A Markdown export is an explicit download.
- **The app server** loads and verifies the bundled embedding assets. It validates an imported incident each time it receives one. It computes each offline benchmark suite on first request and reuses that process-local result. Uploaded evidence and chat history have request scope on the server.
- **The configured language model** receives the selected case summary and evidence needed by the active workflow. The browser talks to the app server. The adapter holds the provider credentials and aborts model requests on timeout or cancellation.
- **The optional local runtime** listens on loopback port 18173. The app defaults to port 4173. The model launcher verifies pinned downloads in the ignored local cache. The portable archive contains the embedding assets and the launcher. [Startup instructions](README.md)

## HTTP contracts

| Request | Input | Output |
| --- | --- | --- |
| `GET /api/cases` | None | Sample incidents, visible evidence, and model availability |
| `POST /api/chat` | Case ID and mode in the query. JSON contains the question, up to three completed turns, and the incident for custom input. | Answer and source IDs |
| `POST /api/search` | Case ID and search text in the query. For a custom case, the body contains the incident. | Up to three record IDs with similarity scores |
| `POST /api/investigate` | Case ID and engine mode. For a custom case, the body contains the incident. | Newline-delimited JSON with tool steps and a final report or error |
| `GET /api/evaluation` | Optional `suite=challenge` query parameter | Offline grades and per-case results |

Before a report stream opens, request errors use ordinary HTTP status codes. After streaming starts, a terminal error event describes the failed investigation. The UI marks the run complete only after receiving a report.

## Verify or change the application

Start with the [pipeline walkthrough](PIPELINE.md) to locate the stage you want to change. Update the shared incident validator for new inputs, the rule or model engine for diagnosis behavior, and the relevant browser view for presentation. Changing source types also affects the evidence tool and the minimum-source checks.

Run `npm test` for application-level regressions, `npm run test:browser` for the real browser workflow, `npm run eval -- --check` and `npm run eval:challenge` for diagnosis, and `npm run eval:search` for retrieval. Browser verification also checks the rendered page for inline scripts, styles, or event-handler attributes. The recorded local Qwen benchmark is available separately. [Measured model results](benchmarks/local-run.json)
