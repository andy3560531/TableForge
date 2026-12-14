import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { cp, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isNewerVersion } from './plugins.ts';

export type AssetPackInfo = { id: string; name: string; version: string; gameId: string };
const filePattern = /^[a-z0-9][a-z0-9._-]{0,179}\.(png|jpg|jpeg|webp|gif|mp3|ogg|css|txt|ttf|woff|woff2)$/;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const pathPart = /^[a-z0-9][a-z0-9._-]{0,179}$/;
const maxZip = 64 * 1024 * 1024;

export class AssetPacks {
  private packs = new Map<string, { info: AssetPackInfo; files: Map<string, string> }>();
  private selected = new Map<string, string>();
  private installing = new Set<string>();
  revision = randomUUID();
  private root: string;
  constructor(root: string, privateGames: () => readonly string[] = () => []) { this.root = root; this.games = privateGames; }
  private readonly games: () => readonly string[];
  get rootPath() { return this.root; }
  state() { return { packs: [...this.packs.values()].map(pack => pack.info), selected: Object.fromEntries(this.selected) }; }
  async load(legacyRoot?: string) {
    await mkdir(this.root, { recursive: true });
    await this.recoverInterruptedUpgrades();
    if (legacyRoot) await this.migrate(legacyRoot);
    const games = await readdir(this.root, { withFileTypes: true });
    for (const game of games) {
      if (!game.isDirectory() || !slug.test(game.name)) continue;
      const gameRoot = join(this.root, game.name);
      for (const dir of await readdir(gameRoot, { withFileTypes: true })) {
      if (!dir.isDirectory() || !slug.test(dir.name)) continue;
      try {
        const location = join(gameRoot, dir.name);
        const info = JSON.parse(await readFile(join(location, 'manifest.json'), 'utf8')) as AssetPackInfo;
        if (info.id !== dir.name || info.gameId !== game.name || !validInfo(info)) continue;
        const paths = JSON.parse(await readFile(join(location, '.index.json'), 'utf8')) as Record<string, string>;
        const files = new Map<string, string>();
        for (const [id, path] of Object.entries(paths)) {
          if (typeof path !== 'string' || !safePath(path) || assetId(path, info.gameId) !== id || files.has(id)) throw new Error('素材索引无效');
          files.set(id, join(location, ...path.split('/')));
        }
        this.packs.set(game.name + '/' + info.id, { info, files });
      } catch (error) { console.error('跳过无效素材包', dir.name, error); }
      }
      const selection = await readFile(join(gameRoot, '.selected'), 'utf8').catch(() => '');
      if (this.packs.has(game.name + '/' + selection)) this.selected.set(game.name, selection);
    }
  }
  resolve(gameId: string, filename: string): string | undefined {
    if (!filePattern.test(filename) && !/^[a-z0-9][a-z0-9.-]{0,179}\.svg$/.test(filename)) return undefined;
    const selected = this.selected.get(gameId);
    return selected ? this.packs.get(gameId + '/' + selected)?.files.get(assetId(filename)) : undefined;
  }
  async select(gameId: unknown, id: unknown) {
    if (typeof gameId !== 'string' || !slug.test(gameId) || !this.games().includes(gameId)) throw new Error('游戏不存在');
    if (id !== null && (typeof id !== 'string' || !this.packs.has(gameId + '/' + id))) throw new Error('素材包不存在');
    const gameRoot = join(this.root, gameId);
    await mkdir(gameRoot, { recursive: true });
    const temp = join(gameRoot, '.selection-' + randomUUID());
    await writeFile(temp, id ?? '', { flag: 'wx' });
    await rename(temp, join(gameRoot, '.selected'));
    if (id === null) this.selected.delete(gameId); else this.selected.set(gameId, id as string);
    this.revision = randomUUID();
    return this.state();
  }
  async install(archive: Buffer) {
    if (archive.length > maxZip) throw new Error('素材包不能超过 64 MiB');
    const zip = await fromBufferPromise(archive, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }).catch(() => { throw new Error('素材包 ZIP 无效'); });
    const files = new Map<string, Buffer>();
    const ids = new Set<string>();
    let expanded = 0;
    try {
      if (zip.entryCount > 4096) throw new Error('素材包最多 4096 个条目');
      for await (const entry of zip.eachEntry()) {
        const path = entry.fileName;
        const isDir = path.endsWith('/');
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        if ((type && type !== (isDir ? 0o040000 : 0o100000)) || (!isDir && (entry.externalFileAttributes & 0x10)) || (entry.generalPurposeBitFlag & 1)) throw new Error('素材包只能包含普通文件');
        if (isDir) { if (!safeDirectory(path) || entry.uncompressedSize) throw new Error('素材包目录无效'); continue; }
        if (path !== 'manifest.json' && !safePath(path)) throw new Error('素材路径无效：' + path);
        if (files.has(path)) throw new Error('素材包存在重复路径');
        // 有些资源（例如字体与样式）同名，但完整语义 ID 依赖清单里的 gameId。
        if (path !== 'manifest.json') ids.add(assetId(path));
        expanded += entry.uncompressedSize;
        if (expanded > 128 * 1024 * 1024) throw new Error('素材包解压后不能超过 128 MiB');
        const stream = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = []; let size = 0; let checksum = 0;
        for await (const chunk of stream as AsyncIterable<Buffer>) { size += chunk.length; if (size > entry.uncompressedSize) throw new Error('素材大小无效'); checksum = crc32(chunk, checksum); chunks.push(chunk); }
        if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new Error('素材完整性校验失败');
        files.set(path, Buffer.concat(chunks, size));
      }
    } finally { zip.close(); }
    let info: AssetPackInfo;
    try { info = JSON.parse(files.get('manifest.json')!.toString('utf8')); } catch { throw new Error('素材包缺少有效清单'); }
    if (!info || typeof info !== 'object' || Array.isArray(info)) throw new Error('素材包清单无效');
    if (!info.gameId) info.gameId = inferGame(ids, this.games());
    ids.clear();
    for (const path of files.keys()) {
      if (path === 'manifest.json') continue;
      const id = assetId(path, info.gameId);
      if (ids.has(id)) throw new Error('素材 ID 重复：' + id);
      ids.add(id);
    }
    if (!validInfo(info) || !ids.size || !this.games().includes(info.gameId)) throw new Error('素材包清单无效或游戏未安装');
    // 具名游戏 ID 必须匹配清单；简短素材名在游戏专属目录内解析。
    if ([...ids].some(id => id.includes('.') && !id.startsWith(info.gameId + '.'))) throw new Error('素材 ID 与游戏归属不一致');
    const key = info.gameId + '/' + info.id;
    const previous = this.packs.get(key);
    if (previous && !isNewerVersion(info.version, previous.info.version)) throw new Error('素材包版本必须高于已安装版本');
    if (this.installing.has(key)) throw new Error('素材包正在安装');
    this.installing.add(key);
    const staging = join(this.root, '.install-' + randomUUID());
    const dest = join(this.root, info.gameId, info.id);
    const backup = join(this.root, '.upgrade-pending-' + randomUUID());
    let moved = false;
    try {
      await mkdir(staging, { recursive: false });
      files.set('manifest.json', Buffer.from(JSON.stringify(info, null, 2)));
      const index: Record<string, string> = {};
      for (const [path, data] of files) {
        const target = join(staging, ...path.split('/'));
        await mkdir(join(target, '..'), { recursive: true });
        await writeFile(target, data, { flag: 'wx' });
        if (path !== 'manifest.json') index[assetId(path, info.gameId)] = path;
      }
      await writeFile(join(staging, '.index.json'), JSON.stringify(index), { flag: 'wx' });
      await mkdir(join(this.root, info.gameId), { recursive: true });
      if (previous) { await rename(dest, backup); moved = true; }
      try { await rename(staging, dest); } catch (error) { if (moved) { await rename(backup, dest); moved = false; } throw error; }
      this.packs.set(key, { info, files: new Map(Object.entries(index).map(([id, path]) => [id, join(dest, ...path.split('/'))])) });
      this.revision = randomUUID();
      if (moved) await rename(backup, join(this.root, '.backup-' + randomUUID())).catch(error => console.error('素材包备份归档失败', error));
    } finally {
      this.installing.delete(key);
      await rm(staging, { recursive: true, force: true });
    }
    return this.state();
  }
  private async recoverInterruptedUpgrades() {
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('.upgrade-pending-')) continue;
      const backup = join(this.root, entry.name);
      try {
        const info = JSON.parse(await readFile(join(backup, 'manifest.json'), 'utf8')) as AssetPackInfo;
        if (!validInfo(info)) continue;
        const dest = join(this.root, info.gameId, info.id);
        if (!(await lstat(dest).then(() => true, () => false))) {
          await mkdir(join(this.root, info.gameId), { recursive: true });
          await rename(backup, dest);
        } else {
          await rename(backup, join(this.root, '.backup-' + randomUUID()));
        }
      } catch (error) { console.error('素材包备份恢复失败', entry.name, error); }
    }
  }
  private async migrate(legacyRoot: string) {
    const entries = await readdir(legacyRoot, { withFileTypes: true }).catch(() => []);
    const selected = await readFile(join(legacyRoot, '.selected'), 'utf8').catch(() => '');
    for (const dir of entries) {
      if (!dir.isDirectory() || !slug.test(dir.name)) continue;
      try {
        const source = join(legacyRoot, dir.name);
        const info = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8')) as AssetPackInfo;
        const index = JSON.parse(await readFile(join(source, '.index.json'), 'utf8')) as Record<string, string>;
        const ids = Object.keys(index);
        if (!ids.length || Object.entries(index).some(([id, path]) => typeof path !== 'string' || !safePath(path) || assetId(path) !== id)) throw new Error('旧素材索引无效');
        info.gameId ||= inferGame(new Set(ids), this.games());
        if (!validInfo(info) || info.id !== dir.name || !this.games().includes(info.gameId) || ids.some(id => !id.startsWith(info.gameId + '.'))) throw new Error('旧素材包归属无效');
        const gameRoot = join(this.root, info.gameId);
        const dest = join(gameRoot, info.id);
        await mkdir(gameRoot, { recursive: true });
        const marker = JSON.stringify({ legacyRoot, id: info.id, selected: selected === info.id });
        const existing = await readFile(join(dest, '.legacy-migration'), 'utf8').catch(() => null);
        if (existing !== null) {
          if (existing === marker && selected === info.id) await writeFile(join(gameRoot, '.selected'), info.id, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
          continue;
        }
        if (await lstat(dest).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error; })) {
          console.error('旧素材包未迁移，目标已存在', info.gameId, info.id);
          continue;
        }
        const staging = join(this.root, '.migrate-' + randomUUID());
        try {
          await cp(source, staging, { recursive: true, errorOnExist: true, force: false });
          await writeFile(join(staging, 'manifest.json'), JSON.stringify(info, null, 2));
          await writeFile(join(staging, '.legacy-migration'), marker, { flag: 'wx' });
          await rename(staging, dest);
          if (selected === info.id) await writeFile(join(gameRoot, '.selected'), info.id, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
        } finally { await rm(staging, { recursive: true, force: true }); }
      } catch (error) { console.error('旧素材包未迁移', dir.name, error); }
    }
  }
}
function inferGame(ids: Set<string>, games: readonly string[]): string {
  const matches = games.filter(game => [...ids].every(id => id.startsWith(game + '.')));
  if (matches.length !== 1) throw new Error('无法唯一确定素材包所属游戏');
  return matches[0];
}
function validInfo(info: AssetPackInfo) { return !!info && typeof info.id === 'string' && info.id.length <= 64 && slug.test(info.id) && typeof info.gameId === 'string' && info.gameId.length <= 64 && slug.test(info.gameId) && typeof info.name === 'string' && !!info.name.trim() && info.name.length <= 100 && typeof info.version === 'string' && /^\d+\.\d+\.\d+$/.test(info.version); }
function safeDirectory(path: string) { return path.endsWith('/') && path.slice(0, -1).split('/').every(part => pathPart.test(part) && part !== '.' && part !== '..'); }
function safePath(path: string) { const parts = path.split('/'); return parts.length <= 12 && filePattern.test(parts.pop() ?? '') && parts.every(part => pathPart.test(part) && part !== '.' && part !== '..'); }
function assetId(path: string, gameId?: string) {
  const file = basename(path);
  const id = file.slice(0, -extname(file).length);
  if (/^audio\/bg\/[a-z0-9][a-z0-9.-]*\.(mp3|ogg)$/.test(path)) return `${gameId ? gameId + '.' : ''}audio.bg.${id}`;
  if (/^image\/(?:skill|skill_story)\/[a-z0-9][a-z0-9.-]*\.(png|jpg|jpeg|webp)$/.test(path)) return `${gameId ? gameId + '.' : ''}skill.${id}.image`;
  if (/^txt\/(?:skill|skill_fqa)\/[a-z0-9][a-z0-9.-]*\.txt$/.test(path)) return `${gameId ? gameId + '.' : ''}skill.${id}.faq`;
  if (/^txt\/character\/[a-z0-9][a-z0-9.-]*\.txt$/.test(path)) return `${gameId ? gameId + '.' : ''}hero.${id}.bio`;
  if (gameId && /^layout\/card\/(card_bg|base_type|trick_type|equipment_type)\.png$/.test(path)) return `${gameId}.layout.card.${id}`;
  if (gameId && path === 'layout/card/card.css') return `${gameId}.layout.card.card`;
  if (gameId && /^font\/(default|card|ui)\.ttf$/.test(path)) return `${gameId}.font.${id}`;
  return id;
}
