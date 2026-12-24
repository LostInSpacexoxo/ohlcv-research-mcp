import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
for (const mode of ['stdio', 'http']) {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    test(mode + ' exits cleanly on ' + signal, { timeout: 10000 }, async t => {
      const args = mode === 'http' ? ['--http', '--port', '0'] : ['--stdio'];
      const child = spawn(process.execPath, [cli, ...args], { stdio: 'pipe' });
      t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL'); });
      const exited = once(child, 'exit');
      const reader = createInterface({ input: mode === 'http' ? child.stderr : child.stdout });
      const ready = once(reader, 'line');
      if (mode === 'stdio') {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
          protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'shutdown', version: '1' },
        } }) + '\n');
      }
      const [line] = await Promise.race([ready, exited.then(() => { throw new Error('Exited before startup'); })]);
      if (mode === 'stdio') assert.equal(JSON.parse(line).result.serverInfo.name, 'ohlcv-research-mcp');
      else assert.match(line, /^Listening at http:\/\/127\.0\.0\.1:/);
      child.kill(signal);
      assert.deepEqual(await exited, [0, null]);
    });
  }
}
