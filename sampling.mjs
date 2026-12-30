import { discounted, signals } from './signals.mjs';

const failure =
  /\b(?:\w*(?:error|exception)s?|fatal|critical|panic|fail(?:ed|ures?|s)?|time(?:d )?outs?|refused|unavailable|exhausted)\b/i;
const serverError =
  /\b(?:HTTP(?:\/\d(?:\.\d)?)?"? |status(?:[_ ]?code)?\W{1,3}|(?:GET|HEAD|POST|PUT|PATCH|DELETE) \S+ )5\d\d\b/i;
const warning = /\b(?:warn(?:ing)?|retr(?:y|ied|ying)|slow|degraded|throttl(?:ed|ing))\b/i;

const observations = Object.entries(signals).flatMap(([cause, requirements]) =>
  requirements.map(([type, matches], index) => ({ key: cause + index, type, matches }))
);

// Lines that differ only in numbers, IDs or timestamps share a shape.
function shape(body) {
  return body
    .split(' ')
    .map((word) => (/\d/.test(word) ? '#' : word))
    .join(' ');
}

function classify(body, type) {
  const observation =
    !discounted(body) && observations.find((item) => item.type === type && item.matches(body));
  if (observation) {
    return { priority: 0, key: observation.key };
  }
  const priority = failure.test(body) || serverError.test(body) ? 1 : warning.test(body) ? 2 : 3;
  return { priority, key: shape(body) };
}

/**
 * Choose up to `limit` lines, in their original order. Lines the offline rules can use
 * come first, then failures, then warnings. Each distinct shape gets one line before
 * any shape gets a second, so a repeated message cannot crowd out a rare one.
 */
export function sampleLines(lines, type, limit) {
  if (lines.length <= limit) {
    return lines;
  }
  const groups = new Map();
  lines.forEach((line, index) => {
    const { priority, key } = classify(line.body, type);
    const id = priority + ':' + key;
    if (!groups.has(id)) {
      groups.set(id, { priority, indexes: [] });
    }
    groups.get(id).indexes.push(index);
  });
  const ordered = [...groups.values()].sort((a, b) => a.priority - b.priority);
  const chosen = new Set();
  // First, last, then the middle: enough to show when a repeated message began and ended.
  for (const pick of [() => 0, (count) => count - 1, (count) => count >> 1]) {
    for (const { indexes } of ordered) {
      if (chosen.size === limit) {
        break;
      }
      chosen.add(indexes[pick(indexes.length)]);
    }
  }
  return [...chosen].sort((a, b) => a - b).map((index) => lines[index]);
}
