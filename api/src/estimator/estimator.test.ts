import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadIndex, estimateRent } from './estimate';

// Golden answers produced by the ORIGINAL wgc-lead-pipeline estimator/src/estimate.js
// (600 leases across 15 ZIPs, 300 queries incl. unknown ZIPs, ZIP3 fallbacks,
// all bed options and missing sqft). The TypeScript port must match exactly.
const golden = JSON.parse(readFileSync(resolve(__dirname, 'estimator.golden.json'), 'utf8')) as {
  now: number; records: unknown[]; cases: Array<{ q: unknown; out: unknown }>;
};

describe('estimator port parity', () => {
  it('reproduces the original estimator on 300 queries', () => {
    const leases = loadIndex(golden.records as never[]);
    for (const c of golden.cases) {
      expect(JSON.parse(JSON.stringify(estimateRent(c.q, leases, { now: golden.now })))).toEqual(c.out);
    }
  });

  it('returns null without data or ZIP', () => {
    expect(estimateRent({ zip: '76109' }, [])).toBeNull();
    expect(estimateRent({ zip: 'abc' }, loadIndex(golden.records as never[]))).toBeNull();
  });

  it('gives what docs/RENT-PRICING.md says it gives', () => {
    // Homes A to G of the example, all invented.
    const homes = ([['76137', 3, 1500, 2000, '2026-11-01'], ['76137', 3, 1400, 1950, '2026-06-01'], ['76131', 3, 1600, 2200, '2026-03-01'], ['76137', 3, 1800, 2350, '2026-09-01'],
      ['76137', 3, 1500, 1700, '2026-10-01'], ['76137', 3, 1520, 1795, '2023-07-01'], ['76137', 4, 1550, 2500, '2026-08-01']] as const).map(([zip, beds, sqft, rent, date], i) => ({ uid: `h${i}`, zip, beds, sqft, rent, date }));
    expect(estimateRent({ zip: '76137', sqft: 1500, beds: '3' }, loadIndex(homes))).toMatchObject({ low: 1800, high: 2000, meta: { sampleSize: 5 } });
  });
});
