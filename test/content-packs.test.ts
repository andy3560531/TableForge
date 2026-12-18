import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import { cardPacks, heroPacks, cardPoolForPacks, defaultPackOptions, heroPackYearGroups, validatePackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { applyAction, createBattle, heroOptions } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { identity } from '../plugins/three-kingdoms-duel/modes/identity.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';

const players = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, nickname: id }));
const count = (counts: Record<string, number>) => Object.values(counts).reduce((sum, n) => sum + n, 0);
const allCards = (battle: ReturnType<typeof createBattle>) => [...battle.deck, ...battle.seats.flatMap(seat => seat.hand)];

test('模式拥有独立默认配置，可以组合标准和示例牌包', () => {
  assert.deepEqual(cardPacks.map(pack => pack.id), ['standard', 'extra', 'example']);
  assert.deepEqual(heroPacks.map(pack => pack.id), ['standard', 'wind', 'example']);
  const duelDefault = defaultPackOptions(duel);
  assert.deepEqual(duelDefault.cardPackIds, ['example', 'extra']);
  assert.deepEqual(duelDefault.heroPackIds, ['example']);
  assert.equal(count(duelDefault.cardCounts), 83);
  const identityDefault = defaultPackOptions(identity);
  assert.deepEqual(identityDefault.cardPackIds, ['standard', 'extra']);
  assert.deepEqual(identityDefault.heroPackIds, ['standard']);
  assert.equal(count(identityDefault.cardCounts), 161);

  const mixed = validatePackOptions(identity, registry, { cardPackIds: ['standard', 'example'], heroPackIds: ['example', 'standard'] });
  assert.equal(count(mixed.cardCounts), 138);
  const battle = createBattle(identity, registry, players.slice(0, 4), mixed, 1);
  assert.equal(battle.deck.filter(card => card.packId === 'standard').length, 108);
  assert.equal(battle.deck.filter(card => card.packId === 'example').length, 30);
  assert.deepEqual(new Set(battle.heroPoolIds), new Set(['frontier-captain', 'standard-huanggai', 'standard-zhangfei', 'standard-caocao', 'standard-huangyueying', 'standard-zhugeliang', 'standard-liubei', 'standard-zhouyu', 'standard-guanyu', 'standard-zhaoyun', 'standard-machao', 'standard-simayi', 'standard-xiahoudun', 'standard-xuzhu', 'standard-zhangliao', 'standard-guojia', 'standard-zhenji', 'standard-sunquan', 'standard-lvmeng', 'standard-ganning', 'standard-daqiao', 'standard-huatuo', 'standard-lvbu', 'standard-diaochan', 'standard-luxun', 'standard-sunshangxiang']));
  assert.deepEqual(JSON.parse(JSON.stringify(battle)).cardPackIds, ['standard', 'example']);
  assert.equal(cardPoolForPacks(duel, ['standard', 'example']).maxCards >= 138, true);
});

test('切换任一模式的牌包只使用所选卡牌和武将', () => {
  for (const mode of [duel, identity]) {
    for (const id of ['standard', 'example']) {
      const options = validatePackOptions(mode, registry, { cardPackIds: [id], heroPackIds: [id] });
      const battle = createBattle(mode, registry, players.slice(0, mode.id === 'duel' ? 2 : 4), options, 2);
      const cards = allCards(battle);
      assert.equal(cards.length, id === 'standard' ? 108 : 30);
      assert.ok(cards.every(card => card.packId === id));
      assert.deepEqual(battle.heroPoolIds, heroPacks.find(pack => pack.id === id)!.heroIds);
      assert.ok(battle.seats.every(seat => battle.heroPoolIds!.includes(seat.heroId)));
    }
  }
});

