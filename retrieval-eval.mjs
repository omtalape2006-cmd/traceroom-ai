import { pathToFileURL } from 'node:url';
import { cases } from './cases.mjs';
import { rankEvidence } from './retrieval.mjs';

const original = [
  ['checkout', 'Did expanding capacity reduce the wait?', 'M3'],
  ['checkout', 'Was query processing itself unusually expensive?', 'M2'],
  ['catalog', 'Did coordinating refreshes improve cache performance?', 'M3'],
  ['dispatch', 'Were more fresh jobs being submitted?', 'M2'],
  ['billing', 'What happened to failures after reverting?', 'M2'],
  ['inventory', 'Were the warnings associated with user requests?', 'L2'],
  ['gateway', 'Why are spans and version information unavailable?', 'L2'],
  ['accounts', 'Did identical inputs succeed on the older build?', 'L2']
];

// Written before the current ranking method was chosen, and used to compare candidates.
const additional = [
  ['checkout', 'Which release went out before the slowdown?', 'D1'],
  ['checkout', 'How many callers were queued for the pool?', 'M1'],
  ['checkout', 'Do both versions show the same problem?', 'L2'],
  ['catalog', 'How far did the hit rate drop?', 'M1'],
  ['catalog', 'Was the origin rate limiting us?', 'L3'],
  ['catalog', 'Did load on the origin go up?', 'M2'],
  ['dispatch', 'Did the downstream service return errors?', 'L1'],
  ['dispatch', 'How large did the queue get?', 'M1'],
  ['dispatch', 'What were workers busy doing?', 'L3'],
  ['billing', 'Which field broke the serializer?', 'L1'],
  ['billing', 'What was the error percentage in the new version?', 'M1'],
  ['inventory', 'Who changed the pool limit?', 'D1'],
  ['inventory', 'Did waiting requests clear after the fix?', 'M2'],
  ['search', 'What was done to spread out expiration?', 'D2'],
  ['search', 'Were there duplicate lookups?', 'L2'],
  ['reports', 'Did slowing down retries help the backlog?', 'M2'],
  ['reports', 'What occupied the worker slots?', 'L2'],
  ['accounts', 'When was the canary reverted?', 'D2'],
  ['media', 'Are any logs missing?', 'L2'],
  ['media', 'Was there a configuration change?', 'D1']
];

export function evaluateRetrieval(questions = [...original, ...additional]) {
  const rows = questions.map(([id, question, target]) => {
    const { evidence } = cases.find((item) => item.id === id);
    const hits = rankEvidence(question, evidence);
    return {
      case: id,
      question,
      target,
      rank: hits.findIndex((hit) => hit.id === target) + 1,
      first: hits[0].id
    };
  });
  const total = rows.length;
  return {
    total,
    top1: rows.filter((row) => row.rank === 1).length,
    top3: rows.filter((row) => row.rank <= 3).length,
    mrr: rows.reduce((sum, row) => sum + 1 / row.rank, 0) / total,
    rows
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, questions] of Object.entries({ original, additional })) {
    const result = evaluateRetrieval(questions);
    console.table(result.rows);
    console.log(
      '%s | Top 1: %d/%d | Top 3: %d/%d | MRR: %s',
      name,
      result.top1,
      result.total,
      result.top3,
      result.total,
      result.mrr.toFixed(3)
    );
  }
}
