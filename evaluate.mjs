import { challengeCases } from './challenges.mjs';
import { cases } from './cases.mjs';
import { localProvider, modelConfig } from './provider.mjs';
import { pathToFileURL } from 'node:url';
import { investigate } from './agent.mjs';

function grade(incident, result) {
  const used = new Set(result.claims.flatMap((claim) => claim.citations));
  const retrieved = new Set(result.trace.flatMap((step) => step.ids));
  return {
    correct: result.diagnosis === incident.expected,
    keyEvidence: incident.required.every((id) => used.has(id)),
    validCitations: used.size > 0 && [...used].every((id) => retrieved.has(id))
  };
}

function baseline(incident) {
  const typical = (incident.series[0].value + incident.series[1].value) / 2;
  const onset = incident.series
    .slice(2)
    .find((sample) => sample.value > 0 && sample.value >= 2 * typical);
  if (!onset) {
    return 'insufficient';
  }
  const minute = (stamp) => Number(stamp.slice(0, 2)) * 60 + Number(stamp.slice(3));
  const end = minute(onset.time);
  return incident.evidence.some(
    (item) => item.type === 'changes' && minute(item.time) >= end - 10 && minute(item.time) <= end
  )
    ? 'bad-release'
    : 'insufficient';
}

export async function evaluate(mode = 'offline', options = {}, incidents = cases) {
  const rows = [];
  for (const incident of incidents) {
    try {
      const result = await investigate(incident, { ...options, mode });
      rows.push({
        case: incident.id,
        expected: incident.expected,
        predicted: result.diagnosis,
        baselineCorrect: baseline(incident) === incident.expected,
        ...grade(incident, result)
      });
    } catch (error) {
      rows.push({
        case: incident.id,
        expected: incident.expected,
        predicted: 'error',
        baselineCorrect: baseline(incident) === incident.expected,
        correct: false,
        keyEvidence: false,
        validCitations: false,
        error: error.message
      });
    }
  }
  return {
    mode,
    total: incidents.length,
    correct: rows.filter((row) => row.correct).length,
    keyEvidence: rows.filter((row) => row.keyEvidence).length,
    validCitations: rows.filter((row) => row.validCitations).length,
    baselineCorrect: rows.filter((row) => row.baselineCorrect).length,
    rows
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.argv.includes('--local');
  const mode = local || process.argv.includes('--llm') ? 'llm' : 'offline';
  const config = local ? localProvider : modelConfig();
  let incidents = process.argv.includes('--challenge') ? challengeCases() : cases;
  const filter = process.argv.indexOf('--case');
  if (filter !== -1) {
    incidents = incidents.filter((incident) => incident.id === process.argv[filter + 1]);
  }
  if (!incidents.length) {
    console.error('Choose an existing case ID from the selected suite.');
    process.exitCode = 1;
  } else if (mode === 'llm' && !config) {
    console.error('Configure a model provider before running the live benchmark.');
    process.exitCode = 1;
  } else {
    const result = await evaluate(mode, { config }, incidents);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.table(result.rows);
      console.log(
        result.correct +
          '/' +
          result.total +
          ' diagnoses | ' +
          result.keyEvidence +
          '/' +
          result.total +
          ' key evidence | ' +
          result.validCitations +
          '/' +
          result.total +
          ' citation validity | ' +
          result.baselineCorrect +
          '/' +
          result.total +
          ' timestamp baseline'
      );
    }
    if (
      result.rows.some((row) => row.error) ||
      (process.argv.includes('--check') &&
        [result.correct, result.validCitations, result.keyEvidence].some(
          (count) => count !== result.total
        ))
    ) {
      process.exitCode = 1;
    }
  }
}
