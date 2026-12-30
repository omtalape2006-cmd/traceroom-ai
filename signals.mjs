// Observations that support each failure mechanism. The offline rules require every
// observation in a group; the log sampler uses the same patterns to keep decisive lines.
const has = (pattern) => (body) => pattern.test(body);

function changed(body, pattern, direction) {
  const match = body.match(pattern);
  return Boolean(match) && Math.sign(Number(match[2]) - Number(match[1])) === direction;
}

// Only messages about waiting for a pooled connection. Server-side limits such as
// "too many clients already" are a different mechanism and must not match.
const acquisitionTimeout = new RegExp(
  [
    'connection acquisition timed out',
    'connection is not available, request timed out after', // HikariCP
    'queuepool limit of size \\d+ overflow \\d+ reached', // SQLAlchemy
    'timed out fetching a new connection from the connection pool', // Prisma
    'prior to obtaining a connection from the pool', // ADO.NET
    'cannot get a connection, pool error timeout waiting for idle object' // Apache DBCP
  ].join('|'),
  'i'
);

function poolExhausted(body) {
  const usage = body.match(
    /(?<!\b(?:thread|worker|memory|buffer)[ -])\bpool (?:usage|utili[sz]ation|in use)(?: reached| at| is|:)? (\d+)\/(\d+)/i
  );
  if (usage) {
    return Number(usage[2]) > 0 && Number(usage[1]) === Number(usage[2]);
  }
  const hikari = body.match(/pool stats \(total=(\d+), active=(\d+), idle=\d+, waiting=(\d+)\)/i);
  if (hikari) {
    return Number(hikari[1]) > 0 && hikari[1] === hikari[2] && Number(hikari[3]) > 0;
  }
  return Number(body.match(/\bhikaricp_connections_pending(?:\{[^}]*\})? ([\d.]+)/)?.[1]) > 0;
}

export const signals = {
  'db-pool': [
    ['logs', has(acquisitionTimeout)],
    ['metrics', poolExhausted]
  ],
  'cache-stampede': [
    ['logs', has(/concurrent cache misses/i)],
    [
      'metrics',
      (body) =>
        changed(
          body,
          /cache hit (?:rate|ratio) (?:fell|dropped|declined) from ([\d.]+)% to ([\d.]+)%/i,
          -1
        )
    ],
    ['logs', has(/cache keys .*expired (?:inside|within) .*window/i)]
  ],
  'worker-retry': [
    ['logs', has(/worker retried .* immediately/i)],
    [
      'metrics',
      (body) =>
        Number(body.match(/retry attempts (?:increased|rose|grew) ([\d.]+)[×x]/i)?.[1]) > 1 ||
        changed(body, /retry attempts (?:increased|rose|grew) from ([\d.]+) to ([\d.]+)/i, 1)
    ]
  ],
  'bad-release': [
    ['logs', has(/HTTP 200 .* HTTP 500/i)],
    ['metrics', has(/control (?:remained|stayed) below/i)],
    ['logs', has(/response serialization failed/i)]
  ]
};

// Records that describe past, simulated or explicitly absent failures.
export function discounted(body) {
  return (
    /\b(?:historical|hypothetical|false alarm|drill|ruled out|simulated)\b/i.test(body) ||
    /\b(?:no|zero|without) (?:concurrent cache misses|connection acquisition timeouts?|response serialization failures?)\b/i.test(
      body
    )
  );
}
