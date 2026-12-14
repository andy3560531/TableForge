import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

test('identity mode exposes only the current player’s hero options and begins after all choose', () => {
  const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
  let state = rules.create(players, 'identity', rules.configureRoom!('identity'));
  const view = (id: string) => rules.view(state, id) as BattleView;
  for (const player of players) {
    const current = view(player.id);
    const lord = current.seats.find(seat => seat.identity === '主公')!;
    assert.ok(current.log.includes(`${lord.nickname} 身份是主公。`));
    assert.deepEqual(Object.values(current.logIdentities ?? {}), ['主公']);
    assert.equal(current.logEpochs?.length, current.log.length);
    assert.ok(current.logEpochs?.every(value => typeof value === 'number'));
    assert.ok(!current.log.some(line => /身份是(忠臣|反贼|内奸)/.test(line)));
  }
  for (let index = 0; index < players.length; index++) {
    const chooser = view('a').heroSelection!.playerId;
    for (const player of players) {
      const own = view(player.id).heroSelection!;
      assert.equal(own.playerId, chooser);
      assert.equal(view(player.id).waiting?.playerId, chooser);
      assert.equal(view(player.id).waiting?.own, player.id === chooser);
      if (player.id !== chooser) assert.deepEqual(own.options, []);
      const seats = view(player.id).seats;
      assert.notEqual(seats.find(seat => seat.id === player.id)!.identity, '未知');
      assert.ok(seats.some(seat => seat.identity === '主公'));
      assert.ok(seats.filter(seat => seat.id !== player.id && seat.identity !== '主公').every(seat => seat.identity === '未知'));
    }
    const choices = view(chooser).heroSelection!.options;
    assert.ok(choices.length);
    const wrong = players.find(player => player.id !== chooser)!;
    assert.throws(() => rules.apply(state, wrong.id, { type: 'choose-hero', turn: 1, heroId: choices[0].id } as Json));
    state = rules.apply(state, chooser, { type: 'choose-hero', turn: 1, heroId: choices[0].id } as Json).state;
  }
  for (const player of players) {
    const current = view(player.id);
    assert.equal(current.heroSelection, null);
    assert.equal(current.seats.find(seat => seat.id === player.id)!.handCount >= 4, true);
    assert.equal(current.seats.filter(seat => seat.id !== player.id).every(seat => seat.hand.length === 0), true);
  }
});
