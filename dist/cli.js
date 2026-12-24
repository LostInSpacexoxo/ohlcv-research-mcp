#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { mkdir, realpath } from 'node:fs/promises';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, identity } from './server.js';
import { listen } from './http.js';
function number(value, min, max, label) {
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
        throw new Error('Invalid ' + label);
    return Number(value);
}
async function main() {
    const { values } = parseArgs({ options: {
            stdio: { type: 'boolean' }, http: { type: 'boolean' },
            host: { type: 'string', default: '127.0.0.1' }, port: { type: 'string', default: '3000' },
            'db-dir': { type: 'string', default: process.cwd() },
            'timeout-ms': { type: 'string', default: '45000' },
            help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
        } });
    if (values.help || values.version) {
        console.log(values.version ? identity.version :
            'ohlcv-research-mcp [--stdio | --http --host HOST --port PORT] [--db-dir DIR] [--timeout-ms MS]');
        return;
    }
    if (values.stdio && values.http)
        throw new Error('Choose one transport');
    const timeoutMs = number(values['timeout-ms'], 1, 300000, 'timeout');
    const port = number(values.port, 0, 65535, 'port');
    await mkdir(values['db-dir'], { recursive: true });
    const dir = await realpath(values['db-dir']);
    let stop;
    if (values.http) {
        stop = await listen(values.host, port, dir, timeoutMs);
    }
    else {
        const server = createServer(dir, timeoutMs);
        await server.connect(new StdioServerTransport());
        stop = () => server.close();
        process.stdin.once('end', stop);
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
}
main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
