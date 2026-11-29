import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { build } from 'vite';
import { ZipFile } from 'yazl';

const [outputRoot = 'installed-plugins', id = 'three-kingdoms-demo', format] = process.argv.slice(2);
if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('Invalid plugin ID');
const source = resolve('plugins', id);
const manifestFile = await readFile(resolve(source, 'manifest.json'));
const manifest = JSON.parse(manifestFile);
if (manifest.id !== id || typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
  throw new Error('Invalid plugin ID or version in manifest');
}

const files = new Map([['manifest.json', manifestFile]]);
for (const name of ['server', 'client']) {
  const bundle = await build({
    configFile: false, publicDir: false, logLevel: 'silent',
    build: {
      target: 'es2024', write: false, minify: false,
      lib: { entry: resolve(source, name + '.ts'), formats: ['es'], fileName: () => name + '.mjs' },
    },
  });
  const output = Array.isArray(bundle) ? bundle[0] : bundle;
  if (!('output' in output) || output.output.length !== 1 || output.output[0].type !== 'chunk') {
    throw new Error('Plugin entry must bundle into a single JavaScript module: ' + name);
  }
  files.set(name + '.mjs', Buffer.from(output.output[0].code));
}
const assets = await readdir(resolve(source, 'assets'), { withFileTypes: true }).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
});
for (const asset of assets) {
  if (asset.name === '.DS_Store') continue;
  if (!asset.isFile()) throw new Error('Assets must be regular files: ' + asset.name);
  const path = 'assets/' + asset.name;
  files.set(path, await readFile(resolve(source, path)));
}
const basename = id + '@' + manifest.version;
if (format === '--zip') {
  await mkdir(outputRoot, { recursive: true });
  const target = resolve(outputRoot, basename + '.zip');
  const zip = new ZipFile();
  for (const [path, buffer] of files) zip.addBuffer(buffer, path);
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(target));
  console.log(target);
} else {
  const output = resolve(outputRoot, basename);
  await mkdir(output, { recursive: true });
  if (assets.length) await mkdir(resolve(output, 'assets'), { recursive: true });
  for (const [path, buffer] of files) await writeFile(resolve(output, path), buffer);
  console.log(output);
}
