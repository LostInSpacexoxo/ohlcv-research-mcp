import { candle, funding, minutes, type Adapter } from '../model.js';
import type { ClientPool } from './clients.js';
import { candleWindow, hour, page, window } from './pages.js';

const periods = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '1h': '1hour',
  '4h': '4hour',
  '1d': '1day',
} as const;

export function gateio(client: ClientPool): Adapter {
  return {
    async candles(q) {
      const w = candleWindow(q, q.market === 'spot' ? 1000 : 2000);
      if (w.from > w.to) return { rows: [], nextStart: w.end };
      const range = { interval: q.interval, from: w.from, to: w.to };
      const sdk = client('gateio');
      const rows =
        q.market === 'spot'
          ? (await sdk.getSpotCandles({ ...range, currency_pair: q.symbol })).map(
              ([t, qv, c, h, l, o, v]) => candle(q, +t * 1000, o, h, l, c, v, qv),
            )
          : (await sdk.getFuturesCandles({ ...range, settle: 'usdt', contract: q.symbol })).map((r) =>
              candle(q, +r.t * 1000, r.o, r.h, r.l, r.c, r.v, r.sum),
            );
      return page(rows, q.start, w.end);
    },
    async funding(q) {
      const w = window(q, hour, 100);
      if (w.from > w.to) return { rows: [], nextStart: w.end };
      const data = await client('gateio').getFundingRates({
        settle: 'usdt',
        contract: q.symbol,
        from: w.from,
        to: w.to,
        limit: w.limit,
      });
      return page(
        data.map((r) => funding(q, +r.t * 1000, r.r)),
        q.start,
        w.end,
      );
    },
  };
}
export function kucoin(client: ClientPool): Adapter {
  return {
    async candles(q) {
      const spot = q.market === 'spot';
      const w = candleWindow(q, spot ? 1500 : 500);
      if (spot && w.from > w.to) return { rows: [], nextStart: w.end };
      const rows = spot
        ? (
            await client('kucoinSpot').getKlines({
              symbol: q.symbol,
              type: periods[q.interval],
              startAt: w.from,
              endAt: w.to,
            })
          ).data.map(([t, o, c, h, l, v, qv]) => candle(q, +t * 1000, o, h, l, c, v, qv))
        : (
            await client('kucoinPerp').getKlines({
              symbol: q.symbol,
              granularity: minutes[q.interval],
              from: q.start,
              to: w.last,
            })
          ).data.map(([t, o, h, l, c, v, qv]) => candle(q, t, o, h, l, c, v, qv));
      return page(rows, q.start, w.end);
    },
    async funding(q) {
      const w = window(q, hour, 100);
      type Rate = { timepoint: number; fundingRate: string };
      // The pinned SDK's getFundingRates signs this public route.
      const res: { data: Rate[] } = await client('kucoinPerp').get('api/v1/contract/funding-rates', {
        symbol: q.symbol,
        from: q.start,
        to: w.last,
      });
      return page(
        res.data.map((r) => funding(q, r.timepoint, r.fundingRate)),
        q.start,
        w.end,
      );
    },
  };
}
export function htx(client: ClientPool): Adapter {
  return {
    async candles(q) {
      const w = candleWindow(q, 1000);
      if (w.from > w.to) return { rows: [], nextStart: w.end };
      const period = q.interval === '1h' ? '60min' : periods[q.interval];
      const range = { period, from: w.from, to: w.to } as const;
      const rows =
        q.market === 'spot'
          ? (
              await client('htxSpot').getHistoricalCandles({ ...range, symbol: q.symbol, size: w.limit })
            ).data.map((r) => candle(q, +r.id * 1000, r.open, r.high, r.low, r.close, r.amount, r.vol))
          : (
              await client('htxPerp').getLinearSwapKlines({ ...range, contract_code: q.symbol })
            ).data.map((r) =>
              candle(q, +r.id * 1000, r.open, r.high, r.low, r.close, r.amount, r.trade_turnover),
            );
      return page(rows, q.start, w.end);
    },
    async funding(q) {
      const w = window(q, hour, 100);
      const res = await client('htxPerp').getMultiAssetFundingRateHistory({
        contract_code: q.symbol,
        start_time: q.start,
        end_time: w.last,
        limit: w.limit,
      });
      return page(
        res.data.map((r) => funding(q, r.funding_time, r.funding_rate)),
        q.start,
        w.end,
      );
    },
  };
}
