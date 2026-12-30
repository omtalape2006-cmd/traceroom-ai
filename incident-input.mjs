// Shared by the file importer and the HTTP API. Return only the public schema.
export const maxInputBytes = 65536;
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const sources = ['logs', 'metrics', 'changes'];

export class InputError extends Error {}

function field(value, name, limit) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > limit ||
    /[\u0000-\u001f]/.test(value)
  ) {
    throw new InputError(name + ' must be a single line of 1–' + limit + ' characters.');
  }
  return value.trim();
}

function time(value) {
  if (typeof value !== 'string' || !clockTime.test(value)) {
    throw new InputError('Times must use HH:MM in UTC.');
  }
  return value;
}

export function parseIncident(input) {
  if (!input || typeof input !== 'object') {
    throw new InputError('Expected an incident JSON object.');
  }
  const title = field(input.title, 'Title', 100);
  const service = field(input.service, 'Service', 60);
  const prompt = field(input.prompt, 'Investigation question', 500);
  if (!Array.isArray(input.series) || input.series.length === 1 || input.series.length > 96) {
    throw new InputError(
      'Provide 2–96 latency samples, or an empty series for a log-only incident.'
    );
  }
  const series = input.series.map((point) => {
    const stamp = time(point?.time);
    if (!Number.isFinite(point.value) || point.value < 0 || point.value > 86400000) {
      throw new InputError('Latency values must be finite milliseconds between 0 and 86400000.');
    }
    return { time: stamp, value: point.value };
  });
  if (series.some((point, i) => i > 0 && point.time <= series[i - 1].time)) {
    throw new InputError('Latency samples must be in increasing order on one UTC day.');
  }
  if (!Array.isArray(input.evidence) || !input.evidence.length || input.evidence.length > 60) {
    throw new InputError('Provide 1–60 evidence records.');
  }
  const ids = new Set();
  const evidence = input.evidence.map((item) => {
    if (
      typeof item?.id !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(item.id) ||
      ids.has(item.id)
    ) {
      throw new InputError('Each record needs a unique short ID beginning with a letter.');
    }
    if (!sources.includes(item.type)) {
      throw new InputError('Evidence types are logs, metrics, or changes.');
    }
    ids.add(item.id);
    const record = {
      id: item.id,
      type: item.type,
      time: item.time == null ? null : time(item.time),
      body: field(item.body, 'Evidence text', 550)
    };
    if (item.file !== undefined) {
      record.file = field(item.file, 'Filename', 180);
      if (!Number.isSafeInteger(item.line) || item.line < 1) {
        throw new InputError('File line numbers must be positive integers.');
      }
      record.line = item.line;
    }
    return record;
  });
  return { id: 'custom', title, service, prompt, series, evidence };
}

export function addTextSources(files, type, previous) {
  const records = [...(previous?.evidence ?? [])];
  const usedIds = new Set(records.map((record) => record.id));
  let nextId = records.length + 1;
  for (const file of files) {
    let added = 0;
    const lines = file.text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) {
        continue;
      }
      const body = line.replace(/\t/g, ' ').trim();
      if (body.length > 550) {
        throw new InputError(file.name + ', line ' + (index + 1) + ' exceeds 550 characters.');
      }
      if (records.length >= 60) {
        throw new InputError('Use up to 60 nonblank lines per incident.');
      }
      while (usedIds.has('R' + nextId)) {
        nextId++;
      }
      records.push({
        id: 'R' + nextId++,
        type,
        time: null,
        body,
        file: file.name,
        line: index + 1
      });
      added++;
    }
    if (!added) {
      throw new InputError(file.name + ' contains no nonblank lines.');
    }
  }
  const names = new Set(records.map((record) => record.file));
  const incident = parseIncident({
    title: files.length === 1 && names.size === 1 ? files[0].name : 'Uploaded incident',
    service: 'uploaded files',
    prompt: 'What happened in these records, and what evidence supports that explanation?',
    series: [],
    evidence: records
  });
  if (new TextEncoder().encode(JSON.stringify(incident)).length > maxInputBytes) {
    throw new InputError('The combined incident exceeds 64 KiB.');
  }
  return incident;
}
