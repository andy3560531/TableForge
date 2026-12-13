import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players=['a','b','c','d'].map(id=>({id,nickname:id}));
function setup(heroes:string[]) {
  const mode={...duel,openingHand:0,firstTurnDraw:0,firstPlayer:()=> 'a',result:()=>null,pool:standardPool,
    setup(ps:typeof players){return ps.map((p,i)=>createSeat(p,registry.heroes.get(heroes[i]??'frontier-captain')!,p.id==='a'?'主公':'反贼'));}};
  const counts=Object.fromEntries(standardPool.entries.map(entry=>[entry.id,entry.defaultCount]));
  const battle=createBattle(mode,registry,players,{cardCounts:counts},31);
  const act=(id:string,action:object)=>applyAction(battle,mode,registry,id,{turn:battle.turn,...action});
  const answer=(selection:string,extra:object={})=>{const choice=waitingChoice(battle)!.choice;act(choice.playerId,{type:'choose',choiceId:choice.id,selection,...extra});};
  const give=(id:string,definition:string,suit?:'heart'|'diamond'|'spade'|'club')=>{const card=battle.deck.find(item=>item.definition===definition)!;
    assert.ok(card,definition);if(suit)card.suit=suit;return moveCard(battle,card.id,{kind:'hand',playerId:id});};
  const top=(suit:'heart'|'diamond'|'spade'|'club')=>{const card=battle.deck[0];assert.ok(card);card.suit=suit;return card;};
  const run=(event:Parameters<typeof enqueueEvents>[1][number])=>{enqueueEvents(battle,[event]);drain(battle,mode,registry);};
  return {battle,mode,act,answer,give,top,run};
}

test('夏侯惇、许褚、张辽已注册为标准魏势力武将',()=>{
  for(const [id,skill] of [['xiahoudun','ganglie'],['xuzhu','luoyi'],['zhangliao','tuxi']] as const){
    const hero=registry.heroes.get('standard-'+id)!;assert.equal(hero.faction,'wei');assert.equal(hero.maxHp,4);
    assert.deepEqual(hero.defaultSkillIds,['standard-'+skill]);
  }
});

test('刚烈红桃无后续效果；非红桃时伤害来源可弃置两张手牌',()=>{
  const heart=setup(['frontier-captain','standard-xiahoudun']);heart.top('heart');
  heart.run({type:'damage',sourceId:'a',targetId:'b',amount:1,label:'伤害'});
  assert.equal(waitingChoice(heart.battle)!.choice.playerId,'b');heart.answer('accept');
  assert.equal(heart.battle.seats[0].hp,4);assert.equal(waitingChoice(heart.battle),null);
  const s=setup(['frontier-captain','standard-xiahoudun']);
  const one=s.give('a','standard-sha'),two=s.give('a','standard-tao'),weapon=s.give('a','standard-qinggang');
  moveCard(s.battle,weapon.id,{kind:'equipment',playerId:'a',slot:'weapon'});s.top('club');
  s.run({type:'damage',sourceId:'a',targetId:'b',amount:1,label:'伤害'});s.answer('accept');
  const choice=waitingChoice(s.battle)!.choice;assert.equal(choice.playerId,'a');assert.equal(choice.kind,'discard');
  assert.equal(choice.count,2);assert.ok(!choice.cardIds.includes(weapon.id));
  for(const ids of [[one.id],[one.id,one.id],[one.id,weapon.id]])
    assert.throws(()=>s.act('a',{type:'choose',choiceId:choice.id,selection:'cards',cardIds:ids}));
  s.answer('cards',{cardIds:[one.id,two.id]});assert.equal(s.battle.seats[0].hp,4);
  assert.ok([one.id,two.id].every(id=>s.battle.discard.some(card=>card.id===id)));assert.equal(s.battle.seats[0].equipment.weapon?.id,weapon.id);
});

test('刚烈可选择承受伤害，手牌不足两张时自动承受且没有造成伤害的实体牌',()=>{
  for(const enough of [false,true]){
    const {battle,answer,give,top,run}=setup(['standard-caocao','standard-xiahoudun']);
    if(enough){give('a','standard-sha');give('a','standard-shan');}top('spade');
    run({type:'damage',sourceId:'a',targetId:'b',amount:1,label:'伤害'});answer('accept');
    if(enough){assert.equal(waitingChoice(battle)!.choice.playerId,'a');answer('pass');}
    assert.equal(battle.seats[0].hp,3);assert.equal(battle.impact?.sourceId,'b');
    assert.equal(waitingChoice(battle),null); // 奸雄不能获得凭空生成的刚烈牌
  }
});

