import Big from 'big.js';
import { createAdapters } from './adapters/index.js';
import { auditRows, inferHours } from './audit.js';
import { exchanges, intervals, symbols, timeOf, timestamp, } from './model.js';
const packages = {
    gateio: 'gateio-api', kucoin: 'kucoin-api', coinbase: 'coinbase-api',
    hyperliquid: '@siebly/hyperliquid-api', kraken: '@siebly/kraken-api', htx: '@siebly/htx-api',
    binance: 'binance', bybit: 'bybit-api', okx: 'okx-api', bitget: 'bitget-api',
};
export const capabilities = exchanges.map(exchange => ({
    exchange, package: packages[exchange], markets: ['spot', 'perp'], intervals,
    fundingHistory: { spot: false, perp: true }, symbols: symbols[exchange],
}));
async function collect(range, signal, read, newestFirst = false) {
    let start = timestamp(range.start);
    const end = timestamp(range.end);
    if (end <= start)
        throw new Error('End must be after start');
    const limit = range.limit ?? 500;
    const raw = [];
    const unique = new Map();
    let page = 1;
    let calls = 0;
    while (start < end && unique.size < limit) {
        signal.throwIfAborted();
        if (++calls > 100)
            throw new Error('Page budget exceeded. Request a narrower time range.');
        // Fixed page size keeps numbered funding pages stable, including on sparse ranges.
        let response;
        try {
            response = await read({ start, end, page, limit: 500 });
        }
        catch (error) {
            signal.throwIfAborted();
            const cause = error;
            if (cause?.code === 'ECONNABORTED' || cause?.code === 'ETIMEDOUT')
                throw new Error('Exchange request timed out');
            const status = cause?.response?.status;
            throw new Error('Public exchange request failed' + (status ? ' (HTTP ' + status + ')' : ''));
        }
        const nextPage = response.nextPage ?? 1;
        if (response.nextStart < start || response.nextStart > end ||
            (response.nextStart === start && nextPage <= page))
            throw new Error('Exchange page cursor did not advance');
        for (const row of response.rows) {
            unique.set(timeOf(row), row);
            raw.push(row);
        }
        start = response.nextStart;
        page = nextPage;
    }
    const sorted = [...unique.values()].sort((a, b) => timeOf(a) - timeOf(b));
    const rows = newestFirst ? sorted.slice(-limit) : sorted.slice(0, limit);
    const kept = new Set(rows.map(timeOf));
    const audit = auditRows(raw.filter(row => kept.has(timeOf(row))));
    return {
        rows,
        summary: {
            count: rows.length, duplicates: audit.duplicates, outOfOrder: audit.outOfOrder, gaps: audit.gaps,
            complete: start >= end && unique.size <= limit,
        },
    };
}
export function fetchCandles(input, signal) {
    const adapter = createAdapters(signal)[input.exchange];
    return collect(input, signal, q => adapter.candles({ ...input, ...q }));
}
export function fundingStats(rows) {
    if (!rows.length)
        return { meanRate: null, minRate: null, maxRate: null, annualizedAprPercent: null };
    const rates = rows.map(r => Big(r.fundingRate));
    const total = rates.reduce((a, b) => a.plus(b));
    const inferred = inferHours(rows.map(timeOf));
    const periods = rows.map(r => r.fundingIntervalHours ?? inferred);
    const hours = periods.reduce((sum, period) => sum + (period ?? 0), 0);
    return {
        meanRate: total.div(rows.length).toFixed(),
        minRate: rates.reduce((a, b) => a.lt(b) ? a : b).toFixed(),
        maxRate: rates.reduce((a, b) => a.gt(b) ? a : b).toFixed(),
        annualizedAprPercent: hours > 0 ? total.times(365 * 24 * 100).div(hours).toFixed() : null,
    };
}
export async function fetchFunding(input, signal) {
    const adapter = createAdapters(signal)[input.exchange];
    const result = await collect(input, signal, q => adapter.funding({ ...input, ...q }), input.exchange === 'bitget');
    return { rows: result.rows, summary: { ...result.summary, ...fundingStats(result.rows) } };
}
