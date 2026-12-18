import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { io } from 'socket.io-client';
import type { Reply, Session, Snapshot } from '@tableforge/protocol';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { readPluginArchive } from '../apps/server/src/plugin-archive.ts';

test('one human can fill an identity room with active bots and reach their next decision', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tableforge-bot-'));
  const manifest = JSON.parse(await readFile('plugins/three-kingdoms-duel/manifest.json', 'utf8'));
  const files = await readPluginArchive(await readFile(`release/three-kingdoms-duel@${manifest.version}.zip`));
  const plugin = join(dir, 'plugins', `three-kingdoms-duel@${manifest.version}`);
  for (const [name, data] of files) {
    const dest = join(plugin, name);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, data);
  }
  const child = spawn(process.execPath, ['apps/server/src/index.ts'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', PLUGINS_DIR: join(dir, 'plugins'),
      DATABASE_PATH: join(dir, 'test.db'), ASSET_PACKS_DIR: join(dir, 'legacy-assets'),
      PLUGINS_ASSET_PACKS_DIR: join(dir, 'plugins-assets'), MAINTENANCE_PASSWORD: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    await rm(dir, { recursive: true, force: true });
  });
  const [address] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('server exited'); })]);
  const url = String(address).trim().split(' ').at(-1)!;
  const socket = io(url, { forceNew: true, autoConnect: false, reconnection: false });
  t.after(() => socket.disconnect());
  let snapshot: Snapshot | undefined;
  socket.on('snapshot', value => { snapshot = value; });
  await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); socket.connect(); });
  async function command<T>(event: string, value: unknown = null): Promise<T> {
    const result: Reply<T> = await socket.timeout(3000).emitWithAck(event, value);
    if (!result.ok) throw new Error(`${event}: ${result.error}`);
    return result.data;
  }
  async function until(predicate: (snapshot: Snapshot) => boolean) {
    for (let i = 0; i < 1000; i++) { if (snapshot && predicate(snapshot)) return snapshot; await delay(10); }
    throw new Error('snapshot timed out: ' + JSON.stringify(snapshot));
  }
  const user = await command<Session>('auth', { kind: 'register', nickname: '房主' });
  await command('room:create', { name: '机器人测试', gameId: 'three-kingdoms-duel', modeId: 'identity' });
  await command('room:configure', { name: '机器人测试', modeId: 'identity', gameOptions: { cardPackIds: ['standard', 'example'], heroPackIds: ['example'], debugMode: false, cardPresentationMs: 0 } });
  await command('room:fill-bots');
  const room = await until(state => state.room?.members.length === 4);
  assert.equal(room.room!.members.filter(member => member.bot).length, 3);
  await command('room:ready', true);
  await command('match:start');
  const selection = await until(state => (state.room?.view as BattleView | undefined)?.heroSelection?.playerId === user.id);
  const initial = selection.room!.view as BattleView;
  assert.deepEqual(initial.heroSelection!.options.map(hero => hero.id), ['frontier-captain']);
  await command('match:action', { matchId: selection.room!.matchId, action: {
    type: 'choose-hero', turn: initial.turn, heroId: initial.heroSelection!.options[0].id,
  } });
  const ready = await until(state => {
    const view = state.room?.view as BattleView | undefined;
    return !!view && !view.heroSelection && (!!view.choice?.own || (view.activeId === user.id && view.phase === 'play' && !view.choice));
  });
  assert.equal((ready.room!.view as BattleView).seats.length, 4);
  assert.ok((ready.room!.view as BattleView).seats.every(seat => seat.heroId === 'frontier-captain'));
  assert.deepEqual((ready.room!.gameOptions as { cardPackIds: string[] }).cardPackIds, ['standard', 'example']);
});
