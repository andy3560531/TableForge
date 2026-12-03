import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { io } from 'socket.io-client';
import { ZipFile } from 'yazl';
import type { Reply, Snapshot } from '@tableforge/protocol';

async function fixture() {
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify({ id: 'sample', name: '样例', version: '1.0.0', gameId: 'three-kingdoms-demo' })), 'manifest.json');
  zip.addBuffer(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'), 'assets/three-kingdoms-demo.background.table.png');
  zip.end(); const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('asset maintenance authentication, selection broadcast, fallback and restart persistence', { timeout: 20000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'asset-http-'));
  await cp('installed-plugins/three-kingdoms-demo@0.1.0', join(root, 'plugins', 'three-kingdoms-demo@0.1.0'), { recursive: true });
  await writeFile(join(root, 'plugins', 'three-kingdoms-demo@0.1.0', 'assets', 'fallback.png'), 'fallback');
  const children = new Set<ReturnType<typeof spawn>>();
  const sockets: ReturnType<typeof io>[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    await rm(root, { recursive: true, force: true });
  });
  async function start() {
    const child = spawn(process.execPath, ['apps/server/src/index.ts'], { env: { ...process.env, HOST: '127.0.0.1', PORT: '0',
      DATABASE_PATH: join(root, 'test.db'), PLUGINS_DIR: join(root, 'plugins'), ASSET_PACKS_DIR: join(root, 'legacy-assets'),
      PLUGINS_ASSET_PACKS_DIR: join(root, 'plugins-assets'), MAINTENANCE_PASSWORD: 'asset-test' }, stdio: ['ignore', 'pipe', 'inherit'] });
    children.add(child);
    const [output] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('server exited'); })]);
    return { child, url: String(output).trim().split(' ').at(-1)! };
  }
  let { child, url } = await start();
  const socket = io(url, { forceNew: true, autoConnect: false, reconnection: false }); sockets.push(socket);
  let snapshot: Snapshot | undefined; socket.on('snapshot', value => { snapshot = value; });
  await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); socket.connect(); });
  async function send<T>(event: string, value: unknown): Promise<T> {
    const result: Reply<T> = await socket.timeout(2000).emitWithAck(event, value);
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }
  await send('auth', { kind: 'register', nickname: '测试' });
  for (let i = 0; i < 200 && !snapshot; i++) await delay(10);
  assert.ok(snapshot);
  const oldRevision = snapshot.games[0].assetRevision;
  const base = url + '/api/maintenance/asset-packs';
  assert.equal((await fetch(base)).status, 401);
  const token = await send<string>('maintenance:auth', 'asset-test');
  const authorization = { Authorization: 'Bearer ' + token };
  const uploaded = await fetch(base, { method: 'POST', headers: { ...authorization, 'Content-Type': 'application/zip' }, body: new Uint8Array(await fixture()) });
  assert.equal(uploaded.status, 201);
  const asset = '/games/three-kingdoms-demo/0.1.0/assets/three-kingdoms-demo.background.table.svg';
  assert.match((await fetch(url + asset)).headers.get('content-type')!, /svg/);
  const select = await fetch(base + '/selection', { method: 'PUT', headers: { ...authorization, 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: 'three-kingdoms-demo', id: 'sample' }) });
  assert.equal(select.status, 200);
  for (let i = 0; i < 200 && snapshot.games[0].assetRevision === oldRevision; i++) await delay(10);
  assert.notEqual(snapshot.games[0].assetRevision, oldRevision);
  assert.match((await fetch(url + asset)).headers.get('content-type')!, /png/);
  assert.equal(await (await fetch(url + '/games/three-kingdoms-demo/0.1.0/assets/fallback.png')).text(), 'fallback');
  child.kill(); await once(child, 'exit');
  ({ child, url } = await start());
  assert.match((await fetch(url + asset)).headers.get('content-type')!, /png/);
});
