import { rankEvidence } from '../retrieval.mjs';
import { diagnoses } from '../cases.mjs';
import { sources } from '../incident-input.mjs';
import { discounted, signals } from '../signals.mjs';

const actions = {
  'db-pool': 'Measure acquisition wait time and compare a pool-capacity canary against a control.',
  'cache-stampede':
    'Compare cache hit rate and origin load after testing staggered expiry or per-key refresh coalescing.',
  'worker-retry': 'Compare queue age and duplicate attempts after testing retry backoff.',
  'bad-release':
    'Compare matched requests across versions and track the error rate in the rollback cohort.',
  insufficient:
    'Restore upstream telemetry and collect matched affected and healthy requests before attributing cause.'
};

const contextQueries = {
  'db-pool':
    'did the pool size canary decrease waiting requests and restore database connection latency?',
  'cache-stampede':
    'cache expiration jitter and coalescing restored origin load after synchronized expiry',
  'worker-retry':
    'delayed retries backoff canary reduced queue depth while downstream errors continued',
  'bad-release': 'rollback to the old version fixed error rates in the failing release cohort'
};

export async function offline(tools, series) {
  const logs = await tools.call('logs');
  const metrics = await tools.call('metrics');
  const changes = await tools.call('changes');
  const records = { logs, metrics, changes };
  const all = [...logs, ...metrics, ...changes];
  const current = Object.fromEntries(
    sources.map((type) => [
      type,
      records[type].filter(
        (item) =>
          (!series.length ||
            (item.time && item.time >= series[0].time && item.time <= series.at(-1).time)) &&
          !discounted(item.body)
      )
    ])
  );
  const matches = [];
  for (const [key, requirements] of Object.entries(signals)) {
    const support = requirements.map(([type, test]) => current[type].find((item) => test(item.body)));
    if (support.every(Boolean)) {
      matches.push({ key, support });
    }
  }
  const match = matches.length === 1 ? matches[0] : null;
  const diagnosis = match?.key ?? 'insufficient';
  let selected;
  let nextStep = actions[diagnosis];
  if (match) {
    selected = [...new Set(match.support)];
    const other = all.filter((item) => !selected.includes(item));
    const [nearest] = rankEvidence(contextQueries[diagnosis], other);
    if (nearest && nearest.score > 0.35) {
      selected.push(other.find((item) => item.id === nearest.id));
    }
  } else if (matches.length > 1) {
    selected = matches.slice(0, 2).flatMap((candidate) => candidate.support.slice(0, 2));
    nextStep =
      'Compare affected requests by time and cohort to distinguish ' +
      matches.map((candidate) => diagnoses[candidate.key].toLowerCase()).join(' and ') +
      '.';
  } else {
    const gap = logs.find((item) => /collector disconnected|sampled out/i.test(item.body));
    selected = [gap ?? logs[0], metrics[0], changes[0]].filter(Boolean);
    if (!logs.length || !metrics.length) {
      nextStep =
        'Collect ' +
        [!logs.length && 'service logs', !metrics.length && 'dependency metrics']
          .filter(Boolean)
          .join(' and ') +
        ' for the affected interval and compare them with a healthy cohort.';
    }
  }
  return {
    diagnosis,
    claims: [...new Set(selected)].map((item) => ({ text: item.body, citations: [item.id] })),
    nextStep
  };
}
