export const diagnoses = {
  'db-pool': 'Database connection pool exhausted',
  'cache-stampede': 'Synchronized cache expiry overloaded the origin',
  'worker-retry': 'Worker retries amplified queue backlog',
  'bad-release': 'Application release broke response serialization',
  insufficient: 'Evidence is insufficient to identify a root cause'
};

function makeCase(
  id,
  title,
  service,
  prompt,
  values,
  logs,
  changes,
  metricNotes,
  expected,
  required
) {
  const times = ['09:50', '09:55', '10:00', '10:05', '10:10', '10:15', '10:20', '10:25'];
  const series = values.map((value, index) => ({ time: times[index], value }));
  const evidence = [
    ...logs.map(([time, body], index) => ({ id: 'L' + (index + 1), type: 'logs', time, body })),
    ...metricNotes.map(([time, body], index) => ({
      id: 'M' + (index + 1),
      type: 'metrics',
      time,
      body
    })),
    ...changes.map(([time, body], index) => ({
      id: 'D' + (index + 1),
      type: 'changes',
      time,
      body
    }))
  ];
  return { id, title, service, prompt, series, evidence, expected, required };
}

export const cases = [
  makeCase(
    'checkout',
    'Checkout latency spike',
    'checkout-api',
    'Checkout became slow shortly after a deploy. Is the release responsible?',
    [182, 201, 195, 640, 1480, 1830, 1580, 710],
    [
      ['10:04', 'Database connection acquisition timed out after 2 seconds. Pool at capacity.'],
      ['10:06', 'Version split: v38 and v39 both report acquisition timeouts at comparable rates.'],
      ['10:08', 'Requests wait before SQL execution. Completed queries retain normal latency.']
    ],
    [
      ['09:58', 'Released checkout-api v39 to 10% of the fleet.'],
      ['10:22', 'Increased available database connections from 16 to 32 in a canary.']
    ],
    [
      ['10:05', 'Pool usage reached 16/16 and waiting requests rose from 0 to 92.'],
      ['10:09', 'Database CPU stayed at 38%. SQL execution p95 remained 24 ms.'],
      ['10:24', 'In the pool-size canary, waiters decreased by 84% and API p95 fell to 220 ms.']
    ],
    'db-pool',
    ['L1', 'M1']
  ),
  makeCase(
    'catalog',
    'Catalog origin overload',
    'catalog-api',
    'Traffic looks normal but product pages are timing out. Find the trigger.',
    [121, 118, 134, 1120, 1660, 1440, 740, 190],
    [
      [
        '10:02',
        'Cache keys warmed in the overnight batch expired inside the same 20-second window.'
      ],
      ['10:03', 'Concurrent cache misses requested the same product keys from the origin.'],
      ['10:07', 'Origin returned throttling responses while waiting for duplicate refreshes.']
    ],
    [
      ['09:57', 'Released a storefront copy update. Catalog service version stayed the same.'],
      ['10:20', 'Enabled per-key refresh coalescing for one catalog shard.']
    ],
    [
      ['10:02', 'Cache hit rate fell from 97% to 14%, while incoming request rate stayed flat.'],
      ['10:04', 'Origin requests rose 9×. Database pool usage stayed below 40%.'],
      ['10:24', 'The coalescing canary returned to 94% cache hits and 165 ms API p95.']
    ],
    'cache-stampede',
    ['L2', 'M1']
  ),
  makeCase(
    'dispatch',
    'Dispatch jobs delayed',
    'dispatch-worker',
    'Dispatch jobs are missing their processing targets. What is amplifying the delay?',
    [280, 292, 330, 510, 920, 1280, 1560, 980],
    [
      ['10:01', 'A downstream endpoint intermittently returned 503 for dispatch jobs.'],
      ['10:03', 'Worker retried the same jobs immediately, with no backoff between attempts.'],
      ['10:08', 'Workers spent most processing time handling duplicate attempts.']
    ],
    [
      ['09:59', 'Released a dashboard-only deployment. Worker version stayed the same.'],
      ['10:19', 'Enabled exponential retry backoff on one worker pool.']
    ],
    [
      ['10:05', 'Retry attempts increased 12× and queue depth grew from 130 to 2,100.'],
      ['10:11', 'New job submission rate held at 42 jobs per second.'],
      [
        '10:24',
        'Queue depth declined only in the backoff canary while downstream errors continued.'
      ]
    ],
    'worker-retry',
    ['L2', 'M1']
  ),
  makeCase(
    'billing',
    'Billing errors after rollout',
    'billing-api',
    'Billing requests fail after a rollout. Determine whether the release caused it.',
    [142, 151, 185, 260, 740, 1260, 930, 180],
    [
      [
        '10:02',
        'Billing v12 response serialization failed when an invoice had a null currency field.'
      ],
      ['10:03', 'The same invoice returned HTTP 200 from v11 and HTTP 500 from v12.']
    ],
    [
      ['10:01', 'Billing v12 rolled out with a revised invoice response serializer.'],
      ['10:21', 'Rolled the billing cohort back to v11.']
    ],
    [
      ['10:07', 'Error rate reached 32% in v12. The v11 control remained below 0.1%.'],
      ['10:24', 'The rolled-back cohort returned to its pre-release error rate.']
    ],
    'bad-release',
    ['L2', 'M1']
  ),
  makeCase(
    'gateway',
    'Gateway timeouts with telemetry gap',
    'edge-gateway',
    'Gateway timeouts appeared near a release. What can we conclude from the available data?',
    [165, 170, 220, 780, 1240, 1370, 1090, 875],
    [
      [
        '10:06',
        'Gateway timed out waiting for upstream responses. No upstream service was identified.'
      ],
      [
        '10:07',
        'Upstream trace collector disconnected. Request traces and per-version logs are missing.'
      ]
    ],
    [['09:59', 'A gateway release began, but version assignment is absent from request logs.']],
    [['10:05', 'Gateway p95 rose from 170 ms to 780 ms. Upstream saturation metrics are missing.']],
    'insufficient',
    ['L2', 'M1']
  ),
  makeCase(
    'inventory',
    'Inventory lookup timeouts',
    'inventory-api',
    'Inventory lookups are stalling during the morning traffic peak. Locate the bottleneck.',
    [170, 175, 210, 800, 1520, 1650, 620, 255],
    [
      [
        '10:00',
        'Database connection acquisition timed out. Requests never reached query execution.'
      ],
      ['10:05', 'Cache warnings came from a maintenance job with zero user traffic.']
    ],
    [
      ['09:48', 'Inventory pool limit dropped from 40 to 8 after a capacity settings migration.'],
      ['10:17', 'Restored the pool limit to 40.']
    ],
    [
      ['10:06', 'Pool usage reached 8/8. Pending acquisitions rose to 104.'],
      ['10:22', 'Pending acquisitions returned to zero after restoring available connections.']
    ],
    'db-pool',
    ['L1', 'M1']
  ),
  makeCase(
    'search',
    'Search latency after refresh',
    'search-api',
    'Search latency rose in one region. Compare the candidate explanations.',
    [144, 150, 159, 488, 1230, 1360, 842, 219],
    [
      ['10:01', 'Cache keys refreshed overnight expired within a 25-second window.'],
      ['10:03', 'Concurrent cache misses launched redundant origin lookups for identical queries.']
    ],
    [
      ['09:59', 'Released a metrics dashboard change. Search binaries were unchanged.'],
      ['10:20', 'Added jitter to expiration for refreshed keys on one replica group.']
    ],
    [
      ['10:02', 'Cache hit rate fell from 95% to 20% in the affected region.'],
      ['10:24', 'Replicas with expiration jitter returned to normal origin traffic and latency.']
    ],
    'cache-stampede',
    ['L2', 'M1']
  ),
  makeCase(
    'reports',
    'Report export backlog',
    'reports-worker',
    'Report exports are delayed during regular traffic. Identify the amplifying mechanism.',
    [175, 200, 320, 500, 880, 960, 1115, 420],
    [
      ['10:02', 'Worker retried failed exports immediately after a transient storage timeout.'],
      ['10:08', 'The same export IDs occupied all worker slots.']
    ],
    [['10:17', 'Enabled delayed retries and observed steady recovery.']],
    [
      ['10:05', 'Retry attempts increased 8×. Fresh exports arrived at their usual rate.'],
      ['10:22', 'Queue depth dropped by half with delayed retries enabled.']
    ],
    'worker-retry',
    ['L1', 'M1']
  ),
  makeCase(
    'accounts',
    'Account reads fail in canary',
    'accounts-api',
    'Some account reads fail. Determine whether the canary rollout is involved.',
    [120, 124, 148, 195, 322, 388, 327, 132],
    [
      ['10:03', 'Account v18 response serialization failed when reading a legacy record.'],
      ['10:05', 'The same account returned HTTP 200 from v17 and HTTP 500 from v18.']
    ],
    [
      ['10:00', 'Started the v18 canary with the new account response serializer.'],
      ['10:22', 'Rolled the canary back to v17.']
    ],
    [
      ['10:08', 'The v18 canary showed 18% errors while the v17 control stayed below 0.2%.'],
      ['10:25', 'Account reads recovered in the rolled-back group.']
    ],
    'bad-release',
    ['L2', 'M1']
  ),
  makeCase(
    'media',
    'Intermittent media delays',
    'media-api',
    'Media requests slowed briefly. Can the collected signals isolate a cause?',
    [235, 243, 269, 390, 770, 680, 416, 300],
    [
      ['10:02', 'Client requests timed out at the edge. Backend request IDs are missing.'],
      ['10:05', 'Service logs were sampled out during the affected interval.']
    ],
    [['09:58', 'A media configuration refresh was recorded without a revision diff.']],
    [['10:06', 'API p95 rose to 770 ms. Dependency and cohort measurements are missing.']],
    'insufficient',
    ['L2', 'M1']
  )
];

export function publicCase(incident) {
  const { id, title, service, prompt, series } = incident;
  return { id, title, service, prompt, series };
}