test('刚烈面对无来源伤害仍可判定，但不会伤害其他角色',()=>{
  const {battle,answer,top,run}=setup(['frontier-captain','standard-xiahoudun']);top('club');
  run({type:'damage',targetId:'b',amount:1,label:'闪电',nature:'thunder'});answer('accept');
  assert.equal(battle.seats[1].hp,3);assert.equal(battle.seats[0].hp,4);
  assert.ok(battle.history.some(entry=>entry.type==='judgment-revealed'));assert.equal(waitingChoice(battle),null);
});

test('鬼才能改变刚烈的判定结果',()=>{
  const {battle,answer,give,top,run}=setup(['frontier-captain','standard-xiahoudun','standard-simayi']);
  const replacement=give('c','standard-tao','club');top('heart');
  run({type:'damage',sourceId:'a',targetId:'b',amount:1,label:'伤害'});answer('accept');
  assert.equal(waitingChoice(battle)!.choice.playerId,'c');answer('card',{cardId:replacement.id});
  assert.equal(battle.seats[0].hp,3);assert.equal(battle.impact?.sourceId,'b');
});

test('裸衣在摸牌阶段少摸一张，并令使用杀造成的实际伤害加一',()=>{
  const {battle,answer,give,run}=setup(['standard-xuzhu']);battle.phase='draw';
  const before=battle.seats[0].hand.length;run({type:'phase-draw',targetId:'a',amount:2});
  assert.equal(waitingChoice(battle)!.choice.kind,'trigger');answer('accept');assert.equal(battle.seats[0].hand.length-before,1);
  assert.equal(battle.skillVoices?.filter(voice=>voice.skillId==='standard-luoyi').length,1);
  const sha=give('a','standard-sha');battle.phase='play';
  applyAction(battle,duel,registry,'a',{type:'play-card',turn:battle.turn,cardId:sha.id,targetId:'b'});
  answer('pass');assert.equal(battle.seats[1].hp,2);assert.equal(battle.impact?.amount,2);
  assert.equal(battle.skillVoices?.filter(voice=>voice.skillId==='standard-luoyi').length,1);
});

test('裸衣只增加逻辑杀或决斗的伤害，支持丈八蛇矛的实体材料',()=>{
  const {battle,mode,answer,give,run,act}=setup(['standard-xuzhu']);battle.phase='draw';
  run({type:'phase-draw',targetId:'a',amount:1});answer('accept');
  const weapon=give('a','standard-zhangba');moveCard(battle,weapon.id,{kind:'equipment',playerId:'a',slot:'weapon'});
  const first=give('a','standard-tao'),second=give('a','standard-shan');battle.phase='play';
  act('a',{type:'use-skill',skillId:'standard-zhangba',materialIds:[first.id,second.id],targetId:'b'});answer('pass');
  assert.equal(battle.seats[1].hp,2);assert.ok([first.id,second.id].every(id=>battle.discard.some(card=>card.id===id)));
  enqueueEvents(battle,[{type:'damage',sourceId:'a',targetId:'c',amount:1,label:'杀'}]);drain(battle,mode,registry);
  assert.equal(battle.seats[2].hp,3); // 标签相同的无牌技能伤害不属于逻辑杀
});

test('裸衣对决斗中许褚作为伤害来源的伤害加一，不依赖决斗的实体牌',()=>{
  const own=setup(['standard-xuzhu']);own.battle.phase='draw';own.run({type:'phase-draw',targetId:'a',amount:1});own.answer('accept');
  const duelCard=own.give('a','standard-juedou');own.battle.phase='play';own.act('a',{type:'play-card',cardId:duelCard.id,targetId:'b'});
  assert.equal(own.battle.seats[1].hp,2);assert.equal(own.battle.impact?.sourceId,'a');
  const reverse=setup(['standard-xuzhu']);reverse.battle.phase='draw';reverse.run({type:'phase-draw',targetId:'a',amount:1});reverse.answer('accept');
  const sha=reverse.give('a','standard-sha');reverse.battle.phase='play';reverse.run({type:'duel',sourceId:'b',targetId:'a'});
  reverse.answer('card',{cardId:sha.id});assert.equal(reverse.battle.seats[1].hp,2);assert.equal(reverse.battle.impact?.sourceId,'a');
});

