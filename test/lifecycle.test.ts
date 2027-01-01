import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { ZipFile } from 'yazl';
import type { Socket } from 'socket.io-client';
import type { Reply, Session, Snapshot } from '@tableforge/protocol';
import { readPluginArchive } from '../apps/server/src/plugin-archive.ts';
import { createFixtureGame, fixtureSecondArchive } from './fixtures/plugins.ts';
import { defaultPackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';

function reply<T>(socket: Socket, event: string, value: unknown = null): Promise<Reply<T>> {
  return socket.timeout(2000).emitWithAck(event, value);
}

async function command<T = undefined>(socket: Socket, event: string, value: unknown = null): Promise<T> {
  const result = await reply<T>(socket, event, value);
  if (!result.ok) throw new Error(`${event}: ${result.error}`);
  return result.data;
}

test('room lifecycle, authorized plugin installation and persistence across restart', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tableforge-test-'));
  const pluginRoot = join(directory, 'plugins');
  await createFixtureGame(join(pluginRoot, 'fixture-game@0.1.0'));
  const children = new Set<ReturnType<typeof spawn>>();
  const sockets = new Set<Socket>();
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, 'exit');
      }
    }
    await rm(directory, { recursive: true, force: true });
  });
  async function start() {
    const child = spawn(process.execPath, ['apps/server/src/index.ts'], {
      env: {
        ...process.env, HOST: '127.0.0.1', PORT: '0', DATABASE_TYPE: 'sqlite',
        DATABASE_PATH: join(directory, 'test.db'), RECONNECT_SECONDS: '2',
        PLUGINS_DIR: pluginRoot, ASSET_PACKS_DIR: join(directory, 'legacy-assets'),
        PLUGINS_ASSET_PACKS_DIR: join(directory, 'plugins-assets'), PUBLIC_ORIGIN: '', MAINTENANCE_PASSWORD: 'local-admin-test',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.add(child);
    const [address] = await Promise.race([
      once(child.stdout, 'data'), once(child, 'exit').then(code => { throw new Error('Server exited: ' + code); }),
    ]);
    return { child, url: String(address).trim().split(' ').at(-1)! };
  }
  let { child, url } = await start();

  async function guest(form: object) {
    const socket = io(url, { forceNew: true, autoConnect: false, reconnection: false });
    sockets.add(socket);
    let snapshot: Snapshot | undefined;
    socket.on('snapshot', next => { snapshot = next; });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
      socket.connect();
    });
    assert.equal((await reply(socket, 'snapshot:sync')).ok, false);
    const auth = await command<Session>(socket, 'auth', form);
    return {
      socket, auth,
      async until(predicate: (current: Snapshot) => boolean) {
        for (let i = 0; i < 350; i++) {
          if (snapshot && predicate(snapshot)) return snapshot;
          await delay(10);
        }
        throw new Error('Expected snapshot not received: ' + JSON.stringify(snapshot));
      },
    };
  }

  const a = await guest({ kind: 'register', nickname: '房主', password: 'guest-password' });
  const b = await guest({ kind: 'register', nickname: '访客' });
  const lobby = await a.until(s => s.games.length === 1);
  const synced = await command<Snapshot>(a.socket, 'snapshot:sync');
  assert.equal(synced.me.id, a.auth.id);
  assert.ok(typeof synced.revision === 'number' && synced.revision > (lobby.revision ?? -1));
  assert.match(await (await fetch(url)).text(), /TableForge/);
  assert.equal((await fetch(url + lobby.games[0].clientUrl)).status, 200);
  assert.equal((await fetch(url + lobby.games[0].assetBase + 'fixture-game.background.table.svg')).status, 200);
  assert.equal((await fetch(url + lobby.games[0].clientUrl.replace('client.mjs', 'server.mjs'))).status, 404);

  await command(a.socket, 'room:create', { name: '测试房', gameId: lobby.games[0].id, modeId: 'duel', password: 'room-secret' });
  const listed = await b.until(s => s.rooms.length === 1);
  const id = listed.rooms[0].id;
  assert.equal(listed.rooms[0].locked, true);
  assert.equal(JSON.stringify(listed).includes('room-secret'), false);
  assert.equal((await reply(b.socket, 'room:join', { id, password: 'wrong' })).ok, false);
  await command(b.socket, 'room:join', { id, password: 'room-secret' });
  await command(a.socket, 'room:ready', true);
  assert.equal((await reply(a.socket, 'match:start')).ok, false);
  await command(a.socket, 'room:configure', { name: '新房名', modeId: 'duel' });
  await a.until(s => s.room?.name === '新房名' && s.room.members.every(m => !m.ready));
  await command(a.socket, 'room:ready', true);
  await command(b.socket, 'room:ready', true);
  assert.equal((await reply(b.socket, 'match:start')).ok, false);
  await command(a.socket, 'match:start');
  const active = await a.until(s => s.room?.phase === 'playing');
  const action = { matchId: active.room!.matchId, action: 'greet' };
  await command(a.socket, 'match:action', action);
  const otherView = await b.until(s => (s.room?.view as { count?: number })?.count === 1);
  assert.deepEqual(otherView.room!.view, { count: 1, greeted: false });
  const syncedHost = await command<Snapshot>(a.socket, 'snapshot:sync');
  const syncedGuest = await command<Snapshot>(b.socket, 'snapshot:sync');
  assert.deepEqual(syncedHost.room!.view, { count: 1, greeted: true });
  assert.deepEqual(syncedGuest.room!.view, { count: 1, greeted: false });
  assert.ok(syncedGuest.revision! > syncedHost.revision!);

  b.socket.disconnect();
  await a.until(s => s.room?.phase === 'paused');
  assert.equal((await reply(a.socket, 'match:action', action)).ok, false);
  const resumed = await guest({ kind: 'resume', token: b.auth.token });
  assert.equal(resumed.auth.id, b.auth.id);
  await resumed.until(s => s.room?.phase === 'playing' && s.room.matchId === action.matchId);
  await command(resumed.socket, 'match:action', action);
  await command(a.socket, 'match:finish');
  await a.until(s => s.room?.phase === 'waiting' && s.room.members.every(m => !m.ready));
  await command(a.socket, 'room:ready', true);
  await command(resumed.socket, 'room:ready', true);
  await command(a.socket, 'match:start');
  assert.equal((await reply(a.socket, 'match:action', action)).ok, false);

  resumed.socket.disconnect();
  await a.until(s => s.room?.phase === 'paused');
  const managedGuest = await a.until(s => s.room?.phase === 'playing' && s.room.members.some(m => m.id === b.auth.id && m.botTakeover));
  assert.equal(managedGuest.room!.count, 2);
  await a.until(s => (s.room?.view as { count?: number })?.count === 1);
  const rejoining = await guest({ kind: 'resume', token: b.auth.token });
  const guestBack = await rejoining.until(s => s.room?.phase === 'playing' && s.room.id === id);
  assert.equal(guestBack.room!.members.find(m => m.id === b.auth.id)?.botTakeover, false);
  assert.equal((guestBack.room!.view as { greeted: boolean }).greeted, true);
  await command(a.socket, 'match:finish');
  await command(a.socket, 'room:ready', true);
  await command(rejoining.socket, 'room:ready', true);
  await command(a.socket, 'match:start');
  a.socket.disconnect();
  await rejoining.until(s => s.room?.phase === 'paused');
  await rejoining.until(s => s.room?.phase === 'playing' && s.room.members.some(m => m.id === a.auth.id && m.botTakeover));
  const returnedHost = await guest({ kind: 'resume', token: a.auth.token });
  const hostBack = await returnedHost.until(s => s.room?.phase === 'playing' && s.room.hostId === a.auth.id);
  assert.equal(hostBack.room!.members.find(m => m.id === a.auth.id)?.botTakeover, false);
  await command(returnedHost.socket, 'room:leave');
  await rejoining.until(s => s.room === null && !s.rooms.length);

  const bundle = await fixtureSecondArchive();
  async function upload(zip: Buffer, credential?: string, confirm = false) {
    return fetch(url + '/api/maintenance/plugins', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip', ...(credential && { Authorization: 'Bearer ' + credential }),
        ...(confirm && { 'X-Confirm-Plugin-Upgrade': 'yes' }),
      },
      body: new Uint8Array(zip),
    });
  }
  async function zipFixture(files: Map<string, Buffer>, extra?: [string, Buffer]) {
    const zip = new ZipFile();
    for (const [path, data] of files) zip.addBuffer(data, path, { compress: false });
    if (extra) zip.addBuffer(extra[1], extra[0]);
    zip.end();
    const chunks: Buffer[] = [];
    for await (const chunk of zip.outputStream as AsyncIterable<Buffer>) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  assert.equal((await upload(bundle)).status, 401);
  assert.equal((await reply(rejoining.socket, 'maintenance:auth', 'wrong')).ok, false);
  const credential = await command<string>(rejoining.socket, 'maintenance:auth', 'local-admin-test');
  assert.equal((await upload(Buffer.from('invalid ZIP'), credential)).status, 400);
  const files = await readPluginArchive(bundle);
  const malformed = new Map(files);
  malformed.set('server.mjs', Buffer.from('export default {};'));
  assert.equal((await upload(await zipFixture(malformed), credential)).status, 400);
  const duplicate = await zipFixture(files, ['manifest.json', files.get('manifest.json')!]);
  assert.match((await (await upload(duplicate, credential)).json()).error, /重复/);
  const traversal = await zipFixture(files, ['aaa/outside', Buffer.from('no')]);
  const original = Buffer.from('aaa/outside');
  for (let index = traversal.indexOf(original); index !== -1; index = traversal.indexOf(original, index + original.length)) {
    traversal.write('../xoutside', index);
  }
  assert.equal((await upload(traversal, credential)).status, 400);
  const damaged = await zipFixture(files);
  const serverEntry = damaged.indexOf(files.get('server.mjs')!);
  assert.ok(serverEntry >= 0);
  damaged[serverEntry] ^= 1;
  assert.match((await (await upload(damaged, credential)).json()).error, /完整性/);
  assert.equal((await upload(bundle, credential)).status, 201);
  const updated = await rejoining.until(s => s.games.some(game => game.id === 'fixture-second'));
  const hello = updated.games.find(game => game.id === 'fixture-second')!;
  assert.equal((await fetch(url + hello.clientUrl)).status, 200);
  assert.equal((await upload(bundle, credential)).status, 400);
  await command(rejoining.socket, 'room:create', { name: 'Hello', gameId: hello.id, modeId: 'greeting' });
  await command(rejoining.socket, 'room:ready', true);
  await command(rejoining.socket, 'match:start');
  const helloMatch = await rejoining.until(s => s.room?.phase === 'playing');
  await command(rejoining.socket, 'match:action', { matchId: helloMatch.room!.matchId, action: 'hello' });
  await rejoining.until(s => s.room?.view === 1);
  await command(rejoining.socket, 'maintenance:logout');
  assert.equal((await upload(bundle, credential)).status, 401);

  child.kill();
  await once(child, 'exit');
  ({ url } = await start());
  const recovered = await guest({ kind: 'recover', id: a.auth.id, password: 'guest-password' });
  assert.equal(recovered.auth.id, a.auth.id);
  assert.notEqual(recovered.auth.token, a.auth.token);
  await recovered.until(s => s.room === null && !s.rooms.length && s.games.some(game => game.id === 'fixture-second'));
  const duelManifest = JSON.parse(await readFile('plugins/three-kingdoms-duel/manifest.json', 'utf8'));
  const installedVersion: string = duelManifest.version;
  const [major, minor, patch] = installedVersion.split('.').map(Number);
  const newerVersion = `${major}.${minor}.${patch + 1}`;
  const duelBundle = await readFile(`release/three-kingdoms-duel@${installedVersion}.zip`);
  const duelCredential = await command<string>(recovered.socket, 'maintenance:auth', 'local-admin-test');
  assert.equal((await upload(duelBundle, duelCredential)).status, 201);
  const duelLobby = await recovered.until(s => s.games.some(game => game.id === 'three-kingdoms-duel'));
  const duelGame = duelLobby.games.find(game => game.id === 'three-kingdoms-duel')!;
  assert.equal(duelGame.roomUi, 'plugin');
  const initialClient = await fetch(url + duelGame.clientUrl);
  assert.equal(initialClient.status, 200);
  assert.ok((await initialClient.arrayBuffer()).byteLength > 0);
  let rival = await guest({ kind: 'register', nickname: '对手' });
  await command(recovered.socket, 'room:create', { name: '边烽', gameId: duelGame.id, modeId: 'duel' });
  const rivalLobby = await rival.until(s => s.rooms.length === 1);
  const duelId = rivalLobby.rooms[0].id;
  await command(rival.socket, 'room:join', { id: duelId });
  const initial = await rival.until(s => s.room?.id === duelId);
  assert.deepEqual(initial.room!.gameOptions, { ...defaultPackOptions(duel), debugMode: false });
  assert.equal(initial.room!.policy?.tier, "fair");
  await command(recovered.socket, 'room:ready', true);
  await command(rival.socket, 'room:ready', true);
  const configuration = { name: '边烽', modeId: 'duel', gameOptions: { cardCounts: { strike: 16 }, cardPresentationMs: 120 } };
  const options = { cardCounts: {
    strike: 16, brace: 0, 'field-dressing': 0, scouting: 0, 'frontier-blade': 0, 'riveted-shield': 0,
  }, debugMode: true, cardPresentationMs: 120 };
  assert.equal((await reply(rival.socket, 'room:configure', configuration)).ok, false);
  for (const cardCounts of [{ strike: 0 }, { strike: 121 }, { strike: 8.5 }, { brace: 10 }, { unknown: 20 }]) {
    assert.equal((await reply(recovered.socket, 'room:configure', { ...configuration, gameOptions: { cardCounts } })).ok, false);
  }
  await command(recovered.socket, 'room:configure', configuration);
  const selectedPool = await rival.until(s => JSON.stringify(s.room?.gameOptions) === JSON.stringify(options));
  assert.ok(selectedPool.room!.members.every(member => !member.ready));
  assert.equal((await reply(recovered.socket, 'match:start')).ok, false);
  await command(recovered.socket, 'room:ready', true);
  await command(rival.socket, 'room:ready', true);
  await command(recovered.socket, 'match:start');
  const started = await recovered.until(s => s.room?.phase === 'playing');
  assert.equal((started.room!.view as View).deckCount, 12);
  assert.equal((await reply(recovered.socket, 'room:configure', configuration)).ok, false);
  assert.deepEqual((started.room!.view as View).seats.find(seat => seat.id === recovered.auth.id)!.hand[0].source, {
    packId: 'example', packName: '示例牌包',
  });
  const clients = [recovered, rival];
  const first = clients.find(client => client.auth.id === (started.room!.view as { activeId: string }).activeId)!;
  const second = clients.find(client => client !== first)!;
  type View = import('../plugins/three-kingdoms-duel/model.ts').BattleView;
  const matchId = started.room!.matchId;
  const acted = (client: typeof recovered, action: object) => reply(client.socket, 'match:action', { matchId, action });
  assert.equal((await acted(second, { type: 'end-turn', turn: 1 })).ok, false);
  for (let turn = 1; turn <= 7; turn++) {
    const actor = turn % 2 ? first : second;
    const target = turn % 2 ? second : first;
    const state = (await actor.until(s => (s.room?.view as View | null)?.turn === turn)).room!.view as View;
    const self = state.seats.find(seat => seat.id === actor.auth.id)!;
    const other = state.seats.find(seat => seat.id === target.auth.id)!;
    assert.equal(other.hand.length, 0);
    assert.ok(Number.isInteger(other.handCount) && other.handCount >= 0);
    if (turn === 1) assert.equal(other.handCount, 2);
    assert.deepEqual(self.equipment, { weapon: null, armor: null, accessory1: null, accessory2: null });
    const strike = { type: 'play-card', turn, cardId: self.hand[0].id, targetId: target.auth.id };
    assert.equal((await acted(actor, { ...strike, targetId: actor.auth.id })).ok, false);
    assert.equal((await acted(actor, strike)).ok, true);
    if (turn === 7) break;
    const hit = await target.until(s => {
      const view = s.room?.view as View | null;
      return view?.turn === turn && view.impact?.turn === turn && view.impact.targetId === target.auth.id;
    });
    const impact = (hit.room!.view as View).impact;
    assert.deepEqual(impact, { turn, sourceId: actor.auth.id, targetId: target.auth.id, label: '杀', amount: 1 });
    assert.equal((hit.room!.view as View).seats.find(seat => seat.id === target.auth.id)!.hp, other.hp - 1);
    assert.equal((await acted(actor, { ...strike, cardId: self.hand[1]?.id ?? self.hand[0].id })).ok, false);
    if (turn === 1) {
      assert.equal((await acted(actor, { type: 'discard-card', turn, cardId: other.id })).ok, false);
      assert.equal((await acted(actor, { type: 'discard-card', turn, cardId: self.hand[1].id })).ok, true);
      const afterDiscard = await actor.until(s => (s.room?.view as View | null)?.turn === 2);
      const view = afterDiscard.room!.view as View;
      assert.equal(view.seats.find(seat => seat.id === actor.auth.id)!.handCount, self.handCount - 2);
      assert.equal(view.discardCount, 2);
    } else {
      assert.equal((await acted(actor, { type: 'end-turn', turn })).ok, true);
    }
  }
  for (const client of clients) {
    const reset = await client.until(s => s.room?.phase === 'waiting' && !!s.room.lastResult);
    const final = reset.room!.lastResult as View;
    assert.equal(final.winnerId, first.auth.id);
    assert.equal(final.settlement?.rows[0].id, first.auth.id);
    assert.equal(final.settlement?.rows[0].points.damage, 435);
    assert.equal(final.settlement?.rows[0].points.outcome, 50);
    assert.ok(!('journal' in final));
    assert.ok(reset.room!.members.every(member => !member.ready));
    assert.equal((await acted(client, { type: 'end-turn', turn: 7 })).ok, false);
  }

  await command(recovered.socket, 'room:configure', {
    ...configuration, gameOptions: { cardCounts: { strike: 16, brace: 1 } },
  });
  await command(recovered.socket, 'room:ready', true);
  await command(rival.socket, 'room:ready', true);
  await command(recovered.socket, 'match:start');
  const oldDuel = await recovered.until(s => s.room?.phase === 'playing');
  const currentMatchId = oldDuel.room!.matchId;
  const duelAction = (client: typeof recovered, action: object) => reply(
    client.socket, 'match:action', { matchId: currentMatchId, action },
  );
  const opening = oldDuel.room!.view as View;
  if (opening.activeId === rival.auth.id) {
    assert.equal((await duelAction(rival, { type: 'end-turn', turn: opening.turn })).ok, true);
  }
  const actingView = (await recovered.until(s => (s.room?.view as View | null)?.activeId === recovered.auth.id)).room!.view as View;
  const attack = actingView.seats.find(seat => seat.id === recovered.auth.id)!.hand.find(card => card.category === 'attack')!;
  assert.equal((await duelAction(recovered, {
    type: 'play-card', turn: actingView.turn, cardId: attack.id, targetIds: [rival.auth.id],
  })).ok, true);
  const pending = (await rival.until(s => (s.room?.view as View | null)?.choice?.kind === 'respond')).room!.view as View;
  const choice = pending.choice!.own!;
  const waiting = (await recovered.until(s => (s.room?.view as View | null)?.choice?.kind === 'waiting')).room!.view as View;
  assert.equal(waiting.choice?.own, null);

  rival.socket.disconnect();
  await recovered.until(s => s.room?.phase === 'paused');
  assert.equal((await duelAction(recovered, { type: 'end-turn', turn: actingView.turn })).ok, false);
  rival = await guest({ kind: 'resume', token: rival.auth.token });
  clients[1] = rival;
  const reconnected = await rival.until(s => s.room?.phase === 'playing' && s.room.matchId === currentMatchId);
  assert.deepEqual((reconnected.room!.view as View).choice?.own, choice);
  const pass = { type: 'choose', turn: actingView.turn, choiceId: choice.id, selection: 'pass' };
  assert.equal((await duelAction(recovered, pass)).ok, false);
  assert.equal((await duelAction(rival, pass)).ok, true);
  assert.equal((await duelAction(rival, pass)).ok, false);
  const continued = (await rival.until(s => {
    const view = s.room?.view as View | null;
    return !!view?.impact && view.choice === null;
  })).room!.view as View;
  assert.equal(continued.seats.find(seat => seat.id === rival.auth.id)!.hp, 3);
  const other = await guest({ kind: 'register', nickname: '其他游戏玩家' });
  await command(other.socket, 'room:create', { name: '其他游戏', gameId: 'fixture-second', modeId: 'greeting' });
  await command(other.socket, 'room:ready', true);
  await command(other.socket, 'match:start');
  const otherMatch = (await other.until(s => s.room?.phase === 'playing')).room!.matchId;

  const nextFiles = await readPluginArchive(duelBundle);
  const nextManifest = JSON.parse(nextFiles.get('manifest.json')!.toString());
  nextManifest.version = newerVersion;
  nextFiles.set('manifest.json', Buffer.from(JSON.stringify(nextManifest)));
  const nextZip = await zipFixture(nextFiles);
  const invalidFiles = new Map(nextFiles);
  invalidFiles.set('server.mjs', Buffer.from('export default {};'));
  const invalidZip = await zipFixture(invalidFiles);

  const askInvalid = await upload(invalidZip, duelCredential);
  assert.equal(askInvalid.status, 409);
  assert.equal((await upload(invalidZip, duelCredential, true)).status, 400);
  assert.equal((await recovered.until(s => s.room?.matchId === oldDuel.room!.matchId)).room!.phase, 'playing');
  const existingClient = await fetch(url + duelGame.clientUrl);
  assert.equal(existingClient.status, 200);
  assert.ok((await existingClient.arrayBuffer()).byteLength > 0);

  const preview = await upload(nextZip, duelCredential);
  assert.equal(preview.status, 409);
  assert.deepEqual((await preview.json()).upgrade, {
    gameId: 'three-kingdoms-duel', name: '三国·边烽', currentVersion: installedVersion, incomingVersion: newerVersion,
  });
  const preserved = await other.until(s => s.rooms.some(room => room.id === duelId && room.phase === 'playing'));
  assert.equal(preserved.room!.matchId, otherMatch);
  assert.equal((await upload(invalidZip, duelCredential, true)).status, 409);
  assert.equal((await upload(nextZip, duelCredential, true)).status, 409);
  const upgraded = await upload(nextZip, duelCredential, true);
  assert.equal(upgraded.status, 201, await upgraded.text());
  for (const client of clients) {
    const displaced = await client.until(s => !s.room && s.games.some(game => game.id === duelGame.id && game.version === newerVersion));
    assert.ok(displaced.notice?.includes('已更新至 ' + newerVersion));
  }
  const stillPlaying = await other.until(s => s.games.some(game => game.id === duelGame.id && game.version === newerVersion));
  assert.equal(stillPlaying.room!.matchId, otherMatch);
  await command(other.socket, 'match:action', { matchId: otherMatch, action: 'hello' });
  assert.equal((await fetch(url + duelGame.clientUrl)).status, 404);
  assert.equal((await fetch(url + duelGame.clientUrl.replace(installedVersion, newerVersion))).status, 200);
  await command(recovered.socket, 'room:create', { name: '新版房', gameId: duelGame.id, modeId: 'duel' });
  await recovered.until(s => s.room?.name === '新版房');

  const upgradedServer = [...children].at(-1)!;
  upgradedServer.kill();
  await once(upgradedServer, 'exit');
  ({ url } = await start());
  const afterRestart = await guest({ kind: 'resume', token: recovered.auth.token });
  const activeGames = await afterRestart.until(s => s.games.some(game => game.id === duelGame.id));
  assert.deepEqual(activeGames.games.filter(game => game.id === duelGame.id).map(game => game.version), [newerVersion]);

});
