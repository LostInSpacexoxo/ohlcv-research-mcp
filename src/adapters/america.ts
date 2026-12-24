import Big from 'big.js';
import {
  candle,
  funding,
  type Adapter,
  type Candle,
  type CandleSeries,
  type Interval,
  type Row,
  timeOf,
} from '../model.js';
import { candleWindow, hour, localPage, page, seconds, window, type FundingQuery } from './pages.js';
import type { ClientPool } from './clients.js';

const spotGranularity = {
  '1m': 'ONE_MINUTE',
  '5m': 'FIVE_MINUTE',
  '15m': 'FIFTEEN_MINUTE',
  '1h': 'ONE_HOUR',
  '1d': 'ONE_DAY',
} as const;
const resolution = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '1d': '1D' } as const;

function fourHourBars(q: CandleSeries, rows: Candle[]) {
  const groups = new Map<number, Map<number, Candle>>();
  for (const row of rows) {
    const start = Math.floor(row.openTimeMs / (4 * hour)) * 4 * hour;
    const group = groups.get(start) ?? new Map<number, Candle>();
    group.set(row.openTimeMs, row);
    groups.set(start, group);
  }
  const bars = [];
  for (const [start, group] of groups) {
    const parts = [0, 1, 2, 3].map((i) => group.get(start + i * hour));
    if (!parts.every((r): r is Candle => r !== undefined)) continue;
    const high = parts.reduce((a, b) => (Big(a.high).gte(b.high) ? a : b)).high;
    const low = parts.reduce((a, b) => (Big(a.low).lte(b.low) ? a : b)).low;
    const volume = parts.reduce((sum, r) => sum.plus(r.volume), Big(0)).toFixed();
    const quote = parts.every((r) => r.quoteVolume !== undefined)
      ? parts.reduce((sum, r) => sum.plus(r.quoteVolume!), Big(0)).toFixed()
      : undefined;
    bars.push(candle(q, start, parts[0].open, high, low, parts[3].close, volume, quote));
  }
  return bars;
}

export function coinbase(client: ClientPool): Adapter {
  return {
    async candles(q) {
      const aggregate = q.interval === '4h';
      const native: Exclude<Interval, '4h'> = q.interval === '4h' ? '1h' : q.interval;
      const limit = Math.min(q.limit, aggregate ? 75 : 300);
      const start = aggregate ? Math.ceil(q.start / (4 * hour)) * 4 * hour : q.start;
      if (start >= q.end) return { rows: [], nextStart: q.end };
      const end = aggregate
        ? Math.min(Math.ceil(q.end / (4 * hour)) * 4 * hour, start + limit * 4 * hour)
        : candleWindow(q, 300).end;
      let rows: Candle[];
      if (q.market === 'spot') {
        const from = Math.ceil(start / 1000);
        const to = seconds(end - 1);
        if (from > to) return { rows: [], nextStart: Math.min(end, q.end) };
        const res = await client('coinbaseSpot').getPublicProductCandles({
          product_id: q.symbol,
          granularity: spotGranularity[native],
          start: String(from),
          end: String(to),
          limit: aggregate ? limit * 4 : limit,
        });
        rows = res.candles.map((r) =>
          candle(q, +r.start * 1000, r.open, r.high, r.low, r.close, r.volume),
        );
      } else {
        type Chart = {
          status: string;
          ticks: number[];
          open: string[];
          high: string[];
          low: string[];
          close: string[];
          volume: string[];
          cost?: string[];
        };
        const chart: Chart = await client('coinbasePerp').get(
          '/api/v2/public/get_tradingview_chart_data',
          {
            instrument_name: q.symbol,
            resolution: resolution[native],
            start_timestamp: start,
            end_timestamp: end - 1,
          },
        );
        rows =
          chart.status === 'no_data'
            ? []
            : chart.ticks.map((t, i) =>
                candle(
                  q,
                  t,
                  chart.open[i],
                  chart.high[i],
                  chart.low[i],
                  chart.close[i],
                  chart.volume[i],
                  chart.cost?.[i],
                ),
              );
      }
      return page(aggregate ? fourHourBars(q, rows) : rows, q.start, Math.min(end, q.end));
    },
    async funding(q) {
      const w = window(q, hour, 168);
      const data = (await client('coinbasePerp').get('/api/v2/public/get_funding_rate_history', {
        instrument_name: q.symbol,
        start_timestamp: q.start,
        end_timestamp: w.last,
      })) as { timestamp: number; interest_1h?: string; interest_8h?: string }[];
      return page(
        data.map((r) =>
          funding(q, r.timestamp, r.interest_1h ?? r.interest_8h, r.interest_1h == null ? 8 : 1),
        ),
        q.start,
        w.end,
      );
    },
  };
}

export function hyperliquid(client: ClientPool): Adapter {
  return {
    async candles(q) {
      const w = candleWindow(q, 5000);
      const data = await client('hyperliquid').getCandles({
        coin: q.symbol,
        interval: q.interval,
        startTime: q.start,
        endTime: w.last,
      });
      return page(
        data.map((r) => candle(q, r.t, r.o, r.h, r.l, r.c, r.v)),
        q.start,
        w.end,
      );
    },
    async funding(q) {
      const w = window(q, hour, 500);
      const data = await client('hyperliquid').getFundingHistory({
        coin: q.symbol,
        startTime: q.start,
        endTime: w.last,
      });
      return page(
        data.map((r) => funding(q, r.time, r.fundingRate, 1)),
        q.start,
        w.end,
      );
    },
  };
}

// Kraken returns its entire retained funding history in one response. Reuse it for
// consecutive logical pages and discard it after the last page.
function snapshotPages<T extends Row>(fetch: (q: FundingQuery) => Promise<T[]>) {
  let cache: { symbol: string; end: number; start: number; rows: T[] } | undefined;
  return async (q: FundingQuery) => {
    const rows =
      cache && cache.symbol === q.symbol && cache.end === q.end && cache.start === q.start
        ? cache.rows
        : await fetch(q);
    const result = localPage(rows, q);
    cache =
      result.nextStart < q.end
        ? {
            symbol: q.symbol,
            end: q.end,
            start: result.nextStart,
            rows: rows.filter((r) => timeOf(r) >= result.nextStart),
          }
        : undefined;
    return result;
  };
}
export function kraken(client: ClientPool): Adapter {
  const interval = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 } as const;
  return {
    async candles(q) {
      const w = candleWindow(q, 720);
      if (w.from > w.to) return { rows: [], nextStart: w.end };
      if (q.market === 'spot') {
        const { result } = await client('krakenSpot').getCandles({
          pair: q.symbol,
          interval: interval[q.interval],
          since: Math.max(0, w.from - 1),
        });
        const data = Object.values(result).find(Array.isArray);
        if (!data) throw new Error('Missing Kraken OHLC series');
        return localPage(
          data.map(([t, o, h, l, c, , v]) => candle(q, +t * 1000, o, h, l, c, v)),
          q,
        );
      }
      const data = await client('krakenPerp').getCandles({
        symbol: q.symbol,
        resolution: q.interval,
        tickType: 'trade',
        from: w.from,
        to: w.to,
        count: w.limit,
      });
      return page(
        data.candles.map((r) => candle(q, r.time, r.open, r.high, r.low, r.close, r.volume)),
        q.start,
        w.end,
      );
    },
    funding: snapshotPages(async (q) => {
      const res = await client('krakenPerp').getHistoricalFundingRates({ symbol: q.symbol });
      return res.rates.map((r) => funding(q, r.timestamp, r.relativeFundingRate));
    }),
  };
}
