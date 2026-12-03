import { createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';

// Supply a local noname checkout as the first argument when it is not a sibling.
const repo = resolve(process.argv[2] ?? '../noname-reference');
const source = resolve(repo, 'apps/core/image');
const out = resolve(process.argv[3] ?? 'release/default@1.1.1.zip');
const root = 'three-kingdoms-duel';
const heroes = ['caocao', 'huanggai', 'zhangfei'];
const cards = ['sha', 'shan', 'tao', 'fangtian', 'zhuge', 'wuzhong', 'taoyuan', 'nanman', 'wanjian',
  'juedou', 'jiedao', 'wugu', 'shunshou', 'guohe', 'wuxie', 'lebu', 'shandian', 'bagua', 'qinggang'];
const files = [
  ...heroes.map(id => ({ file: resolve(source, 'character', `${id}.jpg`), name: `image/character/${root}.hero.standard-${id}.portrait.jpg` })),
  ...cards.map(id => ({ file: resolve(source, 'card', `${id}.png`), name: `image/card/${root}.card.standard-${id}.image.png` })),
];
for (const { file } of files) await access(file);
const missingAudio = [];
for (const gender of ['male', 'female']) {
  for (const id of cards) {
    const file = resolve(repo, 'apps/core/audio/card', gender, `${id}.mp3`);
    try { await access(file); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missingAudio.push(`${gender}/${id}.mp3`);
      continue;
    }
    files.push({ file, name: `audio/${gender}/${root}.card.standard-${id}.audio.${gender}.mp3` });
  }
}
const manifest = {
  id: 'default', gameId: root, name: 'default', version: '1.1.1',
  source: 'https://github.com/andy3560531/noname',
  sourceRevision: execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  license: 'Upstream repository includes GPL-3.0; individual media rights have not been verified.',
  missingAudio,
};
const zip = new ZipFile();
zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'manifest.json');
for (const { file, name } of files) zip.addFile(file, name);
await mkdir(resolve(out, '..'), { recursive: true });
zip.end();
await pipeline(zip.outputStream, createWriteStream(out));
console.log(`${out} (${files.length} assets)`);
if (missingAudio.length) console.log(`未找到的卡牌语音：${missingAudio.join(', ')}`);
