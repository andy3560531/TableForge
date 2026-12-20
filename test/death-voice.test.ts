import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import test from 'node:test';
import type { Json } from '../packages/protocol/index.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { heroDeathAudioAsset } from '../plugins/three-kingdoms-duel/hero-audio.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import type { BattleView, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

test('只有救援失败后确认阵亡才发布一次对应武将的公开语音事件', () => {
  const entries = [{ id: 'standard-sha', defaultCount: 6 }, { id: 'standard-tao', defaultCount: 2 }];
  const mode: ModeDefinition = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0,
    firstPlayer: () => 'a', result: () => null, pool: { ...standardPool, entries },
    setup(players) { return players.map((player, index) => createSeat(player, registry.heroes.get(index ? 'standard-zhenji' : 'standard-huanggai')!, player.id)); } };
  const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 1);
  const peach = battle.deck.find(card => card.definition === 'standard-tao')!;
  moveCard(battle, peach.id, { kind: 'hand', playerId: 'a' });
  const loseLastHp = () => { battle.seats[0].hp = 1; enqueueEvents(battle, [{ type: 'lose-hp', targetId: 'a', amount: 1 }]); drain(battle, mode, registry); };
  const answer = (selection: 'card' | 'pass', cardId?: string) => {
    const choice = waitingChoice(battle)!.choice;
    applyAction(battle, mode, registry, choice.playerId, { type: 'choose', turn: battle.turn, choiceId: choice.id, selection, ...(cardId ? { cardId } : {}) });
  };

  loseLastHp();
  assert.equal(waitingChoice(battle)?.choice.kind, 'rescue');
  assert.deepEqual(battle.deathVoices ?? [], []);
  answer('card', peach.id);
  assert.equal(battle.seats[0].hp, 1);
  assert.equal(battle.seats[0].eliminated, false);
  assert.deepEqual(battle.deathVoices ?? [], []);

  loseLastHp();
  while (waitingChoice(battle)?.choice.kind === 'rescue') {
    assert.deepEqual(battle.deathVoices ?? [], []);
    answer('pass');
  }
  assert.equal(battle.seats[0].eliminated, true);
  assert.deepEqual(battle.deathVoices, [{ seq: 1, playerId: 'a', heroId: 'standard-huanggai' }]);
  for (const id of ['a', 'b']) {
    const view = rules.view(battle as unknown as Json, id) as unknown as BattleView;
    assert.deepEqual(view.deathVoices, battle.deathVoices);
  }
  enqueueEvents(battle, [{ type: 'death', targetId: 'a' }, { type: 'death', targetId: 'b' }]);
  drain(battle, mode, registry);
  assert.equal(battle.deathVoices?.length, 1, '已阵亡或体力大于零的角色不再触发');
  battle.seats[1].hp = 0;
  enqueueEvents(battle, [{ type: 'death', targetId: 'b' }]); drain(battle, mode, registry);
  assert.deepEqual(battle.deathVoices?.[1], { seq: 2, playerId: 'b', heroId: 'standard-zhenji' });
});

test('标准包和风包的武将均有可供对局和详情共用的阵亡语音素材', async () => {
  const heroes = [...registry.heroes.values()].filter(hero => /^(standard|wind)-/.test(hero.id));
  assert.ok(heroes.length > 0);
  for (const hero of heroes) {
    const file = `plugins-asset-packs/three-kingdoms-duel/default/audio/die/${heroDeathAudioAsset(hero.id)}`;
    assert.ok((await stat(file)).size > 0, `${hero.label}缺少阵亡语音`);
  }
});
