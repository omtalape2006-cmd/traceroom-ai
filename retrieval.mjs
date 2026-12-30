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
  for (const word of tokens(text)) {
    for (const id of wordPieces(word)) {
      for (let d = 0; d < dims; d++) {
        vector[d] += weights[id * dims + d];
      }
    }
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
}

export function rankEvidence(query, records) {
  const vector = embed(query);
  if (!vector.some(Boolean)) {
    return [];
  }
  return records
    .map((record) => {
      const score = embed(record.body).reduce(
        (sum, component, d) => sum + component * vector[d],
        0
      );
      return { id: record.id, score };
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
