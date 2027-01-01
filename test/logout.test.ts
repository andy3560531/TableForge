import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { io } from 'socket.io-client';
import type { Reply, Session, Snapshot } from '@tableforge/protocol';
import { createFixtureGame } from './fixtures/plugins.ts';

test('退出登录撤销凭证，保护房间和未绑定游客，并允许在同一连接切换账号', { timeout: 20000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-logout-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugins = join(root, 'plugins');
  await createFixtureGame(join(plugins, 'fixture-game@0.1.0'));
  const server = spawn(process.execPath, ['apps/server/src/index.ts'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATABASE_PATH: ':memory:', PLUGINS_DIR: plugins,
      ASSET_PACKS_DIR: join(root, 'legacy'), PLUGINS_ASSET_PACKS_DIR: join(root, 'assets'), MAINTENANCE_PASSWORD: 'logout-test' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill();
      await once(server, 'exit');
    }
  });
  const [line] = await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('server exited'); })]);
  const socket = io(String(line).trim().split(' ').at(-1)!, { reconnection: false });
  t.after(() => { socket.disconnect(); });
  async function send<T>(event: string, value: unknown = null): Promise<T> {
    const result: Reply<T> = await socket.timeout(4000).emitWithAck(event, value);
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }
  const guest = await send<Session>('auth', { kind: 'register', nickname: '游客' });
  await assert.rejects(send('account:logout'), /放弃找回/);
  await assert.rejects(send('account:logout', { confirmGuestLoss: 'false' }), /放弃找回/);
  assert.equal((await send<Snapshot>('snapshot:sync')).me.id, guest.id);
  await send('account:logout', { confirmGuestLoss: true });
  await assert.rejects(send('snapshot:sync'), /请先登录/);
  await assert.rejects(send('auth', { kind: 'resume', token: guest.token }), /会话已失效/);

  const account = await send<Session>('auth', { kind: 'register', nickname: '玩家', login: 'player', password: 'test-only' });
  await send('room:create', { gameId: 'fixture-game', modeId: 'duel', name: '测试房间' });
  await assert.rejects(send('account:logout', { confirmGuestLoss: true }), /请先离开房间/);
  assert.ok((await send<Snapshot>('snapshot:sync')).room);
  await send('room:leave');
  const before = (await send<Snapshot>('snapshot:sync')).profile;
  await send('account:logout');
  await assert.rejects(send('auth', { kind: 'resume', token: account.token }), /会话已失效/);
  const recovered = await send<Session>('auth', { kind: 'recover', id: 'player', password: 'test-only' });
  assert.equal(recovered.id, account.id);
  assert.notEqual(recovered.token, account.token);
  assert.deepEqual((await send<Snapshot>('snapshot:sync')).profile, before);
});
