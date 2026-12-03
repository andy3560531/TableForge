import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';

export const maxArchiveBytes = 9 * 1024 * 1024;
const maxExpandedBytes = 8 * 1024 * 1024;
const requiredFiles = ['manifest.json', 'server.mjs', 'client.mjs'];
const assetPath = /^assets\/(?!con\.|prn\.|aux\.|nul\.|com[0-9]\.|lpt[0-9]\.)[a-z0-9][a-z0-9.-]{0,179}\.(png|webp|jpg|jpeg|svg|mp3|ogg|css)$/;

export async function readPluginArchive(archive: Buffer): Promise<Map<string, Buffer>> {
  if (archive.length > maxArchiveBytes) throw new Error('ZIP 文件不能超过 9 MiB');
  const zip = await fromBufferPromise(archive, {
    lazyEntries: true, strictFileNames: true, validateEntrySizes: true,
  }).catch(() => { throw new Error('ZIP 文件无效或已损坏'); });
  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  let expanded = 0;
  try {
    if (zip.entryCount > 257) throw new Error('插件包最多包含 256 个文件');
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName;
      if (seen.has(path)) throw new Error('ZIP 包中存在重复路径');
      seen.add(path);
      const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
      const directory = path.endsWith('/');
      if ((unixType && unixType !== (directory ? 0o040000 : 0o100000)) ||
          (!directory && (entry.externalFileAttributes & 0x10))) {
        throw new Error('ZIP 包仅支持普通文件和素材目录');
      }
      if (entry.generalPurposeBitFlag & 1) throw new Error('ZIP 包不能加密');
      if (directory) {
        if (path !== 'assets/' || entry.uncompressedSize !== 0) throw new Error('ZIP 包包含不支持的目录');
        continue;
      }
      if (!requiredFiles.includes(path) && !assetPath.test(path)) {
        throw new Error('ZIP 根目录仅支持插件入口和 assets/ 下的素材文件');
      }
      if (files.size >= 256) throw new Error('插件包最多包含 256 个文件');
      expanded += entry.uncompressedSize;
      if (expanded > maxExpandedBytes) throw new Error('插件解压后不能超过 8 MiB');
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      let checksum = 0;
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > entry.uncompressedSize) throw new Error('ZIP 文件大小校验失败');
        checksum = crc32(chunk, checksum);
        chunks.push(chunk);
      }
      if (size !== entry.uncompressedSize || checksum !== entry.crc32) {
        throw new Error(`ZIP 文件完整性校验失败：${path}`);
      }
      files.set(path, Buffer.concat(chunks, size));
    }
    if (!requiredFiles.every(path => files.get(path)?.length)) {
      throw new Error('ZIP 根目录缺少 manifest.json、server.mjs 或 client.mjs');
    }
    return files;
  } finally {
    zip.close();
  }
}
