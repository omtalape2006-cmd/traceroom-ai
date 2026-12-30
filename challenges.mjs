import { cases } from './cases.mjs';

// Paired interventions on development incidents. Expected outcomes are held outside the investigator.
export function challengeCases() {
  const [checkout, catalog, dispatch, billing] = cases;
  function variation(base, id, evidence, expected, required) {
    return {
      ...base,
      id,
      title: 'Service incident',
      prompt: 'Investigate the available telemetry.',
      evidence,
      expected,
      required
    };
  }
  const partial = checkout.evidence.filter((record) => record.type === 'changes');
  const capacity = checkout.evidence.map((record) =>
    record.id === 'M1'
      ? { ...record, body: 'Pool usage reached 2/16 and no callers were waiting.' }
      : record
  );
  const retryMeasurements = dispatch.evidence.map((record) =>
    record.id === 'M1'
      ? { ...record, body: 'Retry attempts increased 1×. Arrival rate held steady.' }
      : record
  );
  const mixed = [
    ...checkout.evidence,
    ...dispatch.evidence.map((record) => ({ ...record, id: 'W' + record.id }))
  ];
  return [
    variation(checkout, 'partial-pool', capacity, 'insufficient', ['M1']),
    variation(checkout, 'changes-only', partial, 'insufficient', ['D1']),
    variation(
      catalog,
      'missing-expiry',
      catalog.evidence.filter((record) => record.id !== 'L1'),
      'insufficient',
      ['M1']
    ),
    variation(dispatch, 'flat-retries', retryMeasurements, 'insufficient', ['M1']),
    variation(
      billing,
      'missing-mechanism',
      billing.evidence.filter((record) => record.id !== 'L1'),
      'insufficient',
      ['M1']
    ),
    variation(checkout, 'competing-mechanisms', mixed, 'insufficient', ['L1', 'M1', 'WL2', 'WM1']),
    variation(checkout, 'shuffled-records', checkout.evidence.toReversed(), 'db-pool', [
      'M1',
      'L1'
    ]),
    variation(
      dispatch,
      'renamed-records',
      dispatch.evidence.map((record) => ({ ...record, id: 'Z' + record.id })),
      'worker-retry',
      ['ZL2', 'ZM1']
    )
  ];
}
