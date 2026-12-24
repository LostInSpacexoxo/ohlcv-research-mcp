import { constants } from 'node:fs';
import { lstat, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import lockfile from 'proper-lockfile';
import initSqlJs from 'sql.js';
import { minutes } from './model.js';
const schema = `CREATE TABLE IF NOT EXISTS candles (
  exchange TEXT NOT NULL, market TEXT NOT NULL, symbol TEXT NOT NULL, interval TEXT NOT NULL,
  openTimeMs INTEGER NOT NULL, openTimeIso TEXT NOT NULL, open TEXT NOT NULL, high TEXT NOT NULL,
  low TEXT NOT NULL, close TEXT NOT NULL, volume TEXT NOT NULL, quoteVolume TEXT,
  PRIMARY KEY(exchange,market,symbol,interval,openTimeMs));
CREATE TABLE IF NOT EXISTS funding_rates (
  exchange TEXT NOT NULL, symbol TEXT NOT NULL, fundingTimeMs INTEGER NOT NULL, fundingTimeIso TEXT NOT NULL,
  fundingRate TEXT NOT NULL, fundingIntervalHours REAL, markPrice TEXT, PRIMARY KEY(exchange,symbol,fundingTimeMs));`;
function inside(root, file) {
    const rel = relative(root, file);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
        throw new Error('Database path must be inside the configured database directory');
}
function missing(error) {
    return error.code === 'ENOENT';
}
export async function databasePath(root, input) {
    const dir = await realpath(root);
    const target = resolve(dir, input);
    inside(dir, target);
    const file = join(await realpath(dirname(target)), basename(target));
    inside(dir, file);
    try {
        if (!(await lstat(file)).isFile())
            throw new Error('Database path must name a regular file');
    }
    catch (error) {
        if (!missing(error))
            throw error;
    }
    return file;
}
let engine;
export async function openDatabase(file, create = false) {
    let bytes;
    try {
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            if (!(await handle.stat()).isFile())
                throw new Error('Expected regular database file');
            bytes = await handle.readFile();
        }
        finally {
            await handle.close();
        }
    }
    catch (error) {
        if (!create || !missing(error))
            throw error;
    }
    if (bytes && bytes.toString('latin1', 0, 16) !== 'SQLite format 3\0')
        throw new Error('Expected an existing SQLite database');
    const SQL = await (engine ??= initSqlJs());
    const db = new SQL.Database(bytes);
    db.run('PRAGMA trusted_schema=OFF');
    return db;
}
function upsert(db, table, keys, fields, rows) {
    const columns = [...keys, ...fields];
    const assignments = fields.map(field => field + '=excluded.' + field).join(',');
    const statement = db.prepare(`INSERT INTO ${table} (${columns.join(',')})
    VALUES (${columns.map(() => '?').join(',')})
    ON CONFLICT (${keys.join(',')}) DO UPDATE SET ${assignments}`);
    try {
        for (const row of rows)
            statement.run(columns.map(key => row[key] ?? null));
    }
    finally {
        statement.free();
    }
}
export async function save(file, candles, funding) {
    const release = await lockfile.lock(file, { realpath: false, retries: { retries: 5, minTimeout: 40 } });
    try {
        const db = await openDatabase(file, true);
        try {
            db.run('BEGIN');
            db.run(schema);
            upsert(db, 'candles', ['exchange', 'market', 'symbol', 'interval', 'openTimeMs'], ['openTimeIso',
                'open', 'high', 'low', 'close', 'volume', 'quoteVolume'], candles);
            upsert(db, 'funding_rates', ['exchange', 'symbol', 'fundingTimeMs'], ['fundingTimeIso',
                'fundingRate', 'fundingIntervalHours', 'markPrice'], funding);
            db.run('COMMIT');
            const temp = join(dirname(file), '.ohlcv-' + randomUUID());
            try {
                await writeFile(temp, db.export(), { flag: 'wx', mode: 0o600 });
                await rename(temp, file);
            }
            finally {
                await rm(temp, { force: true });
            }
        }
        finally {
            db.close();
        }
    }
    finally {
        await release();
    }
}
// Isolate synchronous WASM queries so expensive joins cannot stall other MCP requests.
export function query(file, sql, limit) {
    const worker = new Worker(new URL('./query-worker.js', import.meta.url), {
        workerData: { file, sql, limit }, execArgv: [],
    });
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error('SQLite query timed out'));
            void worker.terminate();
        }, 5000);
        worker.once('message', message => message.error ? reject(new Error(message.error)) : resolve(message.result));
        worker.once('error', reject);
        worker.once('exit', code => {
            clearTimeout(timer);
            if (code)
                reject(new Error('SQLite query worker stopped'));
        });
    });
}
function select(db, sql) {
    const stmt = db.prepare(sql);
    try {
        const rows = [];
        while (stmt.step())
            rows.push(stmt.getAsObject());
        return rows;
    }
    finally {
        stmt.free();
    }
}
export async function summarize(file) {
    const db = await openDatabase(file);
    try {
        db.run('PRAGMA query_only=ON');
        const tables = select(db, "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").map(r => r.name);
        let series = [];
        const gaps = [];
        if (tables.includes('candles')) {
            series = series.concat(select(db, `SELECT 'candles' AS dataset, exchange, market, symbol, interval, count(*) AS count,
        min(openTimeMs) AS minTimeMs, max(openTimeMs) AS maxTimeMs FROM candles GROUP BY exchange,market,symbol,interval`));
            const stmt = db.prepare(`SELECT exchange,market,symbol,interval,openTimeMs,
        lag(openTimeMs) OVER (PARTITION BY exchange,market,symbol,interval ORDER BY openTimeMs) AS previous FROM candles`);
            try {
                while (stmt.step()) {
                    const { openTimeMs, previous, ...key } = stmt.getAsObject();
                    if (previous === null)
                        continue;
                    const step = minutes[key.interval] * 60_000;
                    const count = Math.ceil((Number(openTimeMs) - Number(previous)) / step) - 1;
                    if (count > 0)
                        gaps.push({ ...key, firstMissingMs: Number(previous) + step,
                            lastMissingMs: Number(previous) + count * step, count });
                }
            }
            finally {
                stmt.free();
            }
        }
        if (tables.includes('funding_rates'))
            series = series.concat(select(db, `SELECT 'funding_rates' AS dataset, exchange, 'perp' AS market, symbol, NULL AS interval,
        count(*) AS count, min(fundingTimeMs) AS minTimeMs, max(fundingTimeMs) AS maxTimeMs
        FROM funding_rates GROUP BY exchange,symbol`));
        const counts = {};
        for (const table of ['candles', 'funding_rates']) {
            if (tables.includes(table))
                counts[table] = 0;
        }
        let minTimeMs = null;
        let maxTimeMs = null;
        for (const row of series) {
            counts[String(row.dataset)] += Number(row.count);
            const first = Number(row.minTimeMs), last = Number(row.maxTimeMs);
            minTimeMs = Math.min(minTimeMs ?? first, first);
            maxTimeMs = Math.max(maxTimeMs ?? last, last);
        }
        return { tables, counts, minTimeMs, maxTimeMs, series, gaps };
    }
    finally {
        db.close();
    }
}