test('裸衣可放弃，摸牌数为零时不能发动；标记到下一回合清除',()=>{
  const no=setup(['standard-xuzhu']);no.battle.phase='draw';no.run({type:'phase-draw',targetId:'a',amount:0});assert.equal(waitingChoice(no.battle),null);
  no.run({type:'phase-draw',targetId:'a',amount:2});no.answer('pass');assert.equal(no.battle.seats[0].hand.length,2);
  const s=setup(['standard-xuzhu']);s.battle.phase='draw';s.run({type:'phase-draw',targetId:'a',amount:1});s.answer('accept');
  assert.equal(s.battle.usage['turn-mark:a:standard-luoyi'],1);s.battle.phase='play';s.act('a',{type:'end-turn'});
  assert.equal(s.battle.turn,2);assert.equal(s.battle.usage['turn-mark:a:standard-luoyi'],undefined);
  s.run({type:'damage',sourceId:'a',targetId:'c',amount:1,label:'杀',originCard:{definitionId:'standard-sha',playerId:'a'}});
  assert.equal(s.battle.seats[2].hp,3);
});

test('裸衣的伤害加成在结束阶段开始时失效',()=>{
  const {battle,answer,run}=setup(['standard-xuzhu']);battle.phase='draw';
  run({type:'phase-draw',targetId:'a',amount:1});answer('accept');battle.phase='end';
  run({type:'damage',sourceId:'a',targetId:'b',amount:1,label:'杀',originCard:{definitionId:'standard-sha',playerId:'a'}});
  assert.equal(battle.seats[1].hp,3);
});

test('突袭选择一至两名有手牌的其他角色，按座次各获得一张且不摸牌',()=>{
  const {battle,mode,act,answer,give,run}=setup(['standard-zhangliao']);
  const b=give('b','standard-tao'),c=give('c','standard-sha');battle.phase='draw';const deck=battle.deck.length;
  run({type:'phase-draw',targetId:'a',amount:2});const choice=waitingChoice(battle)!.choice;
  assert.equal(choice.kind,'select-players');assert.deepEqual(choice.playerIds,['b','c']);
  assert.throws(()=>act('a',{type:'choose',choiceId:choice.id,selection:'players',playerIds:[]}));
  assert.throws(()=>act('a',{type:'choose',choiceId:choice.id,selection:'players',playerIds:['b','b']}));
  assert.throws(()=>act('a',{type:'choose',choiceId:choice.id,selection:'players',playerIds:['a']}));
  answer('players',{playerIds:['c','b']});let cardChoice=waitingChoice(battle)!;
  assert.equal(cardChoice.resume.kind,'zone-card');assert.equal(cardChoice.resume.targetId,'b');
  const own=rules.view(battle as unknown as Json,'a') as unknown as BattleView;
  assert.equal(own.zoneCards?.[0].zone,'hand');assert.equal(own.zoneCards?.[0].card,undefined);
  answer('card',{cardId:cardChoice.choice.cardIds[0]});cardChoice=waitingChoice(battle)!;
  assert.equal(cardChoice.resume.kind,'zone-card');assert.equal(cardChoice.resume.targetId,'c');answer('card',{cardId:cardChoice.choice.cardIds[0]});
  assert.ok([b.id,c.id].every(id=>battle.seats[0].hand.some(card=>card.id===id)));assert.equal(battle.deck.length,deck);
  assert.ok(!battle.history.some(entry=>entry.type==='drew' && entry.ids?.[0]==='a'));assert.equal(waitingChoice(battle),null);
});

test('突袭可不发动而正常摸牌，无目标时不会提示；被动机器人默认放弃',()=>{
  const no=setup(['standard-zhangliao']);no.battle.phase='draw';no.run({type:'phase-draw',targetId:'a',amount:2});
  assert.equal(waitingChoice(no.battle),null);assert.equal(no.battle.seats[0].hand.length,2);
  const s=setup(['standard-zhangliao']);const card=s.give('b','standard-tao');s.battle.phase='draw';s.run({type:'phase-draw',targetId:'a',amount:2});
  const view=rules.view(s.battle as unknown as Json,'a');const action=passiveAction(view,'a') as Record<string,Json>;
  assert.equal(action.selection,'pass');s.answer('pass');assert.equal(s.battle.seats[0].hand.length,2);
  assert.ok(s.battle.seats[1].hand.some(item=>item.id===card.id));
});

