# TraceRoom

TraceRoom investigates service reliability incidents. Give it a latency chart, logs, metrics, and change records. It returns a diagnosis with source citations, a verification step, and a trace of the tools it called. You can search the evidence by meaning and export the report as Markdown.

[Architecture and module map](ARCHITECTURE.md) · [Data and AI pipeline](PIPELINE.md) · [Project context and results](PROJECT_CONTEXT.md)

## Start the demo

Use Node.js **22.9 or later**. The Node application has no external package dependencies. The compact embedding model is included.

```bash
npm start
```

Open [the local workspace](http://127.0.0.1:4173). Ask **What happened?** in the left pane, then click an evidence ID to inspect the original record on the right. Choose **Full investigation report** for a structured diagnosis and Markdown export.

Drop one or more `.log` or `.txt` files onto **Logs & evidence**. Select the text file type before uploading logs, metric notes, or change records. Each nonblank line becomes a source with a filename and line number. For structured data and a latency chart, upload a single [incident JSON](examples/incident.json). The workspace accepts up to 60 records, 550 characters per line, and 64 KiB per upload. The active incident and conversation live in the current tab. Switching cases or engines starts a fresh conversation. [Project guide](PROJECT_CONTEXT.md)

## Run the generative AI investigator locally

The optional CPU launcher targets **Ubuntu 24.04 x86_64** and requires Bash, curl, flock, tar, and sha256sum. Start the model in one terminal. The first start downloads approximately 1.13 GB into the ignored `.local-model/` directory. The launcher checks both SHA-256 digests. Later starts reuse the downloads.

```bash
npm run model
```

In another terminal, launch the app with the local provider and select **LLM · traceroom-qwen**. If the offline workspace already occupies the default port, use `PORT=4174 npm run start:local`.

```bash
npm run start:local
```

With the model running, use `npm run eval:local -- --case checkout` to reproduce one live investigation or omit the case filter to score the full development suite.

The model runs on loopback port 18173 and the app defaults to port 4173. CPU generation can take more than a minute. **Cancel investigation** aborts the request. Source revisions and licenses are listed in [the context guide](PROJECT_CONTEXT.md).

### Use another provider

Copy `.env.example` to `.env`, set a model name and provider credentials, and use `npm start`. A compatible provider must support Chat Completions, required function calls, and strict JSON-schema responses. Selecting LLM mode sends the incident to that provider. Offline investigations and semantic search run locally.

## Reproduce the checks

| Command | What it checks |
| --- | --- |
| `npm test` | Engine behavior, model protocol, HTTP validation, cancellation, and retrieval |
| `npm run eval -- --check` | Ten synthetic development incidents |
| `npm run eval:challenge` | Eight altered incidents with missing, conflicting, or reordered evidence |
| `npm run eval:search` | Rank of a curated target record for eight natural-language queries |
| `npm run test:browser` | Desktop and mobile layout, investigation, citation focus, export, import, search, and both benchmark views |

The browser check starts its own app on a free port and requires Chrome. Set `CHROME_BIN` if the executable is outside your PATH. To score a configured LLM across ten cases, run `npm run eval -- --llm --json`. Add `--challenge` for the altered suite. Hosted providers may charge for these calls.

## Measured results

| Development measurement | Result |
| --- | ---: |
| Local Qwen diagnoses on original incidents | 9/10 (one report rejected) |
| Offline diagnoses on original incidents | 10/10 |
| Timestamp baseline on original incidents | 3/10 |
| Offline diagnoses on altered incidents | 8/8 |
| Timestamp baseline on altered incidents | 1/8 |
| Semantic retrieval with the target in the top three | 5/8 |

The rules and incident suites were developed together. Search has a separate benchmark because returning a relevant source and establishing a cause are different tasks. See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the implementation, a worked example, and limits on interpreting these measurements.
