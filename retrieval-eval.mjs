import { pathToFileURL } from 'node:url';
import { cases } from './cases.mjs';
import { rankEvidence } from './retrieval.mjs';

const questions = [
  ['checkout', 'Did expanding capacity reduce the wait?', 'M3'],
  ['checkout', 'Was query processing itself unusually expensive?', 'M2'],
  ['catalog', 'Did coordinating refreshes improve cache performance?', 'M3'],
  ['dispatch', 'Were more fresh jobs being submitted?', 'M2'],
  ['billing', 'What happened to failures after reverting?', 'M2'],
  ['inventory', 'Were the warnings associated with user requests?', 'L2'],
  ['gateway', 'Why are spans and version information unavailable?', 'L2'],
  ['accounts', 'Did identical inputs succeed on the older build?', 'L2']
];

function evaluateRetrieval() {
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
  const result = evaluateRetrieval();
  console.table(result.rows);
  console.log(
    'Top 1: %d/%d | Top 3: %d/%d | MRR: %s',
    result.top1,
    result.total,
    result.top3,
    result.total,
    result.mrr.toFixed(3)
  );
}