test('突袭替代摸牌时不会再发动裸衣，放弃突袭则可选择裸衣',()=>{
  for(const useTuxi of [false,true]) {
    const {battle,answer,give,run}=setup(['standard-zhangliao']);
    battle.seats[0].skills.push({id:'standard-luoyi',source:{kind:'effect',id:'test'}});
    const card=give('b','standard-tao');battle.phase='draw';run({type:'phase-draw',targetId:'a',amount:2});
    assert.equal(waitingChoice(battle)!.choice.kind,'select-players');
    if(useTuxi) {
      answer('players',{playerIds:['b']});answer('card',{cardId:waitingChoice(battle)!.choice.cardIds[0]});
      assert.ok(battle.seats[0].hand.some(item=>item.id===card.id));
      assert.equal(battle.usage['turn-mark:a:standard-luoyi'],undefined);assert.equal(waitingChoice(battle),null);
    } else {
      answer('pass');assert.equal(waitingChoice(battle)!.choice.kind,'trigger');answer('accept');
      assert.equal(battle.seats[0].hand.length,1);assert.equal(battle.usage['turn-mark:a:standard-luoyi'],1);
    }
  }
});

import { JSDOM } from 'jsdom';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { GameRoomProps } from '../packages/protocol/index.ts';

test('客户端突袭可点击两名目标并确认选择',async()=>{
  const {battle,give,run}=setup(['standard-zhangliao']);give('b','standard-tao');give('c','standard-sha');battle.phase='draw';
  run({type:'phase-draw',targetId:'a',amount:2});const view=rules.view(battle as unknown as Json,'a') as unknown as BattleView;
  const dom=new JSDOM('<main></main><div id="layer"></div>',{url:'http://localhost/'}),win=dom.window;
  const old={document:globalThis.document,window:globalThis.window,HTMLButtonElement:globalThis.HTMLButtonElement,
    requestAnimationFrame:globalThis.requestAnimationFrame,matchMedia:globalThis.matchMedia,getComputedStyle:globalThis.getComputedStyle};
  globalThis.document=win.document;globalThis.window=win as unknown as Window & typeof globalThis;globalThis.HTMLButtonElement=win.HTMLButtonElement;
  globalThis.requestAnimationFrame=(()=>0) as typeof requestAnimationFrame;globalThis.matchMedia=(()=>({matches:true})) as unknown as typeof matchMedia;
  globalThis.getComputedStyle=win.getComputedStyle.bind(win) as typeof getComputedStyle;const actions:Json[]=[];
  const props={player:{id:'a',nickname:'a'},connected:true,message:'',asset:()=>'/asset.png',
    room:{phase:'playing',matchId:'one',modeId:'duel',name:'测试',hostId:'a'},game:{modes:[{id:'duel',label:'测试'}]},
    controls:{play:async(action:Json)=>{actions.push(action);return true;}}} as unknown as GameRoomProps;
  try{
    const table=createBattleTable({get:()=>({bgm:50,effects:50}),set:()=>{}},win.document.querySelector<HTMLElement>('#layer')!).render(props,view);
    win.document.querySelector('main')!.append(table);
    const b=table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="b"] .duel-target')!;
    const c=table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="c"] .duel-target')!;
    const confirm=[...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el=>el.textContent==='确认目标')!;
    assert.equal(confirm.disabled,true);assert.equal(b.disabled,false);b.click();c.click();assert.equal(confirm.disabled,false);confirm.click();await Promise.resolve();
    assert.deepEqual(actions[0],{type:'choose',turn:1,choiceId:view.choice!.own!.id,selection:'players',playerIds:['b','c']});
  }finally{globalThis.document=old.document;globalThis.window=old.window;globalThis.HTMLButtonElement=old.HTMLButtonElement;
    globalThis.requestAnimationFrame=old.requestAnimationFrame;globalThis.matchMedia=old.matchMedia;globalThis.getComputedStyle=old.getComputedStyle;win.close();}
});
