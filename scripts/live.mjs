import { parseArgs } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { session, call } from '../test/session.mjs';
import { startFixture, start, minute } from '../test/fixture.mjs';

const { values } = parseArgs({ options: { fixture: { type: 'boolean' } } });
const fixture = values.fixture ? await startFixture() : undefined;
const dir = await mkdtemp(join(tmpdir(), 'research-probe-'));
const end = fixture ? start + 9 * 60 * minute : Math.floor(Date.now() / minute) * minute;
let passed = 0, failed = 0;
try {
  for (const mode of ['stdio', 'http']) {
    const { client, stop } = await session(mode, dir, fixture);
    try {
      const { exchanges } = await call(client, 'list_supported_exchanges', {});
      assert.equal(exchanges.length, 10);
      for (const venue of exchanges) {
        for (const kind of ['spot', 'perp', 'funding']) {
          const label = [mode, venue.exchange, kind].join(' ');
          try {
            const funding = kind === 'funding';
            const range = { exchange: venue.exchange, symbol: venue.symbols[funding ? 'perp' : kind],
              start: fixture ? start : end - (funding ? 24 * 60 : 15) * minute, end, limit: 3 };
            const response = funding ? await call(client, 'fetch_funding_history', range) :
              await call(client, 'fetch_candles', { ...range, market: kind, interval: '1m' });
            assert.ok(response.summary.count > 0, 'No observations in the probe window');
            console.log(label, response.summary.count);
            passed++;
          } catch (error) {
            failed++;
            console.error(label, error.message);
          }
        }
      }
    } finally { await stop(); }
  }
} finally {
  await fixture?.close();
  await rm(dir, { recursive: true, force: true });
}
console.log(passed + ' passed, ' + failed + ' failed (' + (fixture ? 'fixture' : 'public markets') + ')');
if (failed) process.exitCode = 1;
