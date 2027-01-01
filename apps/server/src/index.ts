import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import type { Json, Player, Reply, Session } from '@tableforge/protocol';
import { loadPlugins } from './plugins.ts';
import { createMaintenance, readMaintenancePassword } from './maintenance.ts';
import { Rooms } from './rooms.ts';
import { openGuests } from './storage.ts';
import { AssetPacks } from './asset-packs.ts';
import type { Guest } from './storage.ts';

const derive = promisify(scrypt);
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const guests = openGuests(process.env.DATABASE_PATH ?? './data/tableforge.db');
const pluginRoot = resolve(process.env.PLUGINS_DIR ?? './installed-plugins');
const maintenancePassword = await readMaintenancePassword();
const plugins = await loadPlugins(pluginRoot);
const legacyAssetRoot = resolve(process.env.ASSET_PACKS_DIR ?? './asset-packs');
const assetRoot = resolve(process.env.PLUGINS_ASSET_PACKS_DIR ?? (process.env.ASSET_PACKS_DIR ? process.env.ASSET_PACKS_DIR + '-by-game' : './plugins-asset-packs'));
if ((process.platform === 'win32' ? assetRoot.toLowerCase() : assetRoot) === (process.platform === 'win32' ? legacyAssetRoot.toLowerCase() : legacyAssetRoot)) throw new Error('素材包新旧目录不能相同，请分别配置 PLUGINS_ASSET_PACKS_DIR 和 ASSET_PACKS_DIR');
const assetPacks = new AssetPacks(assetRoot, () => [...plugins.keys()]);
await assetPacks.load(legacyAssetRoot);
const maintenance = createMaintenance(maintenancePassword, pluginRoot, plugins,
  (gameId, message) => rooms.closeGame(gameId, message), publish);
const web = resolve('apps/web/dist');
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript'], ['.mjs', 'text/javascript'],
  ['.css', 'text/css'], ['.txt', 'text/plain; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.webp', 'image/webp'], ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'], ['.mp3', 'audio/mpeg'], ['.ogg', 'audio/ogg'],
  ['.ttf', 'font/ttf'], ['.woff', 'font/woff'], ['.woff2', 'font/woff2'],
]);

const http = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.url === '/api/maintenance/asset-packs' || request.url === '/api/maintenance/asset-packs/selection') {
    const send = (status: number, body: object) => response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
    if (!maintenance.authorized(request.headers.authorization)) { request.resume(); send(401, { error: '维护会话已失效，请重新输入密码' }); return; }
    try {
      const withGames = (state: ReturnType<typeof assetPacks.state>) => ({ ...state, games: [...plugins.values()].map(plugin => ({ id: plugin.info.id, name: plugin.info.name })) });
      if (request.method === 'GET' && request.url.endsWith('asset-packs')) { send(200, withGames(assetPacks.state())); return; }
      const upload = request.method === 'POST' && request.url.endsWith('asset-packs');
      const select = request.method === 'PUT' && request.url.endsWith('/selection');
      if (!upload && !select) { request.resume(); send(405, { error: '请求方法无效' }); return; }
      if (upload && request.headers['content-type'] !== 'application/zip') throw new Error('请上传 ZIP 素材包');
      if (select && !request.headers['content-type']?.startsWith('application/json')) throw new Error('请求格式无效');
      let bytes = 0; const chunks: Buffer[] = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
        bytes += chunk.length;
        if (bytes > (upload ? 64 * 1024 * 1024 : 4096)) { request.resume(); send(413, { error: '请求内容过大' }); return; }
        chunks.push(chunk);
      }
      if (!maintenance.authorized(request.headers.authorization)) { send(401, { error: '维护会话已失效，请重新输入密码' }); return; }
      if (upload) { const state = await assetPacks.install(Buffer.concat(chunks)); publish(); send(201, withGames(state)); }
      else {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!payload || typeof payload.gameId !== 'string' || !Object.hasOwn(payload, 'id') || (payload.id !== null && typeof payload.id !== 'string')) throw new Error('素材选择无效');
        const state = await assetPacks.select(payload.gameId, payload.id);
        publish();
        send(200, withGames(state));
      }
    } catch (error) { send(400, { error: error instanceof Error ? error.message : '素材操作失败' }); }
    return;
  }
  if (request.method === 'POST' && request.url === '/api/maintenance/plugins') {
    await maintenance.upload(request, response);
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405).end();
    return;
  }
  try {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (path === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      return;
    }
    const match = /^\/games\/([^/]+)\/([^/]+)\/(.+)$/.exec(path);
    let directory = web;
    let file = path === '/' ? 'index.html' : path.slice(1);
    if (match) {
      const [, id, version, entry] = match;
      const plugin = plugins.get(id);
      if (!plugin || plugin.info.version !== version ||
          (entry !== 'client.mjs' && !/^assets\/[a-z0-9._-]+$/.test(entry))) {
        response.writeHead(404).end();
        return;
      }
      directory = plugin.directory;
      file = entry;
    }
    const override = match && file.startsWith('assets/') ? assetPacks.resolve(match[1], file.slice(7)) : undefined;
    const root = await realpath(override ? assetPacks.rootPath : directory);
    const target = await realpath(override ?? resolve(root, file));
    const local = relative(root, target);
    if (!local || local === '..' || local.startsWith('..' + sep) || isAbsolute(local) ||
        (match && !override && local.split(sep).join('/') !== file)) {
      response.writeHead(404).end();
      return;
    }
    const metadata = await stat(target);
    const contentType = mime.get(extname(target));
    if (!metadata.isFile() || !contentType) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': metadata.size, 'Cache-Control': 'no-cache' });
    if (request.method === 'HEAD') response.end();
    else createReadStream(target).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});

