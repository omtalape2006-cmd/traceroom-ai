# What happens to an incident in TraceRoom?

An incident enters once in the browser. From there, the user can ask a question, search for an observation, or request a full diagnosis. Each path returns evidence IDs that open the original records.

```mermaid
flowchart TD
    A[Sample incident or uploaded files] --> B[Normalize evidence in the browser]
    B --> C[Select incident and action]
    C --> D[Server resolves sample or validates custom incident]
    D --> E[Chat with short conversation history]
    D --> F[Semantic evidence search]
    D --> G[Full investigation]
    E --> H[Select records and validate answer citations]
    F --> I[Rank records by cosine similarity]
    G --> J[Read logs, metrics and changes]
    J --> K[Select diagnosis and validate cited observations]
    H --> L[Browser opens cited evidence]
    I --> L
    K --> L
    K --> M[Optional Markdown export]
```

## 1. Capture and normalize

For a built-in case, the server supplies the incident and its records. For text uploads, the user chooses logs, metric notes, or change records. Each nonblank line becomes a record with a unique ID, filename, and original line number. Tabs and surrounding whitespace are normalized. Time strings inside raw lines remain part of the text. Structured JSON can provide separate timestamps and a latency series. The chart appears when samples are present.

The browser validates the input before replacing the selected case. The server independently validates custom incidents on receipt. It accepts up to 60 records, each with up to 550 characters of evidence text. A valid append retains existing evidence IDs so that source references stay meaningful within the assembled incident. [Input contract](incident-input.mjs) · [Example incident](examples/incident.json)

## 2. Choose an action

| Action | Processing | Result |
| --- | --- | --- |
| Ask a question | Validate question and history. For a follow-up, use the previous turn to help retrieve relevant records. LLM chat shortlists at most ten records using named IDs, prior references, semantic matches and observations from the offline investigator. The model answers from this context. Offline chat can return a rule-based summary or matching observations. | Plain-language reply with validated citation IDs, or an insufficient-evidence message |
| Search evidence | Tokenize the query and record text with the bundled Model2Vec vocabulary. Sum the learned token vectors, normalize each vector, and rank by their dot product. | Up to three matching records |
| Run a report | Read logs, metrics, and changes. The offline engine compares observations with four known mechanisms. In LLM mode, each tool turn must read at least one previously unread source. Once all three have been read, one final model request selects the diagnosis, evidence IDs, and a verification step. | Tool trace, diagnosis, verbatim observations, citations, and next step |

## 3. Check the result

Chat citations must belong to the records supplied for that question. If the model omits an explicitly requested ID, the chat path can return the original requested observation. A free-text chat explanation is still an interpretation that the reader can check.

For reports, the server constructs observations from the source text. A specific diagnosis requires two to five cited observations and at least two distinct source types across the report. An inconclusive report can have one observation. Unknown diagnoses, repeated or unavailable model tool requests, and invalid citations fail validation. A failed model request produces an error for that engine.

## 4. Inspect one real execution path

In the synthetic **Checkout latency spike** case, L1 records database connection acquisition timeouts. M1 records all 16 pool slots occupied and 92 waiting requests. Together they satisfy the offline database-pool rule. Clicking M1 opens that measurement. L2 provides an independent comparison showing that old and new application versions both experienced timeouts. The full report and its evidence can be downloaded from the report panel.

If the same question arrives with a text file containing only a timeout, the investigator has a symptom and lacks the capacity measurement. The offline report returns an inconclusive diagnosis and asks for more evidence. That difference is exercised by the altered-incident benchmark. [Rules](investigation/offline.mjs) · [Challenge cases](challenges.mjs)

## Where evaluation fits

Evaluation feeds labelled incidents through the same investigation service and scores the returned diagnosis and citations afterward. The expected label is kept out of the model prompt. Search is graded separately by the rank of an authored target record. TraceRoom uses pretrained models for inference and performs no training during this pipeline. [Evaluation and limitations](PROJECT_CONTEXT.md)
