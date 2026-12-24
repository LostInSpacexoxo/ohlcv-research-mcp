export const exchanges = [
    'gateio',
    'kucoin',
    'coinbase',
    'hyperliquid',
    'kraken',
    'htx',
    'binance',
    'bybit',
    'okx',
    'bitget',
];
export const intervals = ['1m', '5m', '15m', '1h', '4h', '1d'];
export const minutes = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 };
export const symbols = {
    gateio: { spot: 'BTC_USDT', perp: 'BTC_USDT' },
    kucoin: { spot: 'BTC-USDT', perp: 'XBTUSDTM' },
    coinbase: { spot: 'BTC-USD', perp: 'BTC_USDC-PERPETUAL' },
    hyperliquid: { spot: '@107', perp: 'BTC' },
    kraken: { spot: 'XBTUSD', perp: 'PF_XBTUSD' },
    htx: { spot: 'btcusdt', perp: 'BTC-USDT' },
    binance: { spot: 'BTCUSDT', perp: 'BTCUSDT' },
    bybit: { spot: 'BTCUSDT', perp: 'BTCUSDT' },
    okx: { spot: 'BTC-USDT', perp: 'BTC-USDT-SWAP' },
    bitget: { spot: 'BTCUSDT', perp: 'BTCUSDT' },
};
export function timeOf(row) {
    return 'openTimeMs' in row ? row.openTimeMs : row.fundingTimeMs;
}
export function seriesKey(s) {
    return JSON.stringify('market' in s ? [s.exchange, s.market, s.symbol, s.interval] : [s.exchange, s.symbol]);
}
export function integer(value, name, min = 0) {
    const n = Number(value);
    if ((typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) ||
        !Number.isSafeInteger(n) ||
        n < min)
        throw new Error(`Invalid ${name}: ${value}`);
    return n;
}
export function timestamp(input) {
    if (typeof input === 'string' && !/^\d+$/.test(input)) {
        if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/i.test(input))
            throw new Error('Expected ISO date, timestamp with time zone, or milliseconds');
        input = Date.parse(input);
    }
    const ms = integer(input, 'timestamp');
    if (ms > 8.64e15)
        throw new Error('Timestamp exceeds Date range');
    return ms;
}
export function decimal(value) {
    if ((typeof value !== 'string' && typeof value !== 'number') ||
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value)))
        throw new Error(`Invalid decimal: ${value}`);
    return String(value);
}
export function candle(s, t, o, h, l, c, v, qv) {
    const openTimeMs = timestamp(t);
    const { exchange, market, symbol, interval } = s;
    return {
        exchange,
        market,
        symbol,
        interval,
        openTimeMs,
        openTimeIso: new Date(openTimeMs).toISOString(),
        open: decimal(o),
        high: decimal(h),
        low: decimal(l),
        close: decimal(c),
        volume: decimal(v),
        ...(qv == null || qv === '' ? {} : { quoteVolume: decimal(qv) }),
    };
}
export function funding(s, t, rate, hours, mark) {
    const fundingTimeMs = timestamp(t);
    return {
        exchange: s.exchange,
        symbol: s.symbol,
        fundingTimeMs,
        fundingTimeIso: new Date(fundingTimeMs).toISOString(),
        fundingRate: decimal(rate),
        ...(hours == null ? {} : { fundingIntervalHours: hours }),
        ...(mark == null || mark === '' ? {} : { markPrice: decimal(mark) }),
    };
}
