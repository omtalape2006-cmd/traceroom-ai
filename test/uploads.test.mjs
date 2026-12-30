import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addTextSources } from '../incident-input.mjs';
import { investigate } from '../agent.mjs';

test('terminal color codes are removed without shifting line numbers', () => {
  const text = '\x1b[0m\n\x1b[1;31mERROR\x1b[0m\tpool exhausted\nplain [31m text';
  const { evidence } = addTextSources([{ name: 'color.log', text }], 'logs');
  assert.deepEqual(
    evidence.map(({ body, line }) => ({ body, line })),
    [
      { body: 'ERROR pool exhausted', line: 2 },
      { body: 'plain [31m text', line: 3 }
    ]
  );
});

test('other control characters are still rejected', () => {
  assert.throws(
    () => addTextSources([{ name: 'binary.log', text: 'a\u0000b' }], 'logs'),
    /single line/
  );
});

test('a long filename gets a shortened title and keeps its full provenance', () => {
  const name = 'a'.repeat(120) + '.log';
  const incident = addTextSources([{ name, text: 'Request accepted' }], 'logs');
  assert.equal(incident.title, 'a'.repeat(99) + '…');
  assert.equal(incident.evidence[0].file, name);
});

const quiet = (count) =>
  Array.from({ length: count }, (_, i) => 'INFO GET /orders/' + i + ' 200 in ' + (i % 90) + 'ms');

test('a large log keeps rare failures and leaves room for other sources', () => {
  const lines = quiet(5000);
  lines[1200] = 'INFO GET /orders/9 500 in 12ms';
  lines[2500] = 'java.lang.NullPointerException at Orders.load';
  lines[3700] = 'WARN cache is degraded';
  const incident = addTextSources([{ name: 'app.log', text: lines.join('\n') }], 'logs');
  assert.ok(incident.evidence.length <= 20);
  assert.equal(incident.omitted, 5000 - incident.evidence.length);
  assert.match(incident.prompt, new RegExp(incident.omitted + ' other lines were left out'));
  const kept = incident.evidence.map((record) => record.line);
  assert.deepEqual(kept, kept.toSorted((a, b) => a - b));
  for (const line of [1201, 2501, 3701]) {
    assert.ok(kept.includes(line), 'line ' + line + ' is kept');
  }
  const more = addTextSources([{ name: 'm.txt', text: 'CPU 40%' }], 'metrics', incident);
  assert.equal(more.omitted, incident.omitted);
});

test('sampled logs and metrics still reach the right diagnosis', async () => {
  const lines = quiet(5000);
  lines[2500] = 'HikariPool-1 - Connection is not available, request timed out after 30000ms.';
  const usage = Array.from({ length: 500 }, (_, i) => 'pool usage ' + (i === 250 ? 16 : i % 15) + '/16');
  const logs = addTextSources([{ name: 'app.log', text: lines.join('\n') }], 'logs');
  const both = addTextSources([{ name: 'm.txt', text: usage.join('\n') }], 'metrics', logs);
  const report = await investigate(both);
  assert.equal(report.diagnosis, 'db-pool');
  assert.deepEqual(
    report.claims.slice(0, 2).map((claim) => claim.text),
    [lines[2500], 'pool usage 16/16']
  );
});

test('uploads that fit are kept whole, overlong lines are shortened, full incidents are refused', () => {
  const full = addTextSources([{ name: 'a.log', text: quiet(60).join('\n') }], 'logs');
  assert.equal(full.evidence.length, 60);
  assert.equal(full.omitted, undefined);
  assert.throws(
    () => addTextSources([{ name: 'b.log', text: 'one more' }], 'logs', full),
    /already has 60 records/
  );
  const long = addTextSources([{ name: 'c.log', text: 'x'.repeat(900) }], 'logs');
  assert.equal(long.evidence[0].body, 'x'.repeat(549) + '…');
});
