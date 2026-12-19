import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PLUGIN_API } from '@tableforge/protocol';
import { ZipFile } from 'yazl';

function pluginFiles(id: string, minPlayers: number, maxPlayers: number, server: string) {
  const manifest = {
    id, version: '0.1.0', apiVersion: PLUGIN_API, name: '测试游戏',
    modes: [{ id: id === 'fixture-game' ? 'duel' : 'greeting', label: '测试模式', minPlayers, maxPlayers }],
  };
  return new Map<string, Buffer>([
    ['manifest.json', Buffer.from(JSON.stringify(manifest))],
    ['server.mjs', Buffer.from(server)],
    ['client.mjs', Buffer.from('export default function mount() {}')],
    [`assets/${id}.background.table.svg`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['assets/fallback.png', Buffer.from('fallback')],
  ]);
}

export async function createFixtureGame(directory: string) {
  const files = pluginFiles('fixture-game', 2, 2, `export default {
    create() { return { count: 0, greeted: [] }; },
    apply(state, playerId, action) {
      if (action !== 'greet') throw new Error('invalid action');
      return { state: { count: state.count + 1, greeted: [...state.greeted, playerId] } };
    },
    view(state, playerId) { return { count: state.count, greeted: state.greeted.includes(playerId) }; },
    botAction(view) { return view.greeted ? null : 'greet'; }
  };`);
  for (const [name, data] of files) {
    const path = join(directory, name);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, data);
  }
}

export async function fixtureSecondArchive() {
  const files = pluginFiles('fixture-second', 1, 1, `export default {
    create() { return 0; },
    apply(state, playerId, action) {
      if (action !== 'hello') throw new Error('invalid action');
      return { state: state + 1 };
    },
    view(state) { return state; }
  };`);
  const zip = new ZipFile();
  for (const [name, data] of files) zip.addBuffer(data, name);
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks);
}
