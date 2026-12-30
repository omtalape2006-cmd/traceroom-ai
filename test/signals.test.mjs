import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signals } from '../signals.mjs';
import { evaluateRetrieval } from '../retrieval-eval.mjs';

const [[, waits], [, exhausted]] = signals['db-pool'];
const [, [, retriesRose]] = signals['worker-retry'];

test('pool timeouts from common database clients are recognised', () => {
  for (const body of [
    'HikariPool-1 - Connection is not available, request timed out after 30000ms.',
    'QueuePool limit of size 5 overflow 10 reached, connection timed out, timeout 30.00',
    'Timed out fetching a new connection from the connection pool.',
    'The timeout period elapsed prior to obtaining a connection from the pool.',
    'Cannot get a connection, pool error Timeout waiting for idle object'
  ]) {
    assert.ok(waits(body), body);
  }
});

test('other connection failures are not mistaken for pool exhaustion', () => {
  for (const body of [
    'FATAL: sorry, too many clients already',
    'connect ECONNREFUSED 127.0.0.1:5432',
    'Request timed out'
  ]) {
    assert.ok(!waits(body), body);
  }
});

test('pool measurements must show a full database pool', () => {
  for (const [body, expected] of [
    ['Pool usage reached 16/16', true],
    ['pool usage 15/16', false],
    ['pool usage 0/0', false],
    ['Thread pool usage reached 8/8', false],
    ['HikariPool-1 - Pool stats (total=10, active=10, idle=0, waiting=25)', true],
    ['HikariPool-1 - Pool stats (total=10, active=10, idle=0, waiting=0)', false],
    ['hikaricp_connections_pending{pool="main"} 12.0', true],
    ['hikaricp_connections_pending{pool="main"} 0.0', false]
  ]) {
    assert.equal(exhausted(body), expected, body);
  }
});

test('retry growth accepts a range only when it rises', () => {
  assert.ok(retriesRose('Retry attempts rose from 10 to 120'));
  assert.ok(!retriesRose('Retry attempts rose from 120 to 10'));
});

test('search quality does not regress', () => {
  const { top1, top3, total } = evaluateRetrieval();
  assert.equal(total, 28);
  assert.ok(top1 >= 18 && top3 >= 27, top1 + ' top-1, ' + top3 + ' top-3');
});
