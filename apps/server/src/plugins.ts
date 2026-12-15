import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { PLUGIN_API } from '@tableforge/protocol';
import type { GameInfo, GameManifest, GameRules, Mode } from '@tableforge/protocol';

export type Plugin = { info: GameInfo; rules: GameRules; directory: string };
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const version = /^\d+\.\d+\.\d+$/;

function validMode(mode: Mode): boolean {
  return !!mode && typeof mode.id === 'string' && mode.id.length <= 64 && slug.test(mode.id) &&
    typeof mode.label === 'string' && !!mode.label.trim() &&
    Number.isInteger(mode.minPlayers) && Number.isInteger(mode.maxPlayers) &&
    mode.minPlayers >= 1 && mode.maxPlayers >= mode.minPlayers && mode.maxPlayers <= 32;
}

function validate(manifest: GameManifest): void {
  if (!manifest || typeof manifest.id !== 'string' || manifest.id.length > 64 || !slug.test(manifest.id) ||
      typeof manifest.version !== 'string' || manifest.version.length > 32 || !version.test(manifest.version) ||
      (!Number.isInteger(manifest.apiVersion) || manifest.apiVersion < 1 || manifest.apiVersion > PLUGIN_API) ||
      (manifest.thumbnail !== undefined && (typeof manifest.thumbnail !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,179}\.(png|jpg|jpeg|webp|gif)$/.test(manifest.thumbnail))) ||
      (manifest.roomUi !== undefined && (manifest.apiVersion < 2 || manifest.roomUi !== 'plugin')) || typeof manifest.name !== 'string' || !manifest.name.trim() ||
      !Array.isArray(manifest.modes) || !manifest.modes.length || !manifest.modes.every(validMode) ||
      new Set(manifest.modes.map(mode => mode.id)).size !== manifest.modes.length) {
    throw new Error('插件清单无效，或接口版本不兼容');
  }
}

async function loadPlugin(manifest: GameManifest, directory: string, revision = ''): Promise<Plugin> {
  const entry = pathToFileURL(join(directory, 'server.mjs'));
  entry.search = revision;
  const rules: GameRules = (await import(entry.href)).default;
  if (!rules || ![rules.create, rules.apply, rules.view].every(fn => typeof fn === 'function')) {
    throw new Error('规则入口必须提供 create、apply、view');
  }
  if (rules.configureRoom !== undefined && typeof rules.configureRoom !== 'function') {
    throw new Error('规则入口必须提供有效的 configureRoom');
  }
  if (rules.botAction !== undefined && typeof rules.botAction !== 'function') throw new Error('机器人规则无效');
  if (rules.botTiming !== undefined && (typeof rules.botTiming !== 'function' || !rules.botAction)) throw new Error('机器人计时规则无效');
  if (rules.botProgressKey !== undefined && typeof rules.botProgressKey !== 'function') throw new Error('机器人进度规则无效');
  if ((rules.nextAutomatic !== undefined || rules.advanceAutomatic !== undefined) &&
      (typeof rules.nextAutomatic !== 'function' || typeof rules.advanceAutomatic !== 'function')) throw new Error('自动阶段规则无效');
  if (manifest.apiVersion < 5 && (rules.nextAutomatic !== undefined || rules.advanceAutomatic !== undefined)) throw new Error('自动阶段需要插件接口版本 5');
  const base = `/games/${manifest.id}/${manifest.version}`;
  return { info: {
    id: manifest.id, version: manifest.version, apiVersion: manifest.apiVersion,
    name: manifest.name, thumbnail: manifest.thumbnail, roomUi: manifest.roomUi, modes: manifest.modes.map(({ id, label, minPlayers, maxPlayers }) =>
      ({ id, label, minPlayers, maxPlayers })),
    clientUrl: base + '/client.mjs', assetBase: base + '/assets/',
  }, directory, rules };
}

export async function loadPlugins(root: string): Promise<Map<string, Plugin>> {
  const plugins = new Map<string, Plugin>();
  const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const candidates = new Map<string, { manifest: GameManifest; directory: string }>();
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    try {
      const directory = join(root, entry.name);
      const manifest: GameManifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
      validate(manifest);
      if (!(await stat(join(directory, 'client.mjs'))).isFile()) throw new Error('缺少客户端入口');
      const candidate = candidates.get(manifest.id);
      if (!candidate || isNewerVersion(manifest.version, candidate.manifest.version)) {
        candidates.set(manifest.id, { manifest, directory });
      }
    } catch (error) {
      console.error(`跳过插件 ${entry.name}：`, error);
    }
  }
  for (const [id, { manifest, directory }] of candidates) {
    try {
      plugins.set(id, await loadPlugin(manifest, directory));
    } catch (error) {
      console.error(`加载插件 ${id} 失败：`, error);
    }
  }
  return plugins;
}

const checkSyntax = promisify(execFile);

export function readManifest(files: Map<string, Buffer>): GameManifest {
  let manifest: GameManifest;
  try {
    manifest = JSON.parse(files.get('manifest.json')!.toString('utf8'));
    validate(manifest);
  } catch {
    throw new Error('插件清单无效，或接口版本不兼容');
  }
  return manifest;
}

export function isNewerVersion(next: string, current: string): boolean {
  const incoming = next.split('.').map(BigInt);
  const active = current.split('.').map(BigInt);
  for (let i = 0; i < incoming.length; i++) {
    if (incoming[i] !== active[i]) return incoming[i] > active[i];
  }
  return false;
}

export async function preparePlugin(
  root: string, manifest: GameManifest, files: Map<string, Buffer>,
  commit: (plugin: Plugin) => void,
): Promise<GameInfo> {
  await mkdir(root, { recursive: true });
  const staged = await mkdtemp(join(root, '.install-'));
  const directory = join(root, `${manifest.id}@${manifest.version}`);
  let promoted = false;
  try {
    for (const [path, data] of files) {
      if (path.startsWith('assets/')) await mkdir(join(staged, 'assets'), { recursive: true });
      await writeFile(join(staged, path), data, { flag: 'wx' });
    }
    await checkSyntax(process.execPath, ['--check', join(staged, 'client.mjs')], { timeout: 5000 })
      .catch(() => { throw new Error('客户端插件代码存在语法错误'); });
    const exists = await stat(directory).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (exists) throw new Error('插件目录已存在，请检查服务端插件目录');
    await rename(staged, directory);
    promoted = true;
    const plugin = await loadPlugin(manifest, directory, staged.split(/[\\/]/).at(-1));
    commit(plugin);
    return plugin.info;
  } catch (error) {
    if (promoted) await rm(directory, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
}

export function retirePlugin(root: string, plugin: Plugin, incomingVersion: string): void {
  const retired = join(root, `.retired-${basename(plugin.directory)}-to-${incomingVersion}-${randomUUID()}`);
  renameSync(plugin.directory, retired);
}
