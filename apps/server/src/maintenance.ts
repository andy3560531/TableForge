import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { isNewerVersion, preparePlugin, readManifest, retirePlugin } from './plugins.ts';
import { maxArchiveBytes, readPluginArchive } from './plugin-archive.ts';
import type { Plugin } from './plugins.ts';

const hash = (text: string) => createHash('sha256').update(text).digest();

export async function readMaintenancePassword(): Promise<Buffer | null> {
  let value = process.env.MAINTENANCE_PASSWORD;
  delete process.env.MAINTENANCE_PASSWORD;
  if (value === undefined && process.stdin.isTTY && process.stdout.isTTY) {
    const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
    const input = createInterface({ input: process.stdin, output: silent, terminal: true });
    process.stdout.write('维护密码（留空关闭网页维护）：');
    const abort = new AbortController();
    input.once('SIGINT', () => abort.abort());
    try {
      value = await input.question('', { signal: abort.signal });
    } finally {
      input.close();
      process.stdout.write('\n');
    }
  }
  if (!value) return null;
  if (value.length > 128 || !value.trim()) throw new Error('维护密码须为 1–128 字符，且不能全为空白');
  return hash(value);
}

export function createMaintenance(
  password: Buffer | null, root: string, plugins: Map<string, Plugin>,
  closeGame: (gameId: string, message: string) => void, publish: () => void,
) {
  const sessions = new Map<string, {
    socketId: string; expires: number; upgrade?: { archiveHash: string; current: Plugin };
  }>();
  const attempts = new Map<string, { count: number; expires: number }>();
  let installing = false;
  function revoke(socketId: string) {
    for (const [credential, session] of sessions) {
      if (session.socketId === socketId || session.expires <= Date.now()) sessions.delete(credential);
    }
  }
  return {
    auth(socketId: string, ip: string, value: unknown): string {
      if (!password) throw new Error('服务端未启用网页维护');
      if (typeof value !== 'string' || !value || value.length > 128) throw new Error('请输入有效的维护密码');
      const now = Date.now();
      const attempt = attempts.get(ip) ?? { count: 0, expires: now + 60_000 };
      for (const [address, entry] of attempts) if (entry.expires <= now) attempts.delete(address);
      if (attempt.expires <= now) { attempt.count = 0; attempt.expires = now + 60_000; }
      if (attempt.count >= 8) throw new Error('尝试次数过多，请稍后再试');
      if (!timingSafeEqual(hash(value), password)) {
        attempt.count++;
        attempts.set(ip, attempt);
        throw new Error('维护密码不正确');
      }
      attempts.delete(ip);
      revoke(socketId);
      const credential = randomBytes(32).toString('base64url');
      sessions.set(credential, { socketId, expires: now + 15 * 60_000 });
      return credential;
    },
    revoke,
    authorized(value: string | undefined) {
      const credential = value?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
      const session = credential && sessions.get(credential);
      return !!session && session.expires > Date.now();
    },
    async upload(request: IncomingMessage, response: ServerResponse) {
      function send(status: number, body: object) {
        response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(body));
      }
      const credential = request.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
      const session = credential && sessions.get(credential);
      if (!session || session.expires <= Date.now()) {
        request.resume();
        return send(401, { error: '维护会话已失效，请重新输入密码' });
      }
      if (installing) {
        request.resume();
        return send(409, { error: '另一个插件正在安装，请稍后再试' });
      }
      if (request.headers['content-type'] !== 'application/zip') {
        request.resume();
        return send(415, { error: '插件请求格式无效' });
      }
      installing = true;
      try {
        const limit = maxArchiveBytes;
        let bytes = 0;
        const chunks: Buffer[] = [];
        for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
          bytes += chunk.length;
          if (bytes > limit) {
            request.resume();
            return send(413, { error: 'ZIP 文件不能超过 9 MiB' });
          }
          chunks.push(chunk);
        }
        const archive = Buffer.concat(chunks);
        const files = await readPluginArchive(archive);
        if (sessions.get(credential) !== session || session.expires <= Date.now()) {
          return send(401, { error: '维护会话已失效，请重新输入密码' });
        }
        const manifest = readManifest(files);
        const current = plugins.get(manifest.id);
        const archiveHash = createHash('sha256').update(archive).digest('hex');
        const confirm = request.headers['x-confirm-plugin-upgrade'] === 'yes';
        const previous = session.upgrade;
        delete session.upgrade;
        if (current) {
          if (!isNewerVersion(manifest.version, current.info.version)) {
            return send(400, { error: `当前版本为 ${current.info.version}，只能上传更高版本。` });
          }
          if (!confirm || previous?.current !== current || previous.archiveHash !== archiveHash) {
            session.upgrade = { archiveHash, current };
            return send(409, { upgrade: {
              gameId: manifest.id, name: current.info.name,
              currentVersion: current.info.version, incomingVersion: manifest.version,
            } });
          }
        } else if (confirm) {
          return send(409, { error: '游戏安装状态已变化，请重新选择插件包。' });
        }
        const game = await preparePlugin(root, manifest, files, plugin => {
          if (sessions.get(credential) !== session || session.expires <= Date.now()) {
            throw new Error('维护会话已失效，请重新输入密码');
          }
          if (current) {
            retirePlugin(root, current, manifest.version);
            closeGame(manifest.id, `${current.info.name} 已更新至 ${manifest.version}，原房间已关闭，请重新创建或加入。`);
          }
          plugins.set(manifest.id, plugin);
          publish();
        });
        send(201, { game, upgraded: !!current });
      } catch (error) {
        send(400, { error: error instanceof Error ? error.message : '安装失败' });
      } finally {
        installing = false;
      }
    },
  };
}
