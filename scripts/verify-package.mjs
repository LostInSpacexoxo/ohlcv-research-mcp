import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import initSqlJs from 'sql.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'ohlcv-package-'));
const name = 'ohlcv-research-mcp';
const slug = 'LostInSpacexoxo/' + name;
const args = ['-y', 'github:' + slug, '--stdio'];
const json = async file => JSON.parse(await readFile(file, 'utf8'));

function npm(cwd, args) {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, npm_config_cache: join(temp, 'cache') },
  });
}

async function configs(dir, manifest) {
  const descriptor = await json(join(dir, 'server.json'));
  assert.equal(descriptor.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.equal(descriptor.name, 'io.github.' + slug);
  assert.equal(descriptor.name, manifest.mcpName);
  assert.ok(descriptor.description.length > 0 && descriptor.description.length <= 100);
  assert.equal(descriptor.version, manifest.version);
  assert.deepEqual(descriptor.repository, { url: 'https://github.com/' + slug, source: 'github' });
  assert.deepEqual(descriptor.packages, [{
    registryType: 'npm', identifier: name, version: manifest.version, transport: { type: 'stdio' },
  }]);
  const folder = join(dir, 'mcp-configs');
  for (const client of ['claude-code', 'claude-desktop', 'cursor']) {
    const config = await json(join(folder, client + '.json'));
    const extra = client === 'claude-code' ? { type: 'stdio' } : {};
    assert.deepEqual(config, { mcpServers: { [name]: { ...extra, command: 'npx', args } } });
  }
  const codex = parseToml(await readFile(join(folder, 'codex.toml'), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(codex)), { mcp_servers: { [name]: { command: 'npx', args } } });
  const opencode = await json(join(folder, 'opencode.json'));
  assert.deepEqual(opencode.mcp, { [name]: { type: 'local', command: ['npx', ...args], enabled: true } });
}

try {
  const [pack] = JSON.parse(npm(root, ['pack', '--json', '--ignore-scripts', '--pack-destination', temp]));
  const consumer = join(temp, 'consumer');
  await mkdir(consumer);
  await writeFile(join(consumer, 'package.json'), '{"private":true}');
  npm(consumer, ['install', '--no-fund', '--no-audit', '--ignore-scripts', join(temp, pack.filename)]);
  const dir = join(consumer, 'node_modules', name);
  const manifest = await json(join(dir, 'package.json'));
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.bin[name], 'dist/cli.js');
  assert.ok(['preinstall','install','postinstall','prepare'].every(key => !manifest.scripts[key]));
  assert.ok(Object.values(manifest.dependencies).every(value => /^\d+\.\d+\.\d+$/.test(value)));
  const bin = join(consumer, 'node_modules', '.bin', name);
  assert.equal(pack.files.find(f => f.path === manifest.bin[name]).mode & 0o777, 0o755);
  assert.ok((await stat(bin)).mode & 0o111);
  assert.equal(execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim(), manifest.version);
  for (const { path } of pack.files) {
    assert.match(path, /^(?:dist\/[\w/-]+\.js|mcp-configs\/[\w-]+\.(?:json|toml)|package\.json|server\.json|LICENSE|README\.md)$/);
    const contents = await readFile(join(dir, path), 'utf8');
    assert.doesNotMatch(contents, /\/(?:workspace|home|Users|private\/tmp)\/|[A-Z]:\\Users\\/i, path);
    assert.doesNotMatch(contents, /-----BEGIN [^-]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})\b/i, path);
    assert.doesNotMatch(contents, /(?:api[_-]?key|password|token)\s*["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i, path);
  }
  await configs(dir, manifest);

  const engine = await initSqlJs();
  const db = new engine.Database();
  db.run('CREATE TABLE sample (n INTEGER); INSERT INTO sample VALUES (42)');
  await writeFile(join(consumer, 'sample.db'), db.export());
  db.close();
  const client = new Client({ name: 'package-check', version: '0.1.0' });
  try {
    await client.connect(new StdioClientTransport({ command: bin, args: ['--stdio'], cwd: consumer }));
    assert.equal((await client.listTools()).tools.length, 6);
    const response = await client.callTool({ name: 'query_sqlite', arguments: { path: 'sample.db', sql: 'SELECT n FROM sample' } });
    assert.ok(!response.isError, JSON.stringify(response.content));
    assert.deepEqual(response.structuredContent.rows, [[42]]);
  } finally { await client.close(); }
  console.log(pack.filename + ': contents, permissions, metadata, five client configs, installation, MCP and WASM query passed');
} finally {
  await rm(temp, { recursive: true, force: true });
}