const io = new Server(http, {
  maxHttpBufferSize: 16 * 1024,
  allowRequest(request, done) {
    const origin = request.headers.origin;
    const configuredOrigin = process.env.PUBLIC_ORIGIN;
    const allowed = !origin || (configuredOrigin ? origin === configuredOrigin :
      origin === `http://${request.headers.host}` || origin === `https://${request.headers.host}`);
    done(null, allowed);
  },
});

const active = new Map<string, { player: Player; socket: Socket }>();
let snapshotRevision = 0;
function currentSnapshot(player: Player) {
  const snapshot = rooms.snapshot(player);
  if (!snapshot.room?.matchId) snapshot.profile=guests.progression.profile(player.id);
  return { ...snapshot, revision: ++snapshotRevision };
}
function publish() {
  for (const { player, socket } of active.values()) {
    try {
      socket.emit('snapshot', currentSnapshot(player));
    } catch (error) {
      console.error('生成玩家视图失败', error);
      socket.emit('problem', '游戏插件无法生成当前画面');
    }
  }
}
const graceSeconds = Number(process.env.RECONNECT_SECONDS ?? 30);
if (!Number.isInteger(graceSeconds) || graceSeconds < 1 || graceSeconds > 3600) {
  throw new Error('RECONNECT_SECONDS 必须为 1–3600 之间的整数');
}
const rooms = new Rooms(plugins, graceSeconds * 1000, publish);
rooms.progression = guests.progression;
rooms.assetRevision = () => assetPacks.revision;

function str(value: unknown, label: string, max: number, optional = false): string {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > max) {
    throw new Error(`${label}无效（最长 ${max} 字符）`);
  }
  return value;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请求格式无效');
  return value as Record<string, unknown>;
}
function isJson(value: unknown, depth = 0): value is Json {
  if (depth > 20) return false;
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => isJson(item, depth + 1));
  return typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Object.values(value as object).every(item => isJson(item, depth + 1));
}

function register<T>(socket: Socket, event: string, handler: (payload: unknown) => T | Promise<T>, changed = true) {
  socket.on(event, async (payload: unknown, ack: (reply: Reply<T>) => void) => {
    if (typeof ack !== 'function') return;
    try {
      const data = await handler(payload);
      ack({ ok: true, data });
      if (changed) publish();
    } catch (error) {
      ack({ ok: false, error: error instanceof Error ? error.message : '操作失败' });
    }
  });
}

