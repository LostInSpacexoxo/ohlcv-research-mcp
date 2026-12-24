import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { databasePath, save, summarize, query } from '../dist/database.js';

test('workspace confines existing and new databases, including symlinks', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'research-db-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'output');
  await mkdir(root);
  await symlink(temp, join(root, 'outside'));
  await symlink(join(temp, 'absent.db'), join(root, 'dangling.db'));
  for (const path of ['../test.db', join(temp, 'test.db'), 'outside/test.db', 'dangling.db'])
    await assert.rejects(databasePath(root, path));
  const file = await databasePath(root, 'history.db');
  await save(file, [], []);
  const empty = await summarize(file);
  assert.deepEqual(empty.counts, { candles: 0, funding_rates: 0 });
  assert.equal(empty.minTimeMs, null);
  const observation = { exchange: 'binance', symbol: 'BTCUSDT', fundingTimeMs: 0,
    fundingTimeIso: new Date(0).toISOString(), fundingRate: '0.0003' };
  await save(file, [], [observation]);
  await save(file, [], [{ ...observation, fundingRate: '0.0004' }]);
  assert.deepEqual((await query(file, 'SELECT fundingRate FROM funding_rates', 2)).rows, [['0.0004']]);
  const sql = "/* selection */ WITH x AS (SELECT ';' AS value) SELECT * FROM x; -- end";
  assert.deepEqual((await query(file, sql, 1)).rows, [[';']]);
  for (const sql of ['WITH x AS (SELECT 1) DELETE FROM candles', 'SELECT 1; SELECT 2',
    'PRAGMA query_only=0', "ATTACH 'other' AS db", 'SELECT 1) UNION SELECT 2 --'])
    await assert.rejects(query(file, sql, 2));
  await writeFile(join(root, 'ordinary'), 'preserve');
  await assert.rejects(save(join(root, 'ordinary'), [], []));
});
