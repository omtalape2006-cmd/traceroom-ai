import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

function asset(name, sha256) {
  const bytes = readFileSync(new URL('model/' + name, import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Model asset failed its checksum: ' + name);
  }
  return bytes;
}

const tokenizer = JSON.parse(
  asset('tokenizer.json', 'e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50')
);
const { vocab, max_input_chars_per_word: wordLimit } = tokenizer.model;
const bytes = asset(
  'model.safetensors',
  'f95ffde02ad06f63ae38eb9d400038cd5ccaf8411ec3cb650c6025113f96cbb8'
);
const headerLength = Number(bytes.readBigUInt64LE(0));
const { embeddings } = JSON.parse(bytes.toString('utf8', 8, 8 + headerLength));
const dims = embeddings.shape[1];
const weights = new Float32Array(
  bytes.buffer,
  bytes.byteOffset + 8 + headerLength,
  embeddings.shape[0] * dims
);

const commonWords = new Set(
  (
    'a an the of to in on for and or is are was were did do does what which who when how why any ' +
    'there it its itself that this us with from by at be been being have has had not no after before'
  ).split(' ')
);

function tokens(text) {
  const normalized = text
    .replace(/[\t\n\r]/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/(\p{Script=Han})/gu, ' $1 ');
  return normalized.match(/[^\s\p{P}!-/:-@\[-`{-~]+|[\p{P}!-/:-@\[-`{-~]/gu) ?? [];
}

function wordPieces(word) {
  const chars = [...word];
  if (chars.length > wordLimit) {
    return [];
  }
  const ids = [];
  for (let start = 0; start < chars.length; ) {
    let end = chars.length;
    while (end > start) {
      const part = (start ? '##' : '') + chars.slice(start, end).join('');
      if (Object.hasOwn(vocab, part)) {
        ids.push(vocab[part]);
        break;
      }
      end--;
    }
    if (end === start) {
      return [];
    }
    start = end;
  }
  return ids;
}

function embed(text) {
  const vector = new Float64Array(dims);
  const pieces = [];
  for (const word of tokens(text)) {
    const meaningful = /[\p{L}\p{N}]/u.test(word) && !commonWords.has(word);
    for (const id of wordPieces(word)) {
      const weight = weights.subarray(id * dims, (id + 1) * dims);
      for (let d = 0; d < dims; d++) {
        vector[d] += weight[d];
      }
      if (meaningful) {
        pieces.push(id);
      }
    }
  }
  return { vector: unit(vector), pieces };
}

// Unit vectors for the vocabulary entries seen so far; bounded by the vocabulary size.
const directions = new Map();
function direction(id) {
  if (!directions.has(id)) {
    directions.set(id, unit(weights.subarray(id * dims, (id + 1) * dims)));
  }
  return directions.get(id);
}

function unit(vector) {
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
}

function dot(a, b) {
  let sum = 0;
  for (let d = 0; d < dims; d++) {
    sum += a[d] * b[d];
  }
  return sum;
}

// Average similarity between each query word and its closest word in the record.
function wordMatch(query, record) {
  const candidates = [...new Set(record.pieces)].map(direction);
  let sum = 0;
  for (const piece of query.pieces) {
    const wanted = direction(piece);
    let best = 0;
    for (const candidate of candidates) {
      best = Math.max(best, dot(wanted, candidate));
    }
    sum += best;
  }
  return query.pieces.length ? sum / query.pieces.length : 0;
}

/**
 * `match` orders the records by word-level similarity. `score` is the whole-text cosine
 * similarity, which callers compare with fixed relevance thresholds.
 */
export function rankEvidence(query, records) {
  const wanted = embed(query);
  if (!wanted.vector.some(Boolean)) {
    return [];
  }
  return records
    .map((record) => {
      const found = embed(record.body);
      return {
        id: record.id,
        score: dot(wanted.vector, found.vector),
        match: wordMatch(wanted, found)
      };
    })
    .sort((a, b) => b.match - a.match || b.score - a.score || a.id.localeCompare(b.id));
}
