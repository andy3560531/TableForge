import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { availableSkills } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
function setup(heroes: string[], lord = 'a') {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: standardPool,
    setup(ps: typeof players) { return ps.map((player, i) => createSeat(player, registry.heroes.get(heroes[i] ?? 'frontier-captain')!, player.id === lord ? '主公' : '反贼')); },
  };
  const counts = Object.fromEntries(standardPool.entries.map(entry => [entry.id, entry.defaultCount]));
  const battle = createBattle(mode, registry, players, { cardCounts: counts }, 7);
  const act = (playerId: string, action: object) => applyAction(battle, mode, registry, playerId, { turn: battle.turn, ...action });
  const answer = (selection: string, extra: object = {}) => {
    const choice = waitingChoice(battle)!.choice;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...extra });
  };
  if (waitingChoice(battle)?.choice.kind === 'trigger') answer('pass');
  const give = (playerId: string, definition: string, suit?: 'heart'|'diamond'|'spade'|'club') => {
    const card = battle.deck.find(card => card.definition === definition)!;
    assert.ok(card, definition); if (suit) card.suit = suit;
    return moveCard(battle, card.id, { kind: 'hand', playerId });
  };
  return { battle, mode, act, answer, give };
}
const has = (battle: Battle, player: number, id: string) => battle.seats[player].hand.some(card => card.id === id);

test('三名标准武将的势力、体力及技能已注册', () => {
  for (const [id, faction, hp, skills] of [
    ['liubei', 'shu', 4, ['rende','jijiang']], ['zhouyu','wu',3,['yingzi','fanjian']], ['guanyu','shu',4,['wusheng']],
  ] as const) {
    const hero = registry.heroes.get('standard-' + id)!;
    assert.equal(hero.faction, faction); assert.equal(hero.maxHp, hp);
    assert.deepEqual(hero.defaultSkillIds, skills.map(skill => 'standard-' + skill));
  }
});

test('仁德可多次赠予多张牌，累计到第二张时每回合只回复一次', () => {
  const { battle, act, give } = setup(['standard-liubei']);
  const one = give('a', 'standard-sha'), two = give('a', 'standard-tao'), three = give('a', 'standard-shan'), four = give('a', 'standard-sha');
  battle.seats[0].hp = 2;
  act('a', { type: 'use-skill', skillId: 'standard-rende', materialIds: [one.id], targetId: 'b' });
  assert.equal(battle.seats[0].hp, 2); assert.ok(has(battle, 1, one.id));
  act('a', { type: 'use-skill', skillId: 'standard-rende', materialIds: [two.id, three.id], targetId: 'c' });
  assert.equal(battle.seats[0].hp, 3); assert.ok(has(battle, 2, two.id) && has(battle, 2, three.id));
  act('a', { type: 'use-skill', skillId: 'standard-rende', materialIds: [four.id], targetId: 'b' });
  assert.equal(battle.seats[0].hp, 3); assert.equal(battle.processing.length, 0);
  const move = battle.history.find(entry => entry.type === 'card-moved' && entry.cardIds?.includes(two.id));
  assert.equal(move?.skillCause?.skillId, 'standard-rende'); assert.deepEqual(move?.cardMove?.cardViewers, ['a','c']);
});

test('仁德在满血时达到两张后不会因随后失血再次回血', () => {
  const { battle, act, give } = setup(['standard-liubei']);
  const cards = [give('a','standard-sha'), give('a','standard-tao'), give('a','standard-shan')];
  act('a', { type: 'use-skill', skillId: 'standard-rende', materialIds: cards.slice(0,2).map(card => card.id), targetId: 'b' });
  battle.seats[0].hp = 3;
  act('a', { type: 'use-skill', skillId: 'standard-rende', materialIds: [cards[2].id], targetId: 'b' });
  assert.equal(battle.seats[0].hp, 3);
});

