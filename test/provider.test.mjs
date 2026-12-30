import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases } from '../cases.mjs';
import { investigate } from '../agent.mjs';
import { requestCompletion } from '../provider.mjs';

const config = { base: 'http://provider.test/v1', model: 'test' };
const complete = (response) =>
  requestCompletion(config, {}, new AbortController().signal, async () => response);

test('a non-JSON provider response produces an actionable error', async () => {
  await assert.rejects(complete(new Response('<html>Sign in</html>')), /not JSON.*base URL/);
  await assert.rejects(complete(new Response('null')), /empty response/);
});

test('cancellation while reading a provider response is not reported as bad JSON', async () => {
  const body = new ReadableStream({
    start: (controller) => controller.error(new DOMException('Stopped', 'AbortError'))
  });
  await assert.rejects(complete(new Response(body)), { name: 'AbortError' });
});

test('unreadable tool arguments produce a clear investigation error', async () => {
  for (const args of ['{"source":', 'null']) {
    const message = {
      tool_calls: [{ id: 'call-1', function: { name: 'read_evidence', arguments: args } }]
    };
    await assert.rejects(
      investigate(cases[0], {
        mode: 'llm',
        config,
        transport: async () => Response.json({ choices: [{ message }] })
      }),
      /unreadable tool arguments/
    );
  }
});
