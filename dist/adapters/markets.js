import { candle, funding } from '../model.js';
import { candleWindow, hour, page, window } from './pages.js';
export function binance(client) {
    return {
        async candles(q) {
            const w = candleWindow(q, 1000);
            const sdk = q.market === 'spot' ? client('binanceSpot') : client('binancePerp');
            const data = await sdk.getKlines({
                symbol: q.symbol,
                interval: q.interval,
                startTime: q.start,
                endTime: w.last,
                limit: w.limit,
            });
            return page(data.map(([t, o, h, l, c, v, , qv]) => candle(q, t, o, h, l, c, v, qv)), q.start, w.end);
        },
        async funding(q) {
            const limit = Math.min(q.limit, 1000);
            const data = await client('binancePerp').getFundingRateHistory({
                symbol: q.symbol,
                startTime: q.start,
                endTime: q.end - 1,
                limit,
            });
            const result = page(data.map((r) => funding(q, r.fundingTime, r.fundingRate, undefined, r.markPrice)), q.start, q.end);
            if (data.length >= limit && result.rows.length)
                result.nextStart = Math.max(...result.rows.map((r) => r.fundingTimeMs)) + 1;
            return result;
        },
    };
}
const bybitInterval = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
function bybitRows(res) {
    if (+res.retCode !== 0)
        throw Object.assign(new Error(res.retMsg), { status: +res.retCode === 10006 ? 429 : undefined });
    return res.result.list;
}
export function bybit(client) {
    return {
        async candles(q) {
            const w = candleWindow(q, 1000);
            const res = await client('bybit').getKline({
                category: q.market === 'spot' ? 'spot' : 'linear',
                symbol: q.symbol,
                interval: bybitInterval[q.interval],
                start: q.start,
                end: w.last,
                limit: w.limit,
            });
            return page(bybitRows(res).map(([t, o, h, l, c, v, qv]) => candle(q, t, o, h, l, c, v, qv)), q.start, w.end);
        },
        async funding(q) {
            const w = window(q, hour, 200);
            const res = await client('bybit').getFundingRateHistory({
                category: 'linear',
                symbol: q.symbol,
                startTime: q.start,
                endTime: w.last,
                limit: w.limit,
            });
            return page(bybitRows(res).map((r) => funding(q, r.fundingRateTimestamp, r.fundingRate)), q.start, w.end);
        },
    };
}
const bars = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' };
export function okx(client) {
    return {
        async candles(q) {
            const w = candleWindow(q, 100);
            const data = await client('okx').getHistoricCandles({
                instId: q.symbol,
                bar: q.interval === '1d' ? '1Dutc' : bars[q.interval],
                before: String(q.start - 1),
                after: String(w.end),
                limit: String(w.limit),
            });
            return page(data.map(([t, o, h, l, c, v, base, qv]) => candle(q, t, o, h, l, c, q.market === 'spot' ? v : base, qv)), q.start, w.end);
        },
        async funding(q) {
            const w = window(q, hour, 100);
            const data = await client('okx').getFundingRateHistory({
                instId: q.symbol,
                before: String(q.start - 1),
                after: String(w.end),
                limit: String(w.limit),
            });
            return page(data.map((r) => funding(q, r.fundingTime, r.realizedRate || r.fundingRate)), q.start, w.end);
        },
    };
}
export function bitget(client) {
    return {
        async candles(q) {
            const w = candleWindow(q, q.interval === '1d' ? 89 : 100);
            const data = await client('bitget').getHistoryCandles({
                category: q.market === 'spot' ? 'SPOT' : 'USDT-FUTURES',
                symbol: q.symbol,
                interval: bars[q.interval],
                startTime: String(Math.max(0, q.start - 1)),
                endTime: String(w.end),
                limit: String(w.limit),
            });
            return page(data.data.map(([t, o, h, l, c, v, qv]) => candle(q, t, o, h, l, c, v, qv)), q.start, w.end);
        },
        async funding(q) {
            const limit = Math.min(q.limit, 100);
            if (q.page > 100)
                throw new Error('Bitget funding history reached its 100-page retention limit before the requested start');
            const { data } = await client('bitget').getHistoryFundingRate({
                category: 'USDT-FUTURES',
                symbol: q.symbol,
                cursor: String(q.page),
                limit: String(limit),
            });
            // The published SDK types the payload as an array. The wire API also
            // wraps that array in resultList.
            const payload = data;
            const rates = Array.isArray(payload) ? payload : payload.resultList;
            const rows = rates.map((r) => funding(q, r.fundingRateTimestamp, r.fundingRate));
            const result = page(rows, q.start, q.end);
            if (rows.length === limit && rows.every((r) => r.fundingTimeMs > q.start))
                return { ...result, nextStart: q.start, nextPage: q.page + 1 };
            return result;
        },
    };
}
