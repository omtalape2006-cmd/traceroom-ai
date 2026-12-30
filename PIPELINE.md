# How an incident flows through TraceRoom

This guide follows one incident from the moment it enters the browser to the moment you inspect a cited answer or export a report.

```mermaid
flowchart TD
    A["Sample case or uploaded files"] --> B["Clean and validate in browser"]
    B --> C["User picks an action"]
    C --> D["Server loads sample or re-validates custom JSON"]
    D --> E["Chat (with last 3 turns)"]
    D --> F["Semantic search"]
    D --> G["Full investigation report"]
    E --> H["Pick relevant records and check citations"]
    F --> I["Rank records by meaning"]
    G --> J["Read logs, metrics, and changes"]
    J --> K["Choose diagnosis and quote source records verbatim"]
    H --> L["Click citation to open original record"]
    I --> L
    K --> L
    K --> M["Optional Markdown export"]
```

## Step 1: Load and normalize the incident

Every incident becomes a single standard object with up to three evidence types: **`logs`**, **`metrics`**, and **`changes`**.

- **Built-in sample cases:** The server already holds ten synthetic incidents with timestamps and p95 latency samples. It sends only the public fields and evidence records to the browser—expected answers and grading keys stay server-side.
- **Uploaded `.log` or `.txt` files:** You pick which source type the file represents. Every nonblank line (or a sample of them, for large files) becomes one evidence record with a unique ID (such as `R1`), the original filename, and the line number. Extra tabs and edge spaces are cleaned up; timestamps inside the line stay intact as part of the text.
- **Uploaded `.json` files:** Can include structured `time` fields (`HH:MM` UTC) and latency chart points (`series`). The latency chart is shown only when samples are provided.
- **Adding more files:** Checking **Add files to this upload** keeps your existing evidence IDs intact so earlier references stay consistent.

Both the browser **and** the server validate custom incidents using the same module ([incident-input.mjs](incident-input.mjs)): up to 60 records, up to 550 characters per record, and up to 64 KiB total. Text files can be up to 10 MiB because [sampling.mjs](sampling.mjs) reduces them in the browser before anything is sent; longer lines are shortened. Start from [examples/incident.json](examples/incident.json) to build your own.

## Step 2: Choose an action

Once an incident is loaded, you can do three things with it:

| Action | What happens behind the scenes | What you get back |
| --- | --- | --- |
| **Ask a question (Chat)** | Checks your question and up to 3 previous turns. If you ask a follow-up (using words like *"that"*, *"it"*, or *"why"*), the previous question and its citations help search for context. **Offline mode** returns either a rule-based summary (for broad questions like *"what happened?"*) or up to 2 matching records. **LLM mode** shortlists up to 10 records (named IDs, prior citations, semantic hits, and offline-rule findings) and asks the model to explain them in plain language. | Plain-language reply with clickable citation IDs, or a message saying the records do not answer that question |
| **Search evidence by meaning** | Uses the bundled **Model2Vec** embedding model ([model/](model/)) to convert both your search text and each record into numeric vectors, then orders records by how closely each search word matches a word in the record. Works fully offline. | Up to 3 closest records with similarity scores |
| **Run a full investigation** | Reads all three sources (`logs`, `metrics`, `changes`) through a tracked tool interface. **Offline mode** tests observations against 4 known failure patterns. **LLM mode** requires the model to call `read_evidence` for each unread source one step at a time, then pick a diagnosis, evidence IDs, and one verification step. | Ordered tool trace, headline diagnosis, verbatim cited observations, and a suggested next step |

> **No model training happens here:** TraceRoom only runs *inference* using existing pretrained weights (Model2Vec for search and, optionally, Qwen3-1.7B or another LLM for generative reasoning).

## Step 3: Validate the result before showing it

TraceRoom treats model output and evidence text as untrusted until they pass server-side checks:

- **For chat:** Every returned citation ID must come from the records actually supplied for that question (the shortlist). If you explicitly named a record ID (like `M1`) and the LLM forgot to cite it, the server falls back to quoting that requested record directly. Note that free-text chat phrasing is still an interpretation—always click a citation to verify it against the original record.
- **For full investigation reports:**
  - The server **quotes the exact source text** for every ID the engine selects. This stops the LLM from accidentally flipping a number or reversing a finding while paraphrasing.
  - A **specific diagnosis** must include **2 to 5 observations** from **at least 2 distinct source types** (for example, both `logs` and `metrics`).
  - An **inconclusive report** (`insufficient`) can include as few as **1 observation**.
  - Unknown diagnoses, invented citation IDs, repeated tool requests, or skipped sources cause validation to fail.
  - If the LLM fails or times out, TraceRoom reports an error clearly—it **never** silently falls back to pretending the offline engine succeeded.

## Step 4: Follow a real example

Consider the built-in **Checkout latency spike** case:

1. **The trap:** A deployment (`D1`: `checkout-api v39`) happened right before latency jumped. A naive timestamp rule would blame the deploy.
2. **What the records actually show:**
   - `L1` (logs): *"Database connection acquisition timed out after 2 seconds. Pool at capacity."*
   - `M1` (metrics): *"Pool usage reached 16/16 and waiting requests rose from 0 to 92."*
   - `L2` (logs): Old (`v38`) and new (`v39`) versions *both* saw timeouts at comparable rates—challenging the release explanation.
   - `M3` (metrics): Expanding the pool in a canary cut waiters by 84%.
3. **The result:** Both engines read `logs`, `metrics`, and `changes`, match the **database connection pool exhaustion** mechanism using `L1` and `M1`, and let you click any ID to inspect the proof. The report and evidence can be exported as Markdown.

**Now imagine what happens when evidence is missing:** If you upload a text file that only mentions *"request timed out"* with no capacity metrics, TraceRoom sees a symptom without a mechanism. The offline engine returns **insufficient evidence** and asks you to collect the missing source—instead of guessing. You can see this behavior tested in [challenges.mjs](challenges.mjs).

## Where evaluation fits

The evaluation scripts ([evaluate.mjs](evaluate.mjs) and [retrieval-eval.mjs](retrieval-eval.mjs)) feed labeled incidents through the **exact same investigation and search code** used by the web app. Expected diagnoses and required evidence IDs are never sent to the investigator or model prompt—they are checked strictly *after* the run finishes.

Read [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the exact rules, evaluation numbers, and limitations.
