import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { databasePath, query, save, summarize } from './database.js';
import { capabilities, fetchCandles, fetchFunding } from './history.js';
import { exchanges, intervals } from './model.js';
export const identity = { name: 'ohlcv-research-mcp', version: '0.1.0' };
const time = z.union([z.int().min(0).max(8.64e15), z.iso.date(), z.iso.datetime({ offset: true })]);
const range = {
    exchange: z.enum(exchanges),
    symbol: z.string().min(1).max(120).regex(/^(?!\.{1,2}$)[\p{L}\p{N}@:$._-]+$/u).describe('Exchange-native instrument identifier'),
    start: time.describe('Inclusive ISO date, zoned timestamp, or epoch milliseconds'),
    end: time.describe('Exclusive ISO date, zoned timestamp, or epoch milliseconds'),
    limit: z.int().min(1).max(5000).default(500),
};
const candleInput = z.strictObject({ ...range, market: z.enum(['spot', 'perp']), interval: z.enum(intervals) });
const fundingInput = z.strictObject(range);
const path = z.string().min(1).max(4096).describe('SQLite file within the configured database directory');
const local = { readOnlyHint: true, openWorldHint: false };
const remote = { readOnlyHint: true, openWorldHint: true };
function result(data) {
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { ...data } };
}
export function createServer(dbDir, timeoutMs) {
    const server = new McpServer(identity);
    async function withDeadline(request, work) {
        request.throwIfAborted();
        const controller = new AbortController();
        const cancel = () => controller.abort(request.reason);
        request.addEventListener('abort', cancel, { once: true });
        const timer = setTimeout(() => controller.abort(new Error('Market data request timed out')), timeoutMs);
        try {
            return await work(controller.signal);
        }
        finally {
            clearTimeout(timer);
            request.removeEventListener('abort', cancel);
        }
    }
    server.registerTool('list_supported_exchanges', {
        description: 'List exchange SDKs, markets, intervals, native symbol examples and funding capabilities.',
        inputSchema: z.strictObject({}), annotations: local,
    }, () => result({ exchanges: capabilities }));
    server.registerTool('fetch_candles', {
        description: 'Fetch spot or linear perpetual OHLCV in [start,end), with decimal strings and a gap/duplicate audit.',
        inputSchema: candleInput, annotations: remote,
    }, async (input, extra) => {
        const { rows, summary } = await withDeadline(extra.signal, signal => fetchCandles(input, signal));
        return result({ candles: rows, summary });
    });
    server.registerTool('fetch_funding_history', {
        description: 'Fetch perpetual funding observations, rate statistics and simple annualized APR (percent).',
        inputSchema: fundingInput, annotations: remote,
    }, async (input, extra) => {
        const { rows, summary } = await withDeadline(extra.signal, signal => fetchFunding(input, signal));
        return result({ funding: rows, summary });
    });
    server.registerTool('export_to_sqlite', {
        description: 'Upsert a candle series, a perpetual funding series, or both in one atomic local SQLite export.',
        inputSchema: z.strictObject({ path, candles: candleInput.optional(), funding: fundingInput.optional() })
            .refine(input => input.candles || input.funding, 'Specify candles, funding, or both'),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    }, async (input, extra) => {
        const file = await databasePath(dbDir, input.path);
        const { candles, funding } = await withDeadline(extra.signal, async (signal) => {
            const candles = input.candles && await fetchCandles(input.candles, signal);
            const funding = input.funding && await fetchFunding(input.funding, signal);
            signal.throwIfAborted();
            return { candles, funding };
        });
        if (await databasePath(dbDir, input.path) !== file)
            throw new Error('Database path changed');
        await save(file, candles?.rows ?? [], funding?.rows ?? []);
        return result({ path: file, counts: { candles: candles?.rows.length ?? 0, funding: funding?.rows.length ?? 0 },
            integrity: { candles: candles?.summary, funding: funding?.summary } });
    });
    server.registerTool('query_sqlite', {
        description: 'Run one read-only SELECT or WITH query. Returns column names, row arrays and truncation status.',
        inputSchema: z.strictObject({ path, sql: z.string().min(1).max(32768), limit: z.int().min(1).max(1000).default(200) }),
        annotations: local,
    }, async (input) => result(await query(await databasePath(dbDir, input.path), input.sql, input.limit)));
    server.registerTool('summarize_dataset', {
        description: 'List SQLite tables, research series, row counts, timestamp ranges and interior candle gaps.',
        inputSchema: z.strictObject({ path }), annotations: local,
    }, async (input) => result(await summarize(await databasePath(dbDir, input.path))));
    return server;
}
