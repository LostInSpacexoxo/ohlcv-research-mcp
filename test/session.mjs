import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

export async function session(mode, dir, fixture, timeout = 45000) {
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const args = fixture ? ['--import', new URL('./redirect-sdk.mjs', import.meta.url).href] : [];
  args.push(cli, '--db-dir', dir, '--timeout-ms', String(timeout));
  const env = fixture ? { OHLCV_FIXTURE: fixture.url } : {};
  const client = new Client({ name: 'research-probe', version: '0.1.0' });
  let transport, child, url, exited;
  if (mode === 'stdio') {
    // Default transport selection is part of the CLI contract.
    transport = new StdioClientTransport({ command: process.execPath, args, env });
  } else {
    child = spawn(process.execPath, [...args, '--http', '--host', '127.0.0.1', '--port', '0'],
      { stdio: ['ignore', 'ignore', 'pipe'], env });
    exited = once(child, 'exit');
    try {
      url = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('HTTP startup timed out')), 10000);
        const done = callback => value => { clearTimeout(timer); callback(value); };
        child.stderr.setEncoding('utf8');
        let stderr = '';
        child.stderr.on('data', chunk => {
          stderr += chunk;
          const match = /Listening at (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(stderr);
          if (match) done(resolve)(match[1]);
        });
        exited.then(done(() => reject(new Error(stderr || 'HTTP server exited'))), done(reject));
      });
      transport = new StreamableHTTPClientTransport(new URL(url));
    } catch (error) {
      child.kill();
      throw error;
    }
  }
  try {
    await client.connect(transport);
  } catch (error) {
    await transport.close();
    child?.kill();
    throw error;
  }
  async function stop(signal = 'SIGTERM') {
    if (child) {
      await client.close();
      child.kill(signal);
      const [code, reason] = await exited;
      assert.deepEqual([code, reason], [0, null]);
    } else if (transport.pid) {
      const closed = new Promise(resolve => { client.onclose = resolve; });
      process.kill(transport.pid, signal);
      await closed;
      await client.close();
    }
  }
  return { client, url, stop };
}

export async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name + ': ' + JSON.stringify(result.content));
  assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
  return result.structuredContent;
}
