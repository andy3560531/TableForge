import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { cardOptions } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
const players = ['a','b','c','d'].map(id => ({id,nickname:id}));
const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
  setup(ps: typeof players) { return ps.map((p,i) => createSeat(p, registry.heroes.get(i === 0 ? 'standard-huangyueying' : 'frontier-captain')!, '')); } };
function battle() { return createBattle(mode, registry, players, {cardCounts:{strike:12}}, 1); }
function run(event: RuleEvent, accept = true) {
  const b = battle(); enqueueEvents(b,[event]); drain(b,mode,registry);
  const choice = waitingChoice(b)?.choice;
  if (choice?.kind === 'trigger') applyAction(b,mode,registry,'a',{type:'choose',turn:1,choiceId:choice.id,selection:accept?'accept':'pass'});
  return { b, choice };
}
test('集智在使用普通锦囊时可选择摸牌，延时锦囊不触发', () => {
  const play = (id:string): RuleEvent => ({type:'use-card',sourceId:'a',card:{definitionId:id,materialIds:[]},targetIds:[]});
  const yes = run(play('standard-wuzhong')); assert.equal(yes.choice?.kind,'trigger'); assert.equal(yes.b.seats[0].hand.length,1);
  const no = run(play('standard-wuzhong'),false); assert.equal(no.b.seats[0].hand.length,0);
  assert.equal(run(play('standard-lebu')).choice,undefined);
  assert.equal(run(play('standard-tao')).choice,undefined);
});
test('集智在使用无懈可击时触发，不因打出闪触发', () => {
  const counter: RuleEvent = {type:'respond',playerId:'a',targetId:'b',definitionId:'standard-wuxie',amount:1,continuation:{kind:'counter',targetId:'b',counterId:'x'}};
  const result = run(counter); assert.equal(result.choice?.kind,'trigger'); assert.equal(result.b.seats[0].hand.length,1);
  const shan: RuleEvent = {type:'respond',playerId:'a',targetId:'b',definitionId:'standard-shan',amount:1,continuation:{kind:'counter',targetId:'b',counterId:'x'}};
  assert.equal(run(shan).choice,undefined);
});
test('奇才令顺手牵羊无距离限制，不改变杀的距离限制', () => {
  const b = battle(); const a=b.seats[0], c=b.seats[2]; c.hand.push(b.deck.pop()!);
  assert.ok(cardOptions(b,registry,a,registry.cards.get('standard-shunshou')!)!.ids.includes('c'));
  assert.ok(!cardOptions(b,registry,a,registry.cards.get('standard-sha')!)!.ids.includes('c'));
  a.skills=[]; assert.ok(!cardOptions(b,registry,a,registry.cards.get('standard-shunshou')!)!.ids.includes('c'));
});
