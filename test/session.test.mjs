import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { session, call } from './session.mjs';
import { startFixture, start, minute, openPrice, rate } from './fixture.mjs';

const names = ['export_to_sqlite', 'fetch_candles', 'fetch_funding_history', 'list_supported_exchanges',
  'query_sqlite', 'summarize_dataset'];
function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    request(url, { headers }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
}

for (const mode of ['stdio', 'http']) {
  test(mode + ' MCP research session', { timeout: 60000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'research-session-'));
    const fixture = await startFixture();
    const { client, url, stop } = await session(mode, dir, fixture, 1000);
    t.after(async () => {
      try { await stop(mode === 'stdio' ? 'SIGINT' : 'SIGTERM'); }
      finally { await fixture.close(); await rm(dir, { recursive: true, force: true }); }
    });
    assert.equal(client.getServerVersion().version, '0.1.0');
    if (url) {
      const health = new URL('/healthz', url);
      assert.equal(await get(health), 200);
      assert.equal(await get(health, { Host: 'untrusted.invalid' }), 403);
      assert.equal(await get(health, { Origin: 'https://untrusted.invalid' }), 403);
      assert.equal(await get(health, { Origin: health.origin }), 200);
      assert.equal(await get(url), 405);
    }
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(x => x.name).sort(), names);
    async function rejects(name, args, pattern) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, name);
      if (pattern) assert.match(result.content[0].text, pattern);
    }
    for (const tool of tools) {
      assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
      assert.equal(tool.annotations.readOnlyHint, tool.name !== 'export_to_sqlite');
      assert.equal(tool.annotations.openWorldHint, ['fetch_candles', 'fetch_funding_history', 'export_to_sqlite'].includes(tool.name));
      await rejects(tool.name, { extra: 'unexpected' });
    }
    const exp = tools.find(t => t.name === 'export_to_sqlite');
    assert.equal(exp.annotations.destructiveHint, false);
    assert.equal(exp.annotations.idempotentHint, true);
    assert.equal(exp.inputSchema.properties.candles.additionalProperties, false);
    const { exchanges } = await call(client, 'list_supported_exchanges', {});
    assert.deepEqual(Object.fromEntries(exchanges.map(v => [v.exchange, v.package])), {
      gateio: 'gateio-api', kucoin: 'kucoin-api', coinbase: 'coinbase-api', hyperliquid: '@siebly/hyperliquid-api',
      kraken: '@siebly/kraken-api', htx: '@siebly/htx-api', binance: 'binance', bybit: 'bybit-api',
      okx: 'okx-api', bitget: 'bitget-api',
    });
    for (const venue of exchanges) {
      assert.deepEqual(venue.intervals, ['1m', '5m', '15m', '1h', '4h', '1d']);
      assert.deepEqual(venue.markets, ['spot', 'perp']);
      assert.deepEqual(venue.fundingHistory, { spot: false, perp: true });
      for (const market of ['spot', 'perp']) {
        const input = { exchange: venue.exchange, market, symbol: venue.symbols[market], interval: '1m',
          start: new Date(start).toISOString(), end: start + 4 * minute };
        const { candles, summary } = await call(client, 'fetch_candles', input);
        assert.equal(summary.count, 3, venue.exchange);
        assert.equal(summary.outOfOrder, 2);
        assert.equal(summary.duplicates, 1);
        assert.equal(summary.gaps[0].firstMissingMs, start + 2 * minute);
        assert.deepEqual(candles.map(row => row.openTimeMs), [start, start + minute, start + 3 * minute]);
        assert.deepEqual(candles.map(row => row.open), Array(3).fill(openPrice));
        assert.deepEqual([candles[0].high, candles[0].low, candles[0].close, candles[0].volume], ['3','0.5','2','6']);
      }
      const { funding, summary } = await call(client, 'fetch_funding_history', { exchange: venue.exchange,
        symbol: venue.symbols.perp, start, end: start + 9 * 60 * minute });
      assert.equal(summary.count, 2, venue.exchange);
      assert.equal(funding[0].fundingRate, rate);
      assert.equal(summary.minRate, rate);
      assert.equal(summary.maxRate, rate);
      assert.equal(summary.meanRate, rate);
      assert.ok(Number(summary.annualizedAprPercent) < 0);
    }
    assert.equal(fixture.seen.length, 30);
    assert.ok(fixture.seen.some(r => r.params.get('category') === 'linear'));
    assert.ok(fixture.seen.some(r => r.params.get('category') === 'USDT-FUTURES'));

    const path = 'history.sqlite';
    const funding = { exchange: 'binance', symbol: 'BTCUSDT', start, end: start + 9 * 60 * minute };
    const candles = { ...funding, market: 'spot', interval: '1m', end: start + 4 * minute };
    const paged = await call(client, 'fetch_candles', { ...candles, symbol: 'PAGED',
      end: start + 700 * minute, limit: 600 });
    assert.equal(paged.summary.count, 600);
    assert.equal(paged.summary.duplicates, 0);
    assert.equal(paged.candles.at(-1).openTimeMs, start + 599 * minute);
    const aggregate = await call(client, 'fetch_candles', { ...candles, exchange: 'coinbase', symbol: 'BTC-USD',
      interval: '4h', end: start + 8 * 60 * minute });
    assert.equal(aggregate.candles.length, 1);
    assert.equal(aggregate.candles[0].volume, '24');
    const limited = await call(client, 'fetch_candles', { ...candles, limit: 1 });
    assert.equal(limited.summary.complete, false);
    assert.equal(limited.candles.length, 1);
    for (let i = 0; i < 2; i++) {
      const saved = await call(client, 'export_to_sqlite', { path, candles, funding });
      assert.deepEqual(saved.counts, { candles: 3, funding: 2 });
      assert.equal(saved.path, join(dir, path));
      assert.equal(saved.integrity.candles.duplicates, 1);
    }
    const concurrent = 'parallel.sqlite';
    await Promise.all([
      call(client, 'export_to_sqlite', { path: concurrent, candles }),
      call(client, 'export_to_sqlite', { path: concurrent, funding }),
    ]);
    const combined = await call(client, 'summarize_dataset', { path: concurrent });
    assert.deepEqual(combined.series.map(s => s.count), [3, 2]);
    await rejects('export_to_sqlite', { path, candles: { ...candles, symbol: 'SECOND' },
      funding: { ...funding, symbol: 'UPSTREAM' } });
    const report = await call(client, 'summarize_dataset', { path });
    assert.deepEqual(report.tables, ['candles', 'funding_rates']);
    assert.deepEqual(report.counts, { candles: 3, funding_rates: 2 });
    assert.equal(report.minTimeMs, start);
    assert.equal(report.maxTimeMs, start + 8 * 60 * minute);
    assert.deepEqual(report.series.map(s => s.count), [3, 2]);
    assert.equal(report.series[0].minTimeMs, start);
    assert.equal(report.series[0].maxTimeMs, start + 3 * minute);
    assert.equal(report.gaps[0].count, 1);
    const sql = 'WITH prices AS (SELECT open FROM candles) SELECT * FROM prices';
    const rows = await call(client, 'query_sqlite', { path, sql, limit: 2 });
    assert.deepEqual(rows, { columns: ['open'], rows: [[openPrice], [openPrice]], truncated: true });
    const many = await call(client, 'query_sqlite', { path,
      sql: 'WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<250) SELECT n FROM seq' });
    assert.equal(many.rows.length, 200);
    assert.ok(many.truncated);
    for (const sql of ['INSERT INTO candles DEFAULT VALUES', 'UPDATE candles SET open=1', 'DROP TABLE candles',
      'ALTER TABLE candles RENAME TO x', "ATTACH DATABASE 'x' AS other", 'PRAGMA query_only=0',
      'WITH x AS (SELECT 1) DELETE FROM candles', 'SELECT 1; DELETE FROM candles'])
      await rejects('query_sqlite', { path, sql });
    await rejects('query_sqlite', { path: '../escape.db', sql });
    await rejects('summarize_dataset', { path: '../escape.db' });
    await rejects('export_to_sqlite', { path: '../escape.db', candles });
    await rejects('export_to_sqlite', { path });
    await rejects('export_to_sqlite', { path, candles: { ...candles, unexpected: true } });
    await rejects('query_sqlite', { path, sql, limit: 1001 });
    await rejects('fetch_candles', { ...candles, limit: 5001 });
    await rejects('fetch_candles', { ...candles, end: start });
    await rejects('fetch_candles', { ...candles, symbol: 'UPSTREAM' }, /exchange request failed/i);
    await rejects('fetch_candles', { ...candles, symbol: 'TIMEOUT' }, /time(?:d ?out|out)/i);
    assert.equal((await call(client, 'list_supported_exchanges', {})).exchanges.length, 10);
  });
}
