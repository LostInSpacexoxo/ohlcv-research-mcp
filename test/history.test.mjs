import test from 'node:test';
import assert from 'node:assert/strict';
import { fundingStats } from '../dist/history.js';

test('annualization uses a 365-day year and the observed settlement period', () => {
  const hour = 3600000;
  const rows = ['0.0001', '-0.0002', '0.0004'].map((fundingRate, i) => ({
    fundingRate, fundingTimeMs: i * 8 * hour,
  }));
  assert.deepEqual(fundingStats(rows), {
    meanRate: '0.0001', minRate: '-0.0002', maxRate: '0.0004', annualizedAprPercent: '10.95',
  });
  assert.equal(fundingStats(rows.slice(0, 1)).annualizedAprPercent, null);
  assert.equal(fundingStats([]).meanRate, null);
});
