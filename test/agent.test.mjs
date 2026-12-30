import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { cases, publicCase } from '../cases.mjs';
import { sources } from '../incident-input.mjs';
import { investigate } from '../agent.mjs';
import { evaluate } from '../evaluate.mjs';

const checkout = cases[0];
const config = { key: 'test', base: 'http://provider.test/v1', model: 'model-test' };
const validReport = {
  diagnosis: 'db-pool',
  evidenceIds: ['L1', 'M1'],
  nextStep: 'Compare a pool-capacity canary with the control.'
};

function fakeModel(turns) {
  let turn = 0;
  const requests = [];
  return {
    requests,
    async transport(url, options) {
      assert.equal(url, config.base + '/chat/completions');
      requests.push(JSON.parse(options.body));
      const message = turns[turn++];
      assert.ok(message, 'No unexpected extra model turn');
      return Response.json({ choices: [{ message }] });
    }
  };
}

function callSources(...names) {
  return {
    tool_calls: names.map((source) => ({
      id: 'call-' + source,
      type: 'function',
      function: { name: 'read_evidence', arguments: JSON.stringify({ source }) }
    }))
  };
}

test('the offline benchmark grades causes, retrieval and abstention', async () => {
  const result = await evaluate();
  assert.equal(result.correct, result.total);
  assert.equal(result.keyEvidence, result.total);
  assert.equal(result.validCitations, result.total);
  assert.equal(result.baselineCorrect, 3);
  assert.equal(result.rows.filter((row) => row.predicted === 'insufficient').length, 2);
});

test('fixture labels and key-evidence IDs stay outside the model prompt', async () => {
  assert.deepEqual(Object.keys(publicCase(checkout)), [
    'id',
    'title',
    'service',
    'prompt',
    'series'
  ]);
  const fake = fakeModel([
    callSources('changes', 'logs'),
    callSources('metrics'),
    { content: JSON.stringify(validReport) }
  ]);
  const streamed = [];
  const result = await investigate(checkout, {
    mode: 'llm',
    config,
    transport: fake.transport,
    emit: (step) => streamed.push(step)
  });
  assert.equal(result.diagnosis, validReport.diagnosis);
  assert.deepEqual(
    streamed.map((step) => step.tool),
    ['changes', 'logs', 'metrics']
  );
  assert.deepEqual(result.trace, streamed);
  for (const claim of result.claims) {
    assert.equal(
      claim.text,
      checkout.evidence.find((record) => record.id === claim.citations[0]).body
    );
  }
  assert.equal(JSON.parse(fake.requests[0].messages[1].content).expected, undefined);
  assert.equal(JSON.parse(fake.requests[0].messages[1].content).required, undefined);
  assert.deepEqual(fake.requests[1].tools[0].function.parameters.properties.source.enum, [
    'metrics'
  ]);
  assert.equal(fake.requests[2].tools, undefined);
  assert.equal(fake.requests[2].response_format.type, 'json_schema');
  assert.equal(fake.requests[2].messages.filter((message) => message.role === 'tool').length, 3);
});

test('a report with an invented citation is rejected', async () => {
  const badReport = structuredClone(validReport);
  badReport.evidenceIds[0] = 'L999';
  const fake = fakeModel([callSources(...sources), { content: JSON.stringify(badReport) }]);
  await assert.rejects(
    investigate(checkout, { mode: 'llm', config, transport: fake.transport }),
    /invalid report or cited unseen evidence/
  );
});

test('a diagnosis requires cited records from distinct sources', async () => {
  const badReport = structuredClone(validReport);
  badReport.evidenceIds[1] = 'L2';
  const fake = fakeModel([callSources(...sources), { content: JSON.stringify(badReport) }]);
  await assert.rejects(
    investigate(checkout, { mode: 'llm', config, transport: fake.transport }),
    /at least two evidence sources/
  );
});

test('the model may not finalize before checking all sources', async () => {
  const fake = fakeModel([callSources('logs'), { content: JSON.stringify(validReport) }]);
  await assert.rejects(
    investigate(checkout, { mode: 'llm', config, transport: fake.transport }),
    /before reading all evidence/
  );
});

test('tool calls are scoped to the known evidence sources', async () => {
  const fake = fakeModel([callSources('shell')]);
  await assert.rejects(
    investigate(checkout, { mode: 'llm', config, transport: fake.transport }),
    /Unknown evidence source/,
    inspect(fake.requests)
  );
});

test('repeated tool calls cannot burn through the model budget', async () => {
  const fake = fakeModel([callSources('logs'), callSources('logs')]);
  await assert.rejects(
    investigate(checkout, { mode: 'llm', config, transport: fake.transport }),
    /repeated an evidence request/
  );
});
