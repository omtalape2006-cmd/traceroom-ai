import { sampleLines } from './sampling.mjs';

// Shared by the file importer and the HTTP API. Return only the public schema.
export const maxInputBytes = 65536;
export const maxTextBytes = 10 * 1024 * 1024;
const maxRecords = 60;
const bodyLimit = 550;
// A sampled upload leaves room for the other two evidence sources.
const sampleSize = 20;
// Terminal styling such as colors, which many loggers write into their files.
const ansiCodes = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const titleLimit = 100;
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
  const title = field(input.title, 'Title', titleLimit);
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
  if (!Array.isArray(input.evidence) || !input.evidence.length || input.evidence.length > maxRecords) {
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
      body: field(item.body, 'Evidence text', bodyLimit)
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
  const incident = { id: 'custom', title, service, prompt, series, evidence };
  if (input.omitted !== undefined) {
    if (!Number.isSafeInteger(input.omitted) || input.omitted < 0) {
      throw new InputError('The omitted line count must be a nonnegative integer.');
    }
    if (input.omitted) {
      incident.omitted = input.omitted;
    }
  }
  return incident;
}

function fileTitle(name) {
  return name.length > titleLimit ? name.slice(0, titleLimit - 1) + '…' : name;
}

function readLines(file) {
  const lines = [];
  for (const [index, line] of file.text
    .replace(/^\uFEFF/, '')
    .split(/\r\n?|\n/)
    .entries()) {
    const text = line.replace(ansiCodes, '').replace(/\t/g, ' ').trim();
    if (text) {
      const body = text.length > bodyLimit ? text.slice(0, bodyLimit - 1) + '…' : text;
      lines.push({ body, file: file.name, line: index + 1 });
    }
  }
  if (!lines.length) {
    throw new InputError(file.name + ' contains no nonblank lines.');
  }
  return lines;
}

export function addTextSources(files, type, previous) {
  const records = [...(previous?.evidence ?? [])];
  const usedIds = new Set(records.map((record) => record.id));
  const room = maxRecords - records.length;
  if (!room) {
    throw new InputError(
      'This incident already has ' + maxRecords + ' records. Start a new upload to add more files.'
    );
  }
  const lines = files.flatMap(readLines);
  const kept =
    lines.length > room ? sampleLines(lines, type, Math.min(room, sampleSize)) : lines;
  const omitted = (previous?.omitted ?? 0) + lines.length - kept.length;
  let nextId = records.length + 1;
  for (const line of kept) {
    while (usedIds.has('R' + nextId)) {
      nextId++;
    }
    records.push({ id: 'R' + nextId++, type, time: null, ...line });
  }
  const names = new Set(records.map((record) => record.file));
  const incident = parseIncident({
    title: files.length === 1 && names.size === 1 ? fileTitle(files[0].name) : 'Uploaded incident',
    service: 'uploaded files',
    prompt:
      'What happened in these records, and what evidence supports that explanation?' +
      (omitted ? ' This is a sample: ' + omitted + ' other lines were left out.' : ''),
    series: [],
    evidence: records,
    omitted
  });
  if (new TextEncoder().encode(JSON.stringify(incident)).length > maxInputBytes) {
    throw new InputError('The combined incident exceeds 64 KiB.');
  }
  return incident;
}