test('武圣可将红色装备当杀，黑色牌不能作为材料且奸雄获得原实体牌', () => {
  const { battle, act, answer, give } = setup(['standard-guanyu','standard-caocao']);
  const equipment = give('a','standard-qinggang','heart');
  moveCard(battle, equipment.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const black = give('a','standard-tao','spade');
  const option = availableSkills(battle,registry,battle.seats[0]).find(item => item.owner.instance.id === 'standard-wusheng')!;
  assert.ok(option.materialIds.includes(equipment.id)); assert.ok(!option.materialIds.includes(black.id));
  assert.throws(() => act('a',{type:'use-skill',skillId:'standard-wusheng',materialIds:[black.id],targetId:'b'}));
  act('a',{type:'use-skill',skillId:'standard-wusheng',materialIds:[equipment.id],targetId:'b'});
  assert.equal(waitingChoice(battle)!.choice.playerId,'b'); answer('pass');
  assert.equal(battle.seats[1].hp,3); assert.equal(waitingChoice(battle)!.choice.kind,'trigger');
  answer('accept'); assert.ok(has(battle,1,equipment.id)); assert.equal(battle.seats[0].equipment.weapon,null);
  assert.deepEqual(battle.history.find(entry => entry.type === 'played' && entry.ids?.[0] === 'a')?.cardIds,[equipment.id]);
});

test('武圣能使用红色装备响应南蛮', () => {
  const { battle, act, answer, give } = setup(['frontier-captain','standard-guanyu']);
  const trick=give('a','standard-nanman'), equipment=give('b','standard-bagua','diamond');
  moveCard(battle,equipment.id,{kind:'equipment',playerId:'b',slot:'armor'});
  act('a',{type:'play-card',cardId:trick.id,targetIds:['b','c','d']});
  const choice=waitingChoice(battle)!.choice;
  assert.equal(choice.playerId,'b'); assert.ok(choice.conversions?.some(item=>item.skillId==='standard-wusheng' && item.materialIds.includes(equipment.id)));
  answer('conversion',{skillId:'standard-wusheng',materialIds:[equipment.id]});
  assert.equal(battle.seats[1].hp,4); assert.ok(battle.discard.some(card=>card.id===equipment.id));
});

test('英姿可以选择增减摸牌数，不影响普通摸牌', () => {
  for(const accept of [true,false]) {
    const { battle, mode, answer }=setup(['standard-zhouyu']);
    const before=battle.seats[0].hand.length;
    enqueueEvents(battle,[{type:'phase-draw',targetId:'a',amount:2}]); drain(battle,mode,registry);
    assert.equal(waitingChoice(battle)!.choice.kind,'trigger'); answer(accept?'accept':'pass');
    assert.equal(battle.seats[0].hand.length-before,accept?3:2);
  }
});

test('反间由目标选择花色和暗牌，保护牌面隐私；不同花色才受无实体牌来源的伤害', () => {
  for(const match of [true,false]) {
    const { battle, act, answer, give }=setup(['standard-zhouyu','standard-caocao']);
    const material=give('a','standard-tao','heart');
    act('a',{type:'use-skill',skillId:'standard-fanjian',targetId:'b'});
    let choice=waitingChoice(battle)!.choice; assert.equal(choice.playerId,'b'); assert.equal(choice.kind,'select-player');
    answer('card',{cardId:match?'heart':'spade'});
    choice=waitingChoice(battle)!.choice; assert.equal(choice.kind,'zone-card');
    const own=rules.view(battle as unknown as Json,'b') as unknown as BattleView;
    assert.equal(own.zoneCards?.[0].zone,'hand'); assert.equal(own.zoneCards?.[0].card,undefined);
    answer('card',{cardId:choice.cardIds[0]});
    assert.ok(has(battle,1,material.id)); assert.equal(battle.seats[1].hp,match?4:3);
    assert.equal(waitingChoice(battle),null); // 无造成伤害的实体牌，不能触发奸雄
    assert.equal(battle.impact?.sourceId,match?undefined:'a');
    const outsider=rules.view(battle as unknown as Json,'d') as unknown as BattleView;
    assert.ok(outsider.log.some(line=>line.includes('获得了') && line.includes('一张手牌')));
    assert.ok(!outsider.log.some(line=>line.includes('」桃')));
    assert.throws(()=>act('a',{type:'use-skill',skillId:'standard-fanjian',targetId:'b'}));
  }
});

test('激将按座次请求蜀将，提供的实体牌用于主公的杀并可被奸雄获得', () => {
  const { battle, act, answer, give }=setup(['standard-liubei','standard-caocao','standard-guanyu','standard-zhangfei']);
  const red=give('c','standard-tao','heart'); const sha=give('d','standard-sha');
  act('a',{type:'use-skill',skillId:'standard-jijiang',targetId:'b'});
  let choice=waitingChoice(battle)!.choice; assert.equal(choice.playerId,'c'); assert.ok(choice.conversions?.some(item=>item.skillId==='standard-wusheng'));
  answer('pass'); choice=waitingChoice(battle)!.choice; assert.equal(choice.playerId,'d');
  answer('card',{cardId:sha.id});
  assert.equal(waitingChoice(battle)!.choice.playerId,'b'); answer('pass');
  assert.equal(battle.seats[1].hp,3); assert.equal(battle.impact?.sourceId,'a');
  assert.ok(has(battle,2,red.id)); assert.equal(waitingChoice(battle)!.choice.playerId,'b');
  answer('accept'); assert.ok(has(battle,1,sha.id));
  assert.equal(battle.usage.attack,1); assert.ok(!availableSkills(battle,registry,battle.seats[0]).some(item=>item.owner.instance.id==='standard-jijiang'));
});

test('激将可用武圣的红牌或丈八双牌作为材料，失败时不消耗出杀次数', () => {
  for(const conversion of ['standard-wusheng','standard-zhangba'] as const) {
    const { battle, act, answer, give }=setup(['standard-liubei','frontier-captain','standard-guanyu']);
    const first=give('c','standard-tao','heart'); let materials=[first.id];
    if(conversion==='standard-zhangba') {
      battle.seats[2].skills=[];
      const weapon=give('c','standard-zhangba'); moveCard(battle,weapon.id,{kind:'equipment',playerId:'c',slot:'weapon'});
      materials.push(give('c','standard-shan').id);
    }
    act('a',{type:'use-skill',skillId:'standard-jijiang',targetId:'b'});
    assert.equal(waitingChoice(battle)!.choice.playerId,'c');
    answer('conversion',{skillId:conversion,materialIds:materials});
    assert.equal(waitingChoice(battle)!.choice.playerId,'b'); answer('pass');
    assert.equal(battle.seats[1].hp,3); assert.equal(battle.impact?.sourceId,'a');
    assert.ok(materials.every(id=>battle.discard.some(card=>card.id===id)));
    assert.deepEqual(battle.history.find(entry=>entry.type==='played' && entry.ids?.[0]==='a')?.cardIds,materials);
  }
  const { battle, act, answer, give }=setup(['standard-liubei','frontier-captain','standard-zhangfei']);
  give('c','standard-sha'); act('a',{type:'use-skill',skillId:'standard-jijiang',targetId:'b'}); answer('pass');
  assert.equal(battle.usage.attack,undefined); assert.equal(battle.seats[1].hp,4);
  assert.ok(!availableSkills(battle,registry,battle.seats[0]).some(item=>item.owner.instance.id==='standard-jijiang'));
  const gift=give('a','standard-tao');
  act('a',{type:'use-skill',skillId:'standard-rende',materialIds:[gift.id],targetId:'b'});
  assert.ok(availableSkills(battle,registry,battle.seats[0]).some(item=>item.owner.instance.id==='standard-jijiang'));
});

test('主公面对南蛮可请求蜀将打出杀，非主公不能发动激将', () => {
  const { battle, mode, answer, give }=setup(['standard-liubei','frontier-captain','standard-guanyu']);
  const red=give('c','standard-tao','diamond');
  enqueueEvents(battle,[{type:'respond-or-damage',sourceId:'b',targetId:'a',amount:1,label:'南蛮入侵',window:'sha'}]); drain(battle,mode,registry);
  assert.equal(waitingChoice(battle)!.choice.playerId,'a'); answer('pass'); answer('accept');
  assert.equal(waitingChoice(battle)!.choice.playerId,'c'); answer('conversion',{skillId:'standard-wusheng',materialIds:[red.id]});
  assert.equal(battle.seats[0].hp,4); assert.ok(battle.discard.some(card=>card.id===red.id));
  const other=setup(['standard-liubei','frontier-captain','standard-guanyu'],'b');
  assert.ok(!availableSkills(other.battle,registry,other.battle.seats[0]).some(item=>item.owner.instance.id==='standard-jijiang'));
});

test('激将响应决斗时分别记录援助者和主公的打出事件', () => {
  const { battle, mode, answer, give }=setup(['standard-liubei','frontier-captain','standard-zhangfei']);
  const sha=give('c','standard-sha');
  enqueueEvents(battle,[{type:'duel',sourceId:'b',targetId:'a'}]); drain(battle,mode,registry);
  answer('pass'); answer('accept'); answer('card',{cardId:sha.id});
  assert.equal(battle.seats[0].hp,4); assert.equal(battle.seats[1].hp,3); assert.equal(battle.impact?.sourceId,'a');
  assert.ok(battle.history.some(entry=>entry.type==='responded' && entry.ids?.[0]==='c' && entry.cardIds?.includes(sha.id)));
  assert.ok(battle.history.some(entry=>entry.type==='responded' && entry.ids?.[0]==='a' && entry.cardIds?.includes(sha.id)));
  assert.equal(battle.discard.filter(card=>card.id===sha.id).length,1);
});

test('一名蜀将的协助响应被取消后，激将继续询问后续蜀将', () => {
  const { battle, mode, give }=setup(['standard-liubei','frontier-captain','standard-zhangfei','standard-guanyu']);
  const first=give('c','standard-sha'); const second=give('d','standard-sha');
  const cancel = { id:'test-cancel-helper', label:'测试', hooks:[{on:'respond' as const,timing:'before' as const,scope:'global' as const,
    when:(event: {type:string;playerId?:string})=>event.type==='respond' && event.playerId==='c', run:()=>({cancel:true})}] };
  const local={...registry,skills:new Map([...registry.skills,[cancel.id,cancel]])};
  battle.seats[0].skills.push({id:cancel.id,source:{kind:'mode',id:'test'}});
  const act=(id:string,action:object)=>applyAction(battle,mode,local,id,{turn:battle.turn,...action});
  const answer=(selection:string,extra:object={})=>{const choice=waitingChoice(battle)!.choice; act(choice.playerId,{type:'choose',choiceId:choice.id,selection,...extra});};
  act('a',{type:'use-skill',skillId:'standard-jijiang',targetId:'b'});
  assert.equal(waitingChoice(battle)!.choice.playerId,'c'); answer('card',{cardId:first.id});
  assert.equal(waitingChoice(battle)!.choice.playerId,'d'); answer('card',{cardId:second.id});
  assert.equal(waitingChoice(battle)!.choice.playerId,'b'); answer('pass');
  assert.equal(battle.seats[1].hp,3); assert.ok(battle.discard.some(card=>card.id===first.id)); assert.ok(battle.discard.some(card=>card.id===second.id));
});

import { JSDOM } from 'jsdom';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { GameRoomProps } from '../packages/protocol/index.ts';

test('客户端可选择红色装备发动武圣响应', async () => {
  const { battle, act, give }=setup(['frontier-captain','standard-guanyu']);
  const trick=give('a','standard-nanman'), equipment=give('b','standard-bagua','heart');
  moveCard(battle,equipment.id,{kind:'equipment',playerId:'b',slot:'armor'});
  act('a',{type:'play-card',cardId:trick.id,targetIds:['b','c','d']});
  const view=rules.view(battle as unknown as Json,'b') as unknown as BattleView;
  const dom=new JSDOM('<main></main><div id="layer"></div>',{url:'http://localhost/'}); const win=dom.window;
  const old={document:globalThis.document,window:globalThis.window,HTMLButtonElement:globalThis.HTMLButtonElement,
    requestAnimationFrame:globalThis.requestAnimationFrame,matchMedia:globalThis.matchMedia,getComputedStyle:globalThis.getComputedStyle};
  globalThis.document=win.document; globalThis.window=win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement=win.HTMLButtonElement;
  globalThis.requestAnimationFrame=(()=>0) as typeof requestAnimationFrame; globalThis.matchMedia=(()=>({matches:true})) as unknown as typeof matchMedia;
  globalThis.getComputedStyle=win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions:Json[]=[];
  const props={player:{id:'b',nickname:'b'},connected:true,message:'',asset:()=>'/asset.png',
    room:{phase:'playing',matchId:'one',modeId:'duel',name:'测试',hostId:'a'},game:{modes:[{id:'duel',label:'测试'}]},
    controls:{play:async(action:Json)=>{actions.push(action);return true;}}} as unknown as GameRoomProps;
  try {
    const table=createBattleTable({get:()=>({bgm:50,effects:50}),set:()=>{}},win.document.querySelector<HTMLElement>('#layer')!).render(props,view);
    win.document.querySelector('main')!.append(table);
    const button=(text:string)=>[...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el=>el.textContent===text)!;
    const slot=table.querySelector<HTMLElement>(`.duel-own-equipment [data-card-id="${equipment.id}"]`)!;
    assert.equal(slot.classList.contains('selectable'),false); button('武圣').click();
    assert.equal(slot.classList.contains('selectable'),true); slot.click(); assert.equal(slot.getAttribute('aria-pressed'),'true');
    const confirm=button('确认以1张牌出杀'); assert.equal(confirm.disabled,false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions[0],{type:'choose',turn:1,choiceId:view.choice!.own!.id,selection:'conversion',skillId:'standard-wusheng',materialIds:[equipment.id]});
  } finally {
    globalThis.document=old.document; globalThis.window=old.window; globalThis.HTMLButtonElement=old.HTMLButtonElement;
    globalThis.requestAnimationFrame=old.requestAnimationFrame; globalThis.matchMedia=old.matchMedia; globalThis.getComputedStyle=old.getComputedStyle; win.close();
  }
});

test('客户端仁德可以同时选择多张手牌并指定受赠角色', async () => {
  const {battle,give}=setup(['standard-liubei','frontier-captain']);
  const one=give('a','standard-tao'), two=give('a','standard-shan');
  const view=rules.view(battle as unknown as Json,'a') as unknown as BattleView;
  const dom=new JSDOM('<main></main><div id="layer"></div>',{url:'http://localhost/'}); const win=dom.window;
  const old={document:globalThis.document,window:globalThis.window,HTMLButtonElement:globalThis.HTMLButtonElement,
    requestAnimationFrame:globalThis.requestAnimationFrame,matchMedia:globalThis.matchMedia,getComputedStyle:globalThis.getComputedStyle};
  globalThis.document=win.document; globalThis.window=win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement=win.HTMLButtonElement;
  globalThis.requestAnimationFrame=(()=>0) as typeof requestAnimationFrame; globalThis.matchMedia=(()=>({matches:true})) as unknown as typeof matchMedia;
  globalThis.getComputedStyle=win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions:Json[]=[];
  const props={player:{id:'a',nickname:'a'},connected:true,message:'',asset:()=>'/asset.png',
    room:{phase:'playing',matchId:'one',modeId:'duel',name:'测试',hostId:'a'},game:{modes:[{id:'duel',label:'测试'}]},
    controls:{play:async(action:Json)=>{actions.push(action);return true;}}} as unknown as GameRoomProps;
  try {
    const table=createBattleTable({get:()=>({bgm:50,effects:50}),set:()=>{}},win.document.querySelector<HTMLElement>('#layer')!).render(props,view);
    win.document.querySelector('main')!.append(table);
    const button=(text:string)=>[...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el=>el.textContent===text)!;
    button('仁德').click(); table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${one.id}"]`)!.click();
    table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${two.id}"]`)!.click();
    table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="b"] .duel-target')!.click();
    const confirm=button('确认发动'); assert.equal(confirm.disabled,false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions[0],{type:'use-skill',turn:1,skillId:'standard-rende',materialIds:[one.id,two.id],targetIds:['b']});
  } finally {
    globalThis.document=old.document; globalThis.window=old.window; globalThis.HTMLButtonElement=old.HTMLButtonElement;
    globalThis.requestAnimationFrame=old.requestAnimationFrame; globalThis.matchMedia=old.matchMedia; globalThis.getComputedStyle=old.getComputedStyle; win.close();
  }
});

