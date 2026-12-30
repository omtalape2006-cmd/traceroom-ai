import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addTextSources } from '../incident-input.mjs';
import { answerQuestion } from '../chat.mjs';

const incident = addTextSources(
  [{ name: 'service.log', text: 'Request accepted\n\nDatabase connection acquisition timed out.' }],
  'logs'
);
const ask = (question, history = []) => ({ question, history });

test('plain logs preserve line provenance and accept additional metric files', () => {
  const more = addTextSources(
    [{ name: 'db.txt', text: 'Pool usage reached 8/8.' }],
    'metrics',
    incident
  );
  assert.deepEqual(more.series, []);
  assert.equal(more.evidence[1].line, 3);
  assert.equal(more.evidence[2].type, 'metrics');
  assert.equal(more.evidence[2].time, null);
  assert.equal(incident.evidence.length, 2);
  assert.throws(() => addTextSources([{ name: 'empty.log', text: '\n' }], 'logs'), /nonblank/);
});

test('offline follow-up can refer to an observation from the previous turn', async () => {
  const question = 'Explain R2';
  const first = await answerQuestion(incident, ask(question), { mode: 'offline' });
  assert.equal(first.citations[0], 'R2');
  const followup = await answerQuestion(
    incident,
    ask('What does that mean?', [{ question, ...first }]),
    { mode: 'offline' }
  );
  assert.ok(followup.citations.includes('R2'));
});

test('LLM chat supplies conversation context and checks citations against retrieved records', async () => {
  const history = [
    { question: 'Which request failed?', answer: 'Acquisition timed out.', citations: ['R2'] }
  ];
  const options = {
    mode: 'llm',
    config: { base: 'http://model.test', model: 'test' },
    signal: new AbortController().signal
  };
  function transport(citations) {
    return async (_url, req) => {
      const context = JSON.parse(JSON.parse(req.body).messages[1].content);
      assert.deepEqual(context.recentTurns, history);
      assert.ok(context.records.some((record) => record.id === 'R2'));
      return Response.json({
        choices: [
          { message: { content: JSON.stringify({ answer: 'Acquisition timed out.', citations }) } }
        ]
      });
    };
  }
  const reply = await answerQuestion(incident, ask('What does that mean?', history), {
    ...options,
    transport: transport(['R2'])
  });
  assert.deepEqual(reply.citations, ['R2']);
  await assert.rejects(
    answerQuestion(incident, ask('What does that mean?', history), {
      ...options,
      transport: transport(['X9'])
    }),
    /source checks/
  );
});

test('appending files preserves imported evidence IDs that use the next generated number', () => {
  const input = { ...incident, evidence: [{ ...incident.evidence[0], id: 'R2' }] };
  const result = addTextSources(
    [{ name: 'metric.txt', text: 'Pool usage reached 8/8.' }],
    'metrics',
    input
  );
  assert.deepEqual(
    result.evidence.map((item) => item.id),
    ['R2', 'R3']
  );
});
