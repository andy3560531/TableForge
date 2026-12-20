import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ZipFile } from 'yazl';
import { AssetPacks } from '../apps/server/src/asset-packs.ts';

async function archive(entries: [string, string][]) {
  const zip = new ZipFile();
  for (const [name, value] of entries) zip.addBuffer(Buffer.from(value), name);
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks);
}
const manifest = JSON.stringify({ id: 'test-pack', name: '测试素材', version: '1.0.0', gameId: 'game' });

test('background music resolves independently of other default-named assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-bg-audio-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await packs.install(await archive([['manifest.json', manifest], ['audio/bg/default.mp3', 'music'], ['font/default.ttf', 'font']]));
    await packs.select('game', 'test-pack');
    const restored = new AssetPacks(root, () => ['game']); await restored.load();
    assert.equal(await readFile(restored.resolve('game', 'game.audio.bg.default.mp3')!, 'utf8'), 'music');
    assert.equal(await readFile(restored.resolve('game', 'game.font.default.ttf')!, 'utf8'), 'font');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('skill image and FAQ with the same filename resolve independently after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-skill-assets-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await packs.install(await archive([['manifest.json', manifest], ['image/skill_story/ku-rou.png', 'image'], ['txt/skill_fqa/ku-rou.txt', '问答']]));
    await packs.select('game', 'test-pack');
    const restored = new AssetPacks(root, () => ['game']); await restored.load();
    assert.equal(await readFile(restored.resolve('game', 'game.skill.ku-rou.image.png')!, 'utf8'), 'image');
    assert.equal(await readFile(restored.resolve('game', 'game.skill.ku-rou.faq.txt')!, 'utf8'), '问答');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('character biographies resolve by hero ID after import and restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-hero-bio-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await packs.install(await archive([['manifest.json', manifest], ['txt/character/standard-huanggai.txt', '黄盖生平']]));
    await packs.select('game', 'test-pack');
    const restored = new AssetPacks(root, () => ['game']); await restored.load();
    assert.equal(await readFile(restored.resolve('game', 'game.hero.standard-huanggai.bio.txt')!, 'utf8'), '黄盖生平');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('asset packs persist selection and resolve by semantic ID across extensions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-assets-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await packs.install(await archive([['manifest.json', manifest], ['assets/game.hero.image.jpg', 'image']]));
    const before = packs.revision;
    await packs.select('game', 'test-pack');
    assert.notEqual(packs.revision, before);
    assert.match(packs.resolve('game', 'game.hero.image.png')!, /game\.hero\.image\.jpg$/);
    assert.equal(packs.resolve('game', 'missing.png'), undefined);
    const recovered = new AssetPacks(root, () => ['game']); await recovered.load();
    assert.equal(recovered.state().selected.game, 'test-pack');
    assert.match(recovered.resolve('game', 'game.hero.image.webp')!, /game\.hero\.image\.jpg$/);
    await recovered.select('game', null);
    assert.equal(recovered.resolve('game', 'game.hero.image.png'), undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('asset packs reject duplicate semantic IDs and unsupported content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-assets-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await assert.rejects(packs.install(await archive([['manifest.json', manifest], ['a/game.hero.png', 'a'], ['b/game.hero.jpg', 'b']])), /重复/);
    await assert.rejects(packs.install(await archive([['manifest.json', manifest], ['a/script.svg', 'x']])), /路径无效/);
    assert.deepEqual(packs.state().packs, []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('nested image and distinct male and female audio IDs survive import and restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-layout-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await packs.install(await archive([
      ['manifest.json', manifest],
      ['image/card/game.card.standard-sha.image.png', 'card'],
      ['image/character/game.hero.standard-caocao.portrait.jpg', 'portrait'],
      ['audio/male/game.card.standard-sha.audio.male.mp3', 'male'],
      ['audio/female/game.card.standard-sha.audio.female.mp3', 'female'],
      ['audio/die/game.hero.standard-huanggai.audio.death.mp3', 'death'],
    ]));
    await packs.select('game', 'test-pack');
    const recovered = new AssetPacks(root, () => ['game']); await recovered.load();
    for (const [id, expected] of [
      ['game.card.standard-sha.image.jpg', 'card'],
      ['game.hero.standard-caocao.portrait.png', 'portrait'],
      ['game.card.standard-sha.audio.male.ogg', 'male'],
      ['game.card.standard-sha.audio.female.ogg', 'female'],
      ['game.hero.standard-huanggai.audio.death.mp3', 'death'],
    ]) assert.equal(await readFile(recovered.resolve('game', id)!, 'utf8'), expected);
    assert.equal(recovered.resolve('game', '../game.card.standard-sha.audio.male.mp3'), undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('legacy packs migrate by unique installed game prefix without deleting originals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-migration-'));
  try {
    const old = join(root, 'asset-packs'); const fresh = join(root, 'plugins-asset-packs');
    await mkdir(join(old, 'classic', 'image'), { recursive: true });
    await writeFile(join(old, 'classic', 'manifest.json'), JSON.stringify({ id: 'classic', name: '旧包', version: '1.0.0' }));
    await writeFile(join(old, 'classic', '.index.json'), JSON.stringify({ 'game.hero': 'image/game.hero.png' }));
    await writeFile(join(old, 'classic', 'image', 'game.hero.png'), 'legacy');
    await writeFile(join(old, '.selected'), 'classic');
    const packs = new AssetPacks(fresh, () => ['game', 'other']); await packs.load(old);
    assert.equal(packs.state().selected.game, 'classic');
    assert.equal(await readFile(packs.resolve('game', 'game.hero.jpg')!, 'utf8'), 'legacy');
    assert.equal(packs.resolve('other', 'game.hero.jpg'), undefined);
    assert.equal(await readFile(join(old, 'classic', 'image', 'game.hero.png'), 'utf8'), 'legacy');
    const recovered = new AssetPacks(fresh, () => ['game', 'other']); await recovered.load();
    assert.equal(recovered.state().selected.game, 'classic');
    await recovered.select('game', null);
    const defaults = new AssetPacks(fresh, () => ['game', 'other']); await defaults.load(old);
    assert.equal(defaults.state().selected.game, undefined);
    await unlink(join(fresh, 'game', '.selected'));
    const resumed = new AssetPacks(fresh, () => ['game', 'other']); await resumed.load(old);
    assert.equal(resumed.state().selected.game, 'classic');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('same pack ID is isolated by game and foreign asset IDs are rejected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-games-'));
  try {
    const packs = new AssetPacks(root, () => ['game', 'other']); await packs.load();
    const info = (gameId: string) => JSON.stringify({ id: 'same', name: gameId, version: '1.0.0', gameId });
    await packs.install(await archive([['manifest.json', info('game')], ['game.hero.png', 'first']]));
    await packs.install(await archive([['manifest.json', info('other')], ['other.hero.png', 'second']]));
    await packs.select('game', 'same'); await packs.select('other', 'same');
    assert.deepEqual(packs.state().selected, { game: 'same', other: 'same' });
    assert.equal(await readFile(packs.resolve('game', 'game.hero.png')!, 'utf8'), 'first');
    assert.equal(await readFile(packs.resolve('other', 'other.hero.png')!, 'utf8'), 'second');
    assert.equal(packs.resolve('game', 'other.hero.png'), undefined);
    await assert.rejects(packs.install(await archive([['manifest.json', JSON.stringify({ id: 'forged', name: '伪造', version: '1.0.0', gameId: 'game' })], ['other.hero.png', 'x']])), /归属不一致/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('newer same-ID asset pack upgrades atomically, preserves selection and survives restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-upgrade-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    const zip = (version: string, body: string) => archive([
      ['manifest.json', JSON.stringify({ id: 'skin', name: '皮肤', gameId: 'game', version })],
      ['image/game.hero.png', body],
    ]);
    await packs.install(await zip('1.1.0', 'old'));
    await packs.select('game', 'skin');
    const revision = packs.revision;
    await assert.rejects(packs.install(await zip('1.1.0', 'same')), /版本/);
    await assert.rejects(packs.install(await zip('1.0.9', 'old')), /版本/);
    await packs.install(await zip('1.1.1', 'new'));
    assert.notEqual(packs.revision, revision);
    assert.equal(packs.state().selected.game, 'skin');
    assert.equal(packs.state().packs[0].version, '1.1.1');
    assert.equal(await readFile(packs.resolve('game', 'game.hero.png')!, 'utf8'), 'new');
    const restarted = new AssetPacks(root, () => ['game']); await restarted.load();
    assert.equal(restarted.state().selected.game, 'skin');
    assert.equal(await readFile(restarted.resolve('game', 'game.hero.png')!, 'utf8'), 'new');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('card and UI fonts survive asset pack import and reload', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-fonts-'));
  try {
    const packs = new AssetPacks(root, () => ['game']); await packs.load();
    await packs.install(await archive([['manifest.json', manifest], ['font/card.ttf', 'card font'], ['font/ui.ttf', 'ui font']]));
    await packs.select('game', 'test-pack');
    const recovered = new AssetPacks(root, () => ['game']); await recovered.load();
    assert.match(recovered.resolve('game', 'game.font.card.ttf')!, /card\.ttf$/);
    assert.match(recovered.resolve('game', 'game.font.ui.ttf')!, /ui\.ttf$/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('游戏专属素材包可导入简短名称以及与字体同名的样式并在重启后解析', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tableforge-short-assets-'));
  try {
    const packs = new AssetPacks(root, () => ['game', 'other']); await packs.load();
    await packs.install(await archive([
      ['manifest.json', manifest], ['font/card.ttf', 'card font'], ['layout/card/card.css', 'card css'],
      ['font/ui.ttf', 'ui font'], ['layout/ui/ui.css', 'ui css'], ['image/group/wei.png', 'faction'],
      ['layout/life/h1.png', 'health'], ['layout/ui/button_bg.png', 'button'],
    ]));
    await packs.select('game', 'test-pack');
    const restored = new AssetPacks(root, () => ['game', 'other']); await restored.load();
    for (const [name, expected] of [
      ['game.font.card.ttf','card font'], ['game.layout.card.card.css','card css'], ['game.font.ui.ttf','ui font'],
      ['ui.css','ui css'], ['wei.png','faction'], ['h1.png','health'], ['button_bg.png','button'],
    ]) assert.equal(await readFile(restored.resolve('game', name)!, 'utf8'), expected);
    assert.equal(restored.resolve('other','wei.png'),undefined);
    await assert.rejects(packs.install(await archive([['manifest.json', JSON.stringify({id:'bad',name:'bad',gameId:'game',version:'1.0.0'})],['other.hero.png','x']])),/归属不一致/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