test('借刀杀人中主公可以激将出杀，全部蜀将拒绝时交出武器', () => {
  for(const help of [true,false]) {
    const {battle,mode,answer,give}=setup(['standard-liubei','frontier-captain','standard-zhangfei']);
    const weapon=give('a','standard-qinggang'); moveCard(battle,weapon.id,{kind:'equipment',playerId:'a',slot:'weapon'});
    const sha=give('c','standard-sha');
    enqueueEvents(battle,[{type:'force-attack',sourceId:'b',actorId:'a',targetId:'b'}]); drain(battle,mode,registry);
    assert.equal(waitingChoice(battle)!.choice.playerId,'a'); answer('pass'); answer('accept');
    assert.equal(waitingChoice(battle)!.choice.playerId,'c'); answer(help?'card':'pass',help?{cardId:sha.id}:{});
    if(help) {
      assert.equal(waitingChoice(battle)!.choice.playerId,'b'); answer('pass');
      assert.equal(battle.seats[1].hp,3); assert.equal(battle.impact?.sourceId,'a');
      assert.equal(battle.seats[0].equipment.weapon?.id,weapon.id);
    } else { assert.ok(has(battle,1,weapon.id)); assert.equal(battle.seats[1].hp,4); }
  }
});

test('青龙追击时主公可以激将且追击不消耗额外出杀次数', () => {
  const {battle,mode,answer,give}=setup(['standard-liubei','frontier-captain','standard-zhangfei']);
  const sha=give('c','standard-sha'); battle.usage.attack=1;
  enqueueEvents(battle,[{type:'choose-followup-attack',sourceId:'a',targetId:'b'}]); drain(battle,mode,registry);
  assert.equal(waitingChoice(battle)!.choice.playerId,'a'); answer('pass'); answer('accept');
  assert.equal(waitingChoice(battle)!.choice.playerId,'c'); answer('card',{cardId:sha.id});
  assert.equal(waitingChoice(battle)!.choice.playerId,'b'); answer('pass');
  assert.equal(battle.seats[1].hp,3); assert.equal(battle.impact?.sourceId,'a'); assert.equal(battle.usage.attack,1);
});