test('武将候选来自已选包，人数多于武将时仍能完成选将', () => {
  const options = validatePackOptions(identity, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'] });
  const battle = createBattle(identity, registry, [...players, { id: 'f', nickname: 'f' }], options, 3);
  assert.deepEqual(new Set(heroOptions(battle, registry).map(hero => hero.id)), new Set(heroPacks[0].heroIds));
  const first = battle.heroSelection!.pendingIds[0];
  assert.throws(() => applyAction(battle, identity, registry, first, { type: 'choose-hero', turn: 1, heroId: 'frontier-captain' }), /不可选择/);
  while (battle.heroSelection) {
    const chooser = battle.heroSelection.pendingIds[0];
    applyAction(battle, identity, registry, chooser, { type: 'choose-hero', turn: 1, heroId: heroOptions(battle, registry)[0].id });
  }
  assert.ok(battle.seats.every(seat => heroPacks[0].heroIds.includes(seat.heroId)));
  const lord = battle.seats.find(seat => seat.identity === '主公')!;
  assert.equal(lord.maxHp, registry.heroes.get(lord.heroId)!.maxHp + 1);
  assert.equal(lord.hp, lord.maxHp);
  assert.ok(battle.seats.every(seat => seat.hand.length >= 4));
});

test('一对一多武将包启用选将，单示例武将保持原来的直接开局', () => {
  const original = createBattle(duel, registry, players.slice(0, 2), defaultPackOptions(duel), 4);
  assert.equal(original.heroSelection, undefined);
  assert.ok(original.seats.every(seat => seat.heroId === 'frontier-captain'));
  const options = validatePackOptions(duel, registry, { cardPackIds: ['example'], heroPackIds: ['standard'] });
  const battle = createBattle(duel, registry, players.slice(0, 2), options, 4);
  for (const heroId of ['standard-zhangfei', 'standard-caocao']) {
    const chooser = battle.heroSelection!.pendingIds[0];
    applyAction(battle, duel, registry, chooser, { type: 'choose-hero', turn: 1, heroId });
    const seat = battle.seats.find(item => item.id === chooser)!;
    assert.equal(seat.heroId, heroId);
    assert.deepEqual(seat.skills.map(skill => skill.id), registry.heroes.get(heroId)!.defaultSkillIds);
  }
  assert.equal(battle.heroSelection, null);
});

test('房间配置拒绝空、重复、未知牌包和未选包里的牌，旧牌池配置仍可使用', () => {
  const configs: Json[] = [
    { cardPackIds: [], heroPackIds: ['standard'] },
    { cardPackIds: ['standard'], heroPackIds: [] },
    { cardPackIds: ['standard', 'standard'], heroPackIds: ['standard'] },
    { cardPackIds: ['unknown'], heroPackIds: ['standard'] },
    { cardPackIds: ['standard'], heroPackIds: ['unknown'] },
    { cardPackIds: ['standard'], heroPackIds: ['standard'], cardCounts: { strike: 12 } },
  ];
  for (const config of configs) assert.throws(() => validatePackOptions(identity, registry, config));
  const old = defaultPool(duel.pool);
  assert.deepEqual(validatePackOptions(duel, registry, old), { ...old, cardPresentationMs: 1000 });
  const battle = createBattle(duel, registry, players.slice(0, 2), old, 5);
  assert.equal(battle.heroPoolIds, undefined);
  assert.equal(allCards(battle).length, 30);
});

test('卡牌展示等待按房间保存，兼容旧配置并校验上下限', () => {
  assert.equal(defaultPackOptions(duel).cardPresentationMs, 1000);
  assert.equal(validatePackOptions(identity, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'] }).cardPresentationMs, 1000);
  for (const cardPresentationMs of [0, 1, 1200, 10000]) {
    assert.equal(validatePackOptions(duel, registry, { cardCounts: { strike: 16 }, cardPresentationMs }).cardPresentationMs, cardPresentationMs);
    assert.equal(validatePackOptions(identity, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'], cardPresentationMs }).cardPresentationMs, cardPresentationMs);
  }
  for (const cardPresentationMs of [-1, 10001, 0.5, '500', null, true, [], {}]) {
    assert.throws(() => validatePackOptions(duel, registry, { cardCounts: { strike: 16 }, cardPresentationMs } as Json), /等待时间/);
    assert.throws(() => validatePackOptions(identity, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'], cardPresentationMs } as Json), /等待时间/);
  }
});


test('标准包可在未注册示例武将时独立启动', () => {
  const onlyStandard = { ...registry, heroes: new Map([...registry.heroes].filter(([id]) => id !== 'frontier-captain')) };
  for (const mode of [duel, identity]) {
    const options = validatePackOptions(mode, onlyStandard, { cardPackIds: ['standard'], heroPackIds: ['standard'] });
    const battle = createBattle(mode, onlyStandard, players.slice(0, mode.id === 'duel' ? 2 : 4), options, 7);
    assert.ok(battle.seats.every(seat => heroPacks[0].heroIds.includes(seat.heroId)));
  }
});


test('身份局牌池不足以发起始手牌时拒绝开局', () => {
  const eight = Array.from({ length: 8 }, (_, index) => ({ id: 'p' + index, nickname: 'p' + index }));
  const sample = validatePackOptions(identity, registry, { cardPackIds: ['example'], heroPackIds: ['example'] });
  assert.throws(() => createBattle(identity, registry, eight, sample, 1), /只有 30 张.*至少需要 32 张/);
  const mixed = validatePackOptions(identity, registry, { cardPackIds: ['standard', 'example'], heroPackIds: ['example'] });
  assert.ok(createBattle(identity, registry, eight, mixed, 1).heroSelection);
});

test('按发行年份筛选武将包，结果用于开局与选将，并兼容未标注年份', () => {
  const heroes = new Map(registry.heroes);
  const caocao = heroes.get('standard-caocao')!;
  const diaochan = heroes.get('standard-diaochan')!;
  const { releaseYear: _year, ...unknownYear } = diaochan;
  heroes.set(caocao.id, { ...caocao, releaseYear: 2013 });
  heroes.set(diaochan.id, unknownYear);
  const catalog = { ...registry, heroes };
  const groups = heroPackYearGroups('standard', catalog);
  assert.deepEqual(groups.map(group => group.year), [2008, 2013, null]);
  assert.deepEqual(groups.find(group => group.year === 2013)!.heroes.map(hero => hero.id), [caocao.id]);
  assert.deepEqual(groups.find(group => group.year === null)!.heroes.map(hero => hero.id), [diaochan.id]);

  const options = validatePackOptions(identity, catalog, { cardPackIds: ['standard'], heroPackIds: ['standard', 'example'],
    heroPackYears: { standard: [2013, null], example: [null] } });
  assert.deepEqual(options.heroPackYears, { standard: [2013, null], example: [null] });
  const battle = createBattle(identity, catalog, players.slice(0, 4), options, 6);
  assert.deepEqual(new Set(battle.heroPoolIds), new Set([caocao.id, diaochan.id, 'frontier-captain']));
  assert.deepEqual(new Set(heroOptions(battle, catalog).map(hero => hero.id)), new Set(battle.heroPoolIds));
  assert.throws(() => applyAction(battle, identity, catalog, battle.heroSelection!.pendingIds[0],
    { type: 'choose-hero', turn: 1, heroId: 'standard-luxun' }), /不可选择/);
  while (battle.heroSelection) {
    const chooser = battle.heroSelection.pendingIds[0];
    applyAction(battle, identity, catalog, chooser, { type: 'choose-hero', turn: 1, heroId: heroOptions(battle, catalog)[0].id });
  }
  assert.ok(battle.seats.every(seat => [caocao.id, diaochan.id, 'frontier-captain'].includes(seat.heroId)));
});

test('整包自动包含后续年份，明确勾选的年份在新增武将后仍保持原范围', () => {
  const full = validatePackOptions(identity, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'] });
  const filtered = validatePackOptions(identity, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'], heroPackYears: { standard: [2008] } });
  assert.equal(full.heroPackYears, undefined);
  assert.deepEqual(filtered.heroPackYears, { standard: [2008] });
  const heroes = new Map(registry.heroes);
  heroes.set('standard-caocao', { ...heroes.get('standard-caocao')!, releaseYear: 2013 });
  const updated = { ...registry, heroes };
  assert.ok(createBattle(identity, updated, players.slice(0, 4), full, 7).heroPoolIds!.includes('standard-caocao'));
  assert.ok(!createBattle(identity, updated, players.slice(0, 4), filtered, 7).heroPoolIds!.includes('standard-caocao'));
});

test('服务端拒绝未知、重复、空的年份以及未选武将包的年份', () => {
  const invalid: Json[] = [
    { standard: [] }, { standard: [2008, 2008] }, { standard: ['2008'] },
    { standard: [2013] }, { standard: [null] }, { example: [null] },
    { unknown: [2008] }, { standard: 2008 }, [], null,
  ];
  for (const heroPackYears of invalid) {
    assert.throws(() => validatePackOptions(identity, registry,
      { cardPackIds: ['standard'], heroPackIds: ['standard'], heroPackYears }));
  }
  assert.equal(validatePackOptions(identity, registry,
    { cardPackIds: ['standard'], heroPackIds: ['standard'], heroPackYears: {} }).heroPackYears, undefined);
});
