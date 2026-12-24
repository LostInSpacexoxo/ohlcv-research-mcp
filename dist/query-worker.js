import { parentPort, workerData } from 'node:worker_threads';
import { openDatabase } from './database.js';
function skipTrivia(sql) {
    return sql.replace(/^(?:[ \t\r\n\f]+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '');
}
async function run(file, sql, limit) {
    const source = skipTrivia(sql);
    if (!/^(?:SELECT|WITH)\b/i.test(source) || source.includes('\0'))
        throw new Error('Expected one SELECT or WITH query');
    const db = await openDatabase(file);
    try {
        db.run('PRAGMA query_only=ON');
        // Let SQLite locate the statement boundary, including quoted/commented semicolons.
        const first = db.prepare(source);
        let select;
        try {
            select = first.getSQL();
            if (skipTrivia(source.slice(select.length)))
                throw new Error('Expected a single statement');
        }
        finally {
            first.free();
        }
        // A subquery can only be a SELECT. In particular, WITH ... DELETE is invalid here.
        const stmt = db.prepare('SELECT * FROM (\n' + select.replace(/;\s*$/, '') + '\n) LIMIT ?');
        try {
            stmt.bind([limit + 1]);
            const columns = stmt.getColumnNames();
            const rows = [];
            while (stmt.step()) {
                if (rows.length === limit)
                    return { columns, rows, truncated: true };
                rows.push(stmt.get());
            }
            return { columns, rows, truncated: false };
        }
        finally {
            stmt.free();
        }
    }
    finally {
        db.close();
    }
}
try {
    const { file, sql, limit } = workerData;
    parentPort.postMessage({ result: await run(file, sql, limit) });
}
catch (error) {
    parentPort.postMessage({ error: error.message });
}
