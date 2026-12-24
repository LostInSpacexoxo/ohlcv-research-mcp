import { createServer } from 'node:http';

export const start = Date.UTC(2025, 0, 1);
export const minute = 60_000;
export const openPrice = '1.000000000000000001';
export const rate = '-0.000125';
const candle = t => [t, openPrice, '3', '0.5', '2', '6', '12'];
const object = t => ({ time: t, open: openPrice, high: '3', low: '0.5', close: '2', volume: '6' });
const short = t => ({ t, o: openPrice, h: '3', l: '0.5', c: '2', v: '6' });
const htx = t => ({ ...object(t), id: t / 1000, amount: '6', vol: '12', trade_turnover: '12' });
const bybit = list => ({ retCode: 0, result: { list } });
const okx = data => ({ code: '0', msg: '', data });
const data = data => ({ data });
const plain = rows => rows;
const rpc = result => ({ jsonrpc: '2.0', id: 1, result });
const chart = rows => rpc(Object.fromEntries(['ticks','open','high','low','close','volume','cost']
  .map((key, index) => [key, rows.map(row => row[index])])));
const routes = [
  ['/spot/candlesticks', t => [t / 1000, '12', '2', '3', '0.5', openPrice, '6', true], plain],
  ['/futures/usdt/candlesticks', t => ({ ...short(t / 1000), sum: '12' }), plain],
  ['/futures/usdt/funding_rate', t => ({ t: t / 1000, r: rate }), plain],
  ['/api/v1/market/candles', t => [t / 1000, openPrice, '2', '3', '0.5', '6', '12'], data],
  ['/api/v1/kline/query', candle, data],
  ['/api/v1/contract/funding-rates', t => ({ timepoint: t, fundingRate: rate }), data],
  ['/api/v3/brokerage/market/products/BTC-USD/candles', t => ({ ...object(t), start: t / 1000 }), candles => ({ candles })],
  ['/api/v2/public/get_tradingview_chart_data', candle, chart],
  ['/api/v2/public/get_funding_rate_history', t => ({ timestamp: t, interest_1h: rate }), rpc],
  ['/info/candleSnapshot', short, plain],
  ['/info/fundingHistory', t => ({ time: t, fundingRate: rate }), plain],
  ['/0/public/OHLC', t => [t / 1000, openPrice, '3', '0.5', '2', '2.1', '6', 2],
    rows => ({ error: [], result: { XXBTZUSD: rows, last: start / 1000 } })],
  ['/api/charts/v1/trade/PF_XBTUSD/1m', object, candles => ({ candles, more_candles: false })],
  ['/derivatives/api/v3/historical-funding-rates', t => ({ timestamp: new Date(t).toISOString(), relativeFundingRate: rate }),
    rates => ({ result: 'success', rates })],
  ['/market/history/candles', htx, data],
  ['/linear-swap-ex/market/history/kline', htx, data],
  ['/v5/market/funding_rate_history', t => ({ funding_time: t, funding_rate: rate }), data],
  ['/api/v3/klines', t => [...candle(t).slice(0, 6), t + minute - 1, '12'], plain],
  ['/fapi/v1/klines', t => [...candle(t).slice(0, 6), t + minute - 1, '12'], plain],
  ['/fapi/v1/fundingRate', t => ({ fundingTime: t, fundingRate: rate, markPrice: '2' }), plain],
  ['/v5/market/kline', candle, bybit],
  ['/v5/market/funding/history', t => ({ fundingRateTimestamp: t, fundingRate: rate }), bybit],
  ['/api/v5/market/history-candles', t => [...candle(t).slice(0, 6), '6', '12', '1'], okx],
  ['/api/v5/public/funding-rate-history', t => ({ fundingTime: t, realizedRate: rate }), okx],
  ['/api/v3/market/history-candles', candle, data],
  ['/api/v3/market/history-fund-rate', t => ({ fundingRateTimestamp: t, fundingRate: rate }), rows => data({ resultList: rows })],
];

export async function startFixture() {
  const seen = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let route = url.pathname;
    if (req.method === 'POST' && route === '/info') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      route += '/' + JSON.parse(Buffer.concat(chunks)).type;
    } else if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    const match = routes.find(([path]) => route.endsWith(path));
    if (!match || Object.keys(req.headers).some(key => /authorization|api[-_]?key|signature/i.test(key))) {
      res.writeHead(400).end();
      return;
    }
    seen.push({ route, params: url.searchParams });
    if (url.searchParams.get('symbol') === 'TIMEOUT') return;
    if (url.searchParams.get('symbol') === 'UPSTREAM') {
      res.writeHead(503).end();
      return;
    }
    const [, row, wrap] = match;
    const funding = /fund/i.test(route);
    let offsets = funding ? [8 * 60, 0] : [3, 1, 0, 1];
    if (url.searchParams.get('symbol') === 'PAGED') {
      const first = Number(url.searchParams.get('startTime'));
      const last = Number(url.searchParams.get('endTime'));
      const size = Number(url.searchParams.get('limit'));
      offsets = Array.from({ length: 700 }, (_, i) => i)
        .filter(i => start + i * minute >= first && start + i * minute <= last).slice(0, size).reverse();
    }
    if (url.searchParams.get('granularity') === 'ONE_HOUR') offsets = [0, 60, 120, 180, 240];
    const payload = wrap(offsets.map(offset => row(start + offset * minute)));
    // Emit an actual JSON number beyond binary64 precision.
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(payload).replaceAll(JSON.stringify(openPrice), openPrice));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port, seen, close: async () => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  } };
}