const recoveryAttempts = new Map<string, { count: number; until: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of recoveryAttempts) if (entry.until <= now) recoveryAttempts.delete(ip);
}, 60_000).unref();

io.on('connection', socket => {
  register(socket, 'maintenance:auth', value => maintenance.auth(socket.id, socket.handshake.address, value), false);
  register(socket, 'maintenance:logout', () => maintenance.revoke(socket.id), false);
  let player: Player | undefined;
  let authenticating = false;
  function identity() {
    if (!player || active.get(player.id)?.socket !== socket) throw new Error('请先登录');
    return player;
  }
  register(socket, 'snapshot:sync', () => currentSnapshot(identity()), false);
  function activate(guest: Guest, credential: string): Session {
    if (!socket.connected) throw new Error('连接已关闭');
    player = { id: guest.id, nickname: guest.nickname };
    const earlier = active.get(player.id)?.socket;
    active.set(player.id, { player, socket });
    rooms.reconnect(player.id);
    if (earlier && earlier !== socket) {
      earlier.emit('superseded');
      earlier.disconnect(true);
    }
    return { ...player, token: credential, recoveryEnabled: !!guest.passwordHash };
  }
  register(socket, 'auth', async payload => {
    if (player || authenticating) throw new Error('此次连接已登录或正在登录');
    authenticating = true;
    try {
      const form = object(payload);
      if (form.kind === 'resume') {
        const credential = str(form.token, '会话凭证', 64);
        const guest = guests.byToken(digest(credential));
        if (!guest) throw new Error('会话已失效，请重新登录');
        return activate(guest, credential);
      }
      if (form.kind !== 'register' && form.kind !== 'recover') throw new Error('登录方式无效');
      const password = str(form.password, '游客密码', 128, form.kind === 'register');
      if (password) {
        const ip = socket.handshake.address;
        const previous = recoveryAttempts.get(ip);
        const attempt = previous && previous.until > Date.now() ? previous : { count: 0, until: Date.now() + 60_000 };
        if (attempt.count >= 12) throw new Error('尝试过多，请稍后再试');
        attempt.count++;
        recoveryAttempts.set(ip, attempt);
      }
      const credential = token();
      if (form.kind === 'register') {
        const nickname = str(form.nickname, '昵称', 30).trim();
        const salt = randomBytes(16).toString('hex');
        const passwordHash = password ? salt + ':' + (await derive(password, salt, 64) as Buffer).toString('hex') : null;
        if (!socket.connected) throw new Error('连接已关闭');
        const guest = { id: randomUUID(), nickname, passwordHash };
        const login=str(form.login,'登录名',24,true).trim();
        const createGuest=()=>guests.create(guest,digest(credential));
        if (login) {
          if (!passwordHash || password.length<8) throw new Error('设置登录名时，密码至少 8 位');
          guests.progression.bind(guest.id,login,passwordHash,createGuest);
        } else createGuest();
        return activate(guest, credential);
      }
      const login = str(form.id, '登录名或游客 ID', 36).trim();
      const guest = guests.find(guests.progression.loginId(login) ?? login);
      if (!guest?.passwordHash) throw new Error('登录名、游客 ID 或密码不正确');
      const [salt, expected] = guest.passwordHash.split(':');
      if (!timingSafeEqual(await derive(password, salt, 64) as Buffer, Buffer.from(expected, 'hex'))) {
        throw new Error('登录名、游客 ID 或密码不正确');
      }
      if (!socket.connected) throw new Error('连接已关闭');
      guests.replaceToken(guest.id, digest(credential));
      return activate(guest, credential);
    } finally {
      authenticating = false;
    }
  });

  const economy = guests.progression;
  let binding = false;
  let bindAttempts = 0;
  register(socket,'account:bind', async value => {
    const id=identity().id;
    const form=object(value);
    const name=str(form.login,'登录名',24).trim();
    const password=str(form.password,'密码',128);
    const existing=guests.find(id)?.passwordHash;
    if (!existing && password.length<8) throw new Error('密码至少 8 位');
    if (binding) throw new Error('正在绑定');
    if (++bindAttempts>10) throw new Error('尝试次数过多，请重新连接');
    binding=true;
    try {
      const salt=existing?.split(':')[0] ?? randomBytes(16).toString('hex');
      const key=await derive(password,salt,64) as Buffer;
      if (existing && !timingSafeEqual(key,Buffer.from(existing.split(':')[1],'hex'))) throw new Error('请使用原游客密码');
      identity();
      economy.bind(id,name,salt+':'+key.toString('hex'));
    } finally { binding=false; }
  });
  register(socket, 'account:logout', value => {
    const current = identity();
    const { id } = current;
    if (rooms.snapshot(current).room) throw new Error('请先离开房间');
    if (binding) throw new Error('正在绑定账号，请稍后再试');
    if (!guests.find(id)?.passwordHash && (!value || object(value).confirmGuestLoss !== true)) {
      throw new Error('此游客未设置密码，请先绑定账号或确认放弃找回');
    }
    guests.replaceToken(id, digest(token()));
    maintenance.revoke(socket.id);
    active.delete(id);
    player = undefined;
  }, false);
  register(socket,'account:decorate', value => {
    const form=object(value);
    economy.decorate(identity().id,str(form.avatar,'头像',2),form.medals);
  });
  register(socket,'honor:claim', value => economy.claim(identity().id,str(value,'荣誉阶段',50)));
  register(socket,'shop:buy', value => {
    const id=identity().id;
    rooms.shop(id);
    const form=object(value);
    economy.buy(id,str(form.sku,'道具',48),str(form.request,'订单号',64));
  });
  register(socket,'room:policy', value => rooms.setPolicy(identity().id,value));
  register(socket,'room:equip', value => rooms.equip(identity().id,value));
  register(socket, 'room:create', value => {
    const form = object(value);
    rooms.create(identity(), str(form.name, '房间名', 50).trim(), str(form.gameId, '游戏', 64),
      str(form.modeId, '模式', 64), str(form.password, '房间密码', 128, true));
  });
  register(socket, 'room:join', value => {
    const form = object(value);
    rooms.join(identity(), str(form.id, '房间 ID', 36), str(form.password, '房间密码', 128, true));
  });
  register(socket, 'room:configure', value => {
    const form = object(value);
    const options = form.gameOptions;
    if (options !== undefined && !isJson(options)) throw new Error('游戏设置格式无效');
    rooms.configure(identity().id, str(form.modeId, '模式', 64), str(form.name, '房间名', 50).trim(),
      form.password === undefined ? undefined : str(form.password, '房间密码', 128, true), options);
  });
  register(socket, 'room:ready', value => {
    if (typeof value !== 'boolean') throw new Error('准备状态无效');
    rooms.ready(identity().id, value);
  });
  register(socket, 'room:add-bot', () => rooms.addBot(identity().id));
  register(socket, 'room:fill-bots', () => rooms.fillBots(identity().id));
  register(socket, 'room:remove-player', value => rooms.removePlayer(identity().id, str(value, '玩家 ID', 36)));
  register(socket, 'room:remove-bot', value => rooms.removeBot(identity().id, str(value, '机器人 ID', 36)));
  register(socket, 'room:leave', () => rooms.leave(identity().id));
  register(socket, 'match:start', () => rooms.start(identity().id));
  register(socket, 'match:finish', () => rooms.finishByHost(identity().id));
  register(socket, 'match:action', value => {
    const form = object(value);
    if (!isJson(form.action)) throw new Error('游戏操作格式无效');
    rooms.action(identity().id, str(form.matchId, '对局 ID', 36), form.action);
  });

  socket.on('disconnect', () => {
    maintenance.revoke(socket.id);
    if (!player || active.get(player.id)?.socket !== socket) return;
    active.delete(player.id);
    rooms.disconnect(player.id);
    publish();
  });
});

const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 3000);
http.listen(port, host, () => {
  const address = http.address();
  if (address && typeof address === 'object') console.log(`TableForge http://${host}:${address.port}`);
});
