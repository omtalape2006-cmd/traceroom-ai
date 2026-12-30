import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.mjs';
import { investigate } from '../agent.mjs';
import { parseIncident } from '../incident-input.mjs';
import { rankEvidence } from '../retrieval.mjs';
import { challengeCases } from '../challenges.mjs';
import { evaluate } from '../evaluate.mjs';

const example = JSON.parse(await readFile(new URL('../examples/incident.json', import.meta.url)));
const server = createApp(null);
let base;
before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => new Promise((resolve) => server.close(resolve)));

function post(path, body, headers = {}) {
  return fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body
  });
}

test('imported cases discard evaluator metadata and share the normal investigation stream', async () => {
  const response = await post(
    '/api/investigate?case=custom',
    JSON.stringify({ ...example, expected: 'bad-release' })
  );
  assert.equal(response.status, 200);
  const events = (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    events.map((event) => event.type),
    ['step', 'step', 'step', 'report']
  );
  assert.equal(events.at(-1).value.diagnosis, 'db-pool');
  assert.equal(parseIncident({ ...example, expected: 'bad-release' }).expected, undefined);
  assert.equal((await (await fetch(base + '/api/cases')).json()).cases.length, 10);
});

test('single-record incidents can produce a cited inconclusive report', async () => {
  const result = await investigate(
    parseIncident({ ...example, evidence: example.evidence.slice(-1) })
  );
  assert.equal(result.diagnosis, 'insufficient');
  assert.deepEqual(result.claims[0].citations, ['CHG4']);
  assert.match(result.nextStep, /service logs and dependency metrics/);
});

test('invalid or oversized import returns a usable client error before streaming begins', async () => {
  const badBodies = [
    '{',
    'x'.repeat(66000),
    JSON.stringify({ ...example, series: example.series.toReversed() }),
    JSON.stringify({ ...example, evidence: [example.evidence[0], example.evidence[0]] })
  ];
  for (const body of badBodies) {
    const response = await post('/api/investigate?case=custom', body);
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
});

test('search ranks local incident records with reproducible semantic similarity', async () => {
  const query = 'waiting for a database connection';
  const response = await post(
    '/api/search?case=custom&q=' + encodeURIComponent(query),
    JSON.stringify(example)
  );
  const { matches } = await response.json();
  assert.equal(matches.length, 3);
  assert.deepEqual(matches, rankEvidence(query, example.evidence));
  assert.ok(matches.every((hit) => example.evidence.some((record) => record.id === hit.id)));
  const ranking = rankEvidence(query, [
    { id: 'A', body: 'Pool saturation blocked the SQL requests.' },
    { id: 'B', body: 'Dashboard colors changed.' }
  ]);
  assert.equal(ranking[0].id, 'A');
  assert.ok(ranking[0].score > ranking[1].score);
});

test('the challenge suite exercises altered causes, competing evidence, and record identity', async () => {
  const result = await evaluate('offline', {}, challengeCases());
  assert.equal(result.total, 8);
  assert.equal(result.correct, 8);
  assert.equal(result.keyEvidence, 8);
  const res = await fetch(base + '/api/evaluation?suite=challenge');
  assert.deepEqual(await res.json(), result);
});

test('the API rejects requests from another browser origin and unavailable models', async () => {
  assert.equal(
    (await post('/api/investigate?case=checkout', undefined, { Origin: 'https://example.org' }))
      .status,
    403
  );
  assert.equal((await post('/api/investigate?case=checkout&mode=llm')).status, 400);
  assert.equal((await post('/api/search?case=checkout&q=')).status, 400);
});

test('a provider failure is reported and never converted into offline success', async () => {
  await assert.rejects(
    investigate(parseIncident(example), {
      mode: 'llm',
      config: { base: 'http://localhost/v1', model: 'test' },
      transport: async () => new Response(null, { status: 429 })
    }),
    /HTTP 429/
  );
});

test('historical measurements outside the chart interval cannot establish the current cause', async () => {
  const incident = parseIncident(example);
  incident.evidence[1].time = '07:00';
  const result = await investigate(incident);
  assert.equal(result.diagnosis, 'insufficient');
});

test(
  'cancelling an HTTP investigation aborts the upstream model request',
  { timeout: 5000 },
  async () => {
    const { createServer } = await import('node:http');
    const provider = createServer();
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const app = createApp({ base: 'http://127.0.0.1:' + provider.address().port, model: 'test' });
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    try {
      const upstreamClosed = new Promise((resolve) =>
        provider.once('request', (_req, res) => res.on('close', resolve))
      );
      const reached = once(provider, 'request');
      const abort = new AbortController();
      await fetch(
        'http://127.0.0.1:' + app.address().port + '/api/investigate?case=checkout&mode=llm',
        { method: 'POST', signal: abort.signal }
      );
      await reached;
      abort.abort();
      await upstreamClosed;
    } finally {
      for (const listener of [app, provider]) {
        listener.closeAllConnections();
        await new Promise((resolve) => listener.close(resolve));
      }
    }
  }
);
