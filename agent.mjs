import { diagnoses } from './cases.mjs';
import { sources } from './incident-input.mjs';
import { offline } from './investigation/offline.mjs';
import { modelInvestigation } from './investigation/model.mjs';
import { modelConfig } from './provider.mjs';

function toolset(incident, emit) {
  const read = new Map();
  const trace = [];
  return {
    read,
    trace,
    async call(type) {
      if (!sources.includes(type)) {
        throw new Error('Unknown evidence source.');
      }
      const result = incident.evidence.filter((item) => item.type === type);
      read.set(type, result);
      const step = { tool: type, count: result.length, ids: result.map((item) => item.id) };
      trace.push(step);
      await emit(step);
      return result;
    }
  };
}

function validateReport(report, evidence) {
  const byId = new Map(evidence.map((item) => [item.id, item]));
  const valid =
    report &&
    typeof report.diagnosis === 'string' &&
    Object.hasOwn(diagnoses, report.diagnosis) &&
    typeof report.nextStep === 'string' &&
    report.nextStep.trim() &&
    report.nextStep.length <= 600 &&
    Array.isArray(report.claims) &&
    report.claims.length >= (report.diagnosis === 'insufficient' ? 1 : 2) &&
    report.claims.length <= 5 &&
    report.claims.every(
      (claim) =>
        claim &&
        typeof claim.text === 'string' &&
        claim.text.trim() &&
        claim.text.length <= 600 &&
        Array.isArray(claim.citations) &&
        claim.citations.length > 0 &&
        claim.citations.length <= 6 &&
        claim.citations.every((id) => byId.has(id))
    );
  if (!valid) {
    throw new Error('The investigation returned an invalid report or cited unseen evidence.');
  }
  const supportingSources = new Set(
    report.claims.flatMap((claim) => claim.citations.map((id) => byId.get(id).type))
  );
  if (report.diagnosis !== 'insufficient' && supportingSources.size < 2) {
    throw new Error('A diagnosis needs citations from at least two evidence sources.');
  }
}

export async function investigate(
  incident,
  {
    mode = 'offline',
    config = modelConfig(),
    emit = async () => {},
    transport = fetch,
    signal = AbortSignal.timeout(300_000)
  } = {}
) {
  const started = performance.now();
  const tools = toolset(incident, emit);
  if (!['offline', 'llm'].includes(mode)) {
    throw new Error('Invalid investigation mode.');
  }
  if (mode === 'llm' && !config) {
    throw new Error('Configure a model provider to use LLM mode.');
  }
  const report =
    mode === 'llm'
      ? await modelInvestigation(incident, tools, config, transport, signal)
      : await offline(tools, incident.series);
  const evidence = [...tools.read.values()].flat();
  validateReport(report, evidence);
  return {
    ...report,
    headline: diagnoses[report.diagnosis],
    mode,
    trace: tools.trace,
    evidence,
    elapsedMs: Math.round(performance.now() - started)
  };
}
