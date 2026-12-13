import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceJudgmentStage, pendingJudgmentStage } from '../plugins/three-kingdoms-duel/engine/judgment-presentation.ts';
import { cardOptions } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players=['a','b','c','d'].map(id=>({id,nickname:id}));
function setup(heroes: string[], present=false, lord='a') {
  const mode={...duel,openingHand:0,firstTurnDraw:0,firstPlayer:()=> 'a',result:()=>null,pool:standardPool,
    setup(ps:typeof players){return ps.map((p,i)=>createSeat(p,registry.heroes.get(heroes[i]??'frontier-captain')!,p.id===lord?'主公':'反贼'));}};
  const counts=Object.fromEntries(standardPool.entries.map(entry=>[entry.id,entry.defaultCount]));
  const battle=createBattle(mode,registry,players,{cardCounts:counts},17,present);
  const act=(id:string,action:object)=>applyAction(battle,mode,registry,id,{turn:battle.turn,...action});
  const answer=(selection:string,extra:object={})=>{const choice=waitingChoice(battle)!.choice;
    act(choice.playerId,{type:'choose',choiceId:choice.id,selection,...extra});};
  const give=(playerId:string,definition:string,suit?:'heart'|'diamond'|'spade'|'club')=>{
    const card=battle.deck.find(item=>item.definition===definition)!;assert.ok(card,definition);
    if(suit)card.suit=suit;return moveCard(battle,card.id,{kind:'hand',playerId});};
  const top=(suit:'heart'|'diamond'|'spade'|'club')=>{const card=battle.deck[0];assert.ok(card);card.suit=suit;return card;};
  const tick=()=>{const pending=pendingJudgmentStage(battle);assert.ok(pending);advanceJudgmentStage(battle,pending.key);drain(battle,mode,registry);};
  return {battle,mode,act,answer,give,top,tick};
}

test('赵云、马超、司马懿的势力、体力和技能已注册',()=>{
  for(const [id,faction,hp,skills] of [
    ['zhaoyun','shu',4,['longdan']],['machao','shu',4,['mashu','tieji']],['simayi','wei',3,['fankui','guicai']],
  ] as const) {const hero=registry.heroes.get('standard-'+id)!;assert.equal(hero.faction,faction);assert.equal(hero.maxHp,hp);
    assert.deepEqual(hero.defaultSkillIds,skills.map(id=>'standard-'+id));}
});

test('龙胆将闪当杀使用，伤害来源及奸雄获得的实体牌正确',()=>{
  const {battle,act,answer,give}=setup(['standard-zhaoyun','standard-caocao']);
  const shan=give('a','standard-shan','heart');
  act('a',{type:'use-skill',skillId:'standard-longdan',materialIds:[shan.id],targetId:'b'});
  assert.equal(waitingChoice(battle)!.choice.playerId,'b');answer('pass');
  assert.equal(battle.seats[1].hp,3);assert.equal(battle.impact?.sourceId,'a');
  assert.equal(waitingChoice(battle)!.choice.kind,'trigger');answer('accept');
  assert.ok(battle.seats[1].hand.some(card=>card.id===shan.id));assert.equal(battle.processing.length,0);
});

test('龙胆将杀当闪，完整抵消增加过伤害的杀和万箭齐发',()=>{
  for(const mass of [false,true]) {
    const {battle,mode,answer,give}=setup(['frontier-captain','standard-zhaoyun']);
    const sha=give('b','standard-sha');
    enqueueEvents(battle,[mass?{type:'respond-or-damage',sourceId:'a',targetId:'b',amount:1,label:'万箭齐发',window:'attack'}:
      {type:'attack',sourceId:'a',targetId:'b',amount:2,label:'杀'}]);drain(battle,mode,registry);
    const choice=waitingChoice(battle)!.choice;assert.equal(choice.playerId,'b');
    assert.ok(choice.conversions?.some(item=>item.skillId==='standard-longdan' && item.definitionId==='standard-shan'));
    answer('conversion',{skillId:'standard-longdan',materialIds:[sha.id]});
    assert.equal(battle.seats[1].hp,4);assert.ok(battle.discard.some(card=>card.id===sha.id));
  }
});

test('龙胆将闪当杀响应南蛮，并可替蜀主公响应激将',()=>{
  for(const assist of [false,true]) {
    const {battle,mode,answer,give}=setup(assist?['standard-liubei','frontier-captain','standard-zhaoyun']:
      ['frontier-captain','standard-zhaoyun']);
    const owner=assist?'c':'b';const shan=give(owner,'standard-shan');
    enqueueEvents(battle,[{type:'respond-or-damage',sourceId:'b',targetId:assist?'a':'b',amount:1,label:'南蛮入侵',window:'sha'}]);drain(battle,mode,registry);
    if(assist){answer('pass');answer('accept');}
    assert.equal(waitingChoice(battle)!.choice.playerId,owner);
    answer('conversion',{skillId:'standard-longdan',materialIds:[shan.id]});
    assert.equal(battle.seats[assist?0:1].hp,4);assert.ok(battle.discard.some(card=>card.id===shan.id));
  }
});

test('马术缩短所有距离，并与坐骑距离修正叠加',()=>{
  const {battle,give}=setup(['standard-machao']);
  const sha=registry.cards.get('standard-sha')!;
  assert.ok(cardOptions(battle,registry,battle.seats[0],sha)!.ids.includes('c'));
  const armor=give('c','standard-dilu');moveCard(battle,armor.id,{kind:'equipment',playerId:'c',slot:'accessory1'});
  assert.ok(!cardOptions(battle,registry,battle.seats[0],sha)!.ids.includes('c'));
  const horse=give('a','standard-chitu');moveCard(battle,horse.id,{kind:'equipment',playerId:'a',slot:'accessory2'});
  assert.ok(cardOptions(battle,registry,battle.seats[0],sha)!.ids.includes('c'));
});

test('铁骑红色判定令该目标不能打闪、龙胆或八卦，但不无视仁王盾',()=>{
  for(const renwang of [false,true]) {
    const {battle,act,answer,give,top}=setup(['standard-machao','standard-zhaoyun']);
    const sha=give('a','standard-sha',renwang?'spade':'heart');give('b','standard-sha');give('b','standard-shan');
    const armor=give('b',renwang?'standard-renwang':'standard-bagua');moveCard(battle,armor.id,{kind:'equipment',playerId:'b',slot:'armor'});
    top('heart');act('a',{type:'play-card',cardId:sha.id,targetId:'b'});
    assert.equal(waitingChoice(battle)!.choice.playerId,'a');assert.equal(waitingChoice(battle)!.choice.kind,'trigger');answer('accept');
    assert.equal(waitingChoice(battle),null);assert.equal(battle.seats[1].hp,renwang?4:3);
    assert.equal(battle.seats[1].hand.length,2);
  }
});

test('铁骑黑色判定或放弃时，目标仍可正常响应',()=>{
  for(const activate of [true,false]) {
    const {battle,act,answer,give,top}=setup(['standard-machao','standard-zhaoyun']);
    const sha=give('a','standard-sha');const shan=give('b','standard-shan');top('club');
    act('a',{type:'play-card',cardId:sha.id,targetId:'b'});answer(activate?'accept':'pass');
    assert.equal(waitingChoice(battle)!.choice.playerId,'b');answer('card',{cardId:shan.id});assert.equal(battle.seats[1].hp,4);
  }
});

test('铁骑与方天画戟逐目标独立判定',()=>{
  const {battle,act,answer,give}=setup(['standard-machao']);
  const weapon=give('a','standard-fangtian');moveCard(battle,weapon.id,{kind:'equipment',playerId:'a',slot:'weapon'});
  const sha=give('a','standard-sha');const dodge=give('c','standard-shan');
  battle.deck[0].suit='heart';battle.deck[1].suit='club';
  act('a',{type:'play-card',cardId:sha.id,targetIds:['b','c']});answer('accept');
  assert.equal(battle.seats[1].hp,3);assert.equal(waitingChoice(battle)!.choice.playerId,'a');answer('accept');
  assert.equal(waitingChoice(battle)!.choice.playerId,'c');answer('card',{cardId:dodge.id});assert.equal(battle.seats[2].hp,4);
});

test('反馈只针对伤害来源，允许取得其手牌或装备并保护手牌隐私',()=>{
  const {battle,mode,answer,give}=setup(['frontier-captain','standard-simayi']);
  const hidden=give('a','standard-tao');const weapon=give('a','standard-qinggang');moveCard(battle,weapon.id,{kind:'equipment',playerId:'a',slot:'weapon'});
  enqueueEvents(battle,[{type:'damage',sourceId:'a',targetId:'b',amount:1,label:'伤害'}]);drain(battle,mode,registry);
  assert.equal(waitingChoice(battle)!.choice.kind,'trigger');answer('accept');
  const choice=waitingChoice(battle)!.choice;assert.equal(choice.kind,'zone-card');assert.equal(choice.playerId,'b');
  const frame=waitingChoice(battle)!;assert.equal(frame.resume.kind,'zone-card');
  const option=Object.entries(frame.resume.cards).find(([,id])=>id===hidden.id)![0];
  const view=rules.view(battle as unknown as Json,'b') as unknown as BattleView;
  assert.ok(view.zoneCards?.some(card=>card.optionId===option && card.zone==='hand' && !card.card));
  answer('card',{cardId:option});assert.ok(battle.seats[1].hand.some(card=>card.id===hidden.id));
  const outsider=rules.view(battle as unknown as Json,'d') as unknown as BattleView;
  assert.ok(!outsider.log.some(line=>line.includes('」桃')));
  assert.equal(battle.seats[0].equipment.weapon?.id,weapon.id);
});

test('无伤害来源时不触发反馈；伤害来源为自己时只能获得装备',()=>{
  const first=setup(['standard-simayi']);
  enqueueEvents(first.battle,[{type:'damage',targetId:'a',amount:1,label:'闪电'}]);drain(first.battle,first.mode,registry);
  assert.equal(waitingChoice(first.battle),null);
  const self=setup(['standard-simayi']);const hand=self.give('a','standard-tao');const weapon=self.give('a','standard-qinggang');
  moveCard(self.battle,weapon.id,{kind:'equipment',playerId:'a',slot:'weapon'});
  enqueueEvents(self.battle,[{type:'damage',sourceId:'a',targetId:'a',amount:1,label:'自伤'}]);drain(self.battle,self.mode,registry);
  self.answer('accept');const choice=waitingChoice(self.battle)!;assert.equal(choice.resume.kind,'zone-card');
  assert.deepEqual(Object.values(choice.resume.cards),[weapon.id]);self.answer('card',{cardId:choice.choice.cardIds[0]});
  assert.ok(self.battle.seats[0].hand.some(card=>card.id===hand.id));assert.ok(self.battle.seats[0].hand.some(card=>card.id===weapon.id));
});

test('鬼才将黑色乐不思蜀判定改为红桃，保留响应事件并清理两张判定牌',()=>{
  const {battle,mode,answer,give,top}=setup(['standard-simayi']);
  const replacement=give('a','standard-tao','heart');const delayed=give('b','standard-lebu');
  moveCard(battle,delayed.id,{kind:'judgment',playerId:'b',ruleId:'standard-lebu'});
  const original=top('spade');
  enqueueEvents(battle,[{type:'judge',targetId:'b',ruleId:'standard-lebu',delayedCardId:delayed.id}]);drain(battle,mode,registry);
  assert.equal(waitingChoice(battle)!.choice.playerId,'a');assert.ok(waitingChoice(battle)!.choice.cardIds.includes(replacement.id));
  answer('card',{cardId:replacement.id});
  assert.ok(!battle.skipPhases.some(item=>item.playerId==='b' && item.phase==='play'));
  assert.ok([original.id,replacement.id,delayed.id].every(id=>battle.discard.some(card=>card.id===id)));
  assert.equal(battle.processing.length,0);
  assert.ok(battle.history.some(entry=>entry.type==='responded' && entry.ids?.[0]==='a' && entry.cardIds?.includes(replacement.id)));
  assert.ok(battle.history.some(entry=>entry.type==='judgment-replaced' && entry.cardIds?.[1]===replacement.id));
});

test('鬼才可放弃且不能用其他角色的牌改判，多个鬼才按座次依次改判',()=>{
  const {battle,mode,answer,give,top}=setup(['standard-simayi','frontier-captain','standard-simayi']);
  const first=give('a','standard-tao','heart'),second=give('c','standard-shan','club');top('spade');
  enqueueEvents(battle,[{type:'judge',targetId:'b',ruleId:'standard-lebu'}]);drain(battle,mode,registry);
  const choice=waitingChoice(battle)!.choice;
  assert.throws(()=>applyAction(battle,mode,registry,'a',{type:'choose',turn:battle.turn,choiceId:choice.id,selection:'card',cardId:second.id}));
  answer('card',{cardId:first.id});assert.equal(waitingChoice(battle)!.choice.playerId,'c');answer('card',{cardId:second.id});
  assert.ok(battle.skipPhases.some(item=>item.playerId==='b' && item.phase==='play'));
  assert.ok([first.id,second.id].every(id=>battle.discard.some(card=>card.id===id)));
  const pass=setup(['standard-simayi']);const kept=pass.give('a','standard-tao');pass.top('spade');
  enqueueEvents(pass.battle,[{type:'judge',targetId:'b',ruleId:'standard-lebu'}]);drain(pass.battle,pass.mode,registry);pass.answer('pass');
  assert.ok(pass.battle.seats[0].hand.some(card=>card.id===kept.id));assert.ok(pass.battle.skipPhases.some(item=>item.playerId==='b'));
});

test('鬼才可以修改铁骑和八卦的判定结果',()=>{
  const tie=setup(['standard-machao','frontier-captain','standard-simayi']);
  const sha=tie.give('a','standard-sha');tie.give('b','standard-shan');const red=tie.give('c','standard-tao','heart');tie.top('spade');
  tie.act('a',{type:'play-card',cardId:sha.id,targetId:'b'});tie.answer('accept');assert.equal(waitingChoice(tie.battle)!.choice.playerId,'c');
  tie.answer('card',{cardId:red.id});assert.equal(tie.battle.seats[1].hp,3);assert.equal(waitingChoice(tie.battle),null);
  const bagua=setup(['frontier-captain','frontier-captain','standard-simayi']);
  const armor=bagua.give('b','standard-bagua');moveCard(bagua.battle,armor.id,{kind:'equipment',playerId:'b',slot:'armor'});
  const red2=bagua.give('c','standard-tao','heart');bagua.top('spade');
  enqueueEvents(bagua.battle,[{type:'attack',sourceId:'a',targetId:'b',amount:1,label:'杀'}]);drain(bagua.battle,bagua.mode,registry);
  assert.equal(waitingChoice(bagua.battle)!.choice.playerId,'b');bagua.answer('accept');
  assert.equal(waitingChoice(bagua.battle)!.choice.playerId,'c');bagua.answer('card',{cardId:red2.id});assert.equal(bagua.battle.seats[1].hp,4);
});

test('判定展示在鬼才改判后显示新牌面和结果，之后正常结束',()=>{
  const {battle,mode,answer,give,top,tick}=setup(['standard-simayi'],true);
  const replacement=give('a','standard-tao','heart');const delayed=give('b','standard-lebu');
  moveCard(battle,delayed.id,{kind:'judgment',playerId:'b',ruleId:'standard-lebu'});top('spade');
  enqueueEvents(battle,[{type:'judge',targetId:'b',ruleId:'standard-lebu',delayedCardId:delayed.id}]);drain(battle,mode,registry);
  tick();assert.equal(battle.judgmentPresentation?.stage,'reveal');tick();assert.equal(waitingChoice(battle)!.choice.playerId,'a');
  answer('card',{cardId:replacement.id});assert.equal(battle.judgmentPresentation?.stage,'reveal');
  assert.equal(battle.judgmentPresentation?.revealed?.id,replacement.id);assert.equal(battle.judgmentPresentation?.replacedBy,'a');
  assert.match(battle.judgmentPresentation?.resultText??'',/不跳过出牌阶段/);tick();assert.equal(battle.judgmentPresentation?.stage,'depart');
  tick();assert.equal(battle.judgmentPresentation,null);assert.equal(battle.processing.length,0);
});

test('鬼才能将闪电改成黑桃 2–9，伤害仍然没有来源且渠道是闪电',()=>{
  const {battle,mode,answer,give,top}=setup(['standard-simayi']);
  const replacement=give('a','standard-sha','spade');replacement.rank=5;
  const lightning=give('b','standard-shandian');moveCard(battle,lightning.id,{kind:'judgment',playerId:'b',ruleId:'standard-shandian'});
  top('heart');enqueueEvents(battle,[{type:'judge',targetId:'b',ruleId:'standard-shandian',delayedCardId:lightning.id}]);drain(battle,mode,registry);
  answer('card',{cardId:replacement.id});assert.equal(battle.seats[1].hp,1);assert.equal(battle.impact?.sourceId,null);
  assert.equal(battle.impact?.nature,'thunder');assert.ok(battle.discard.some(card=>card.id===lightning.id));
});

test('鬼才的打出被取消时，替换牌仍清理但原判定继续生效',()=>{
  const {battle,mode,give,top}=setup(['standard-simayi']);
  const card=give('a','standard-tao','heart');top('spade');
  const cancel={id:'cancel-rejudge',label:'取消改判',hooks:[{on:'respond' as const,timing:'before' as const,scope:'global' as const,
    when:(event:{type:string;continuation?:{kind:string}})=>event.type==='respond' && event.continuation?.kind==='judgment-replacement',run:()=>({cancel:true})}]};
  const local={...registry,skills:new Map([...registry.skills,[cancel.id,cancel]])};
  battle.seats[1].skills.push({id:cancel.id,source:{kind:'mode',id:'test'}});
  enqueueEvents(battle,[{type:'judge',targetId:'b',ruleId:'standard-lebu'}]);drain(battle,mode,local);
  const choice=waitingChoice(battle)!.choice;
  applyAction(battle,mode,local,'a',{type:'choose',turn:battle.turn,choiceId:choice.id,selection:'card',cardId:card.id});
  assert.ok(battle.skipPhases.some(item=>item.playerId==='b'));assert.ok(battle.discard.some(item=>item.id===card.id));
  assert.ok(!battle.history.some(entry=>entry.type==='judgment-replaced'));assert.equal(battle.processing.length,0);
});

import { JSDOM } from 'jsdom';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { GameRoomProps } from '../packages/protocol/index.ts';

async function checkChoiceUi(view:BattleView,playerId:string,check:(table:HTMLElement,actions:Json[])=>Promise<void>) {
  const dom=new JSDOM('<main></main><div id="layer"></div>',{url:'http://localhost/'}),win=dom.window;
  const old={document:globalThis.document,window:globalThis.window,HTMLButtonElement:globalThis.HTMLButtonElement,
    requestAnimationFrame:globalThis.requestAnimationFrame,matchMedia:globalThis.matchMedia,getComputedStyle:globalThis.getComputedStyle};
  globalThis.document=win.document;globalThis.window=win as unknown as Window & typeof globalThis;globalThis.HTMLButtonElement=win.HTMLButtonElement;
  globalThis.requestAnimationFrame=(()=>0) as typeof requestAnimationFrame;globalThis.matchMedia=(()=>({matches:true})) as unknown as typeof matchMedia;
  globalThis.getComputedStyle=win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions:Json[]=[];
  const props={player:{id:playerId,nickname:playerId},connected:true,message:'',asset:()=>'/asset.png',
    room:{phase:'playing',matchId:'one',modeId:'duel',name:'测试',hostId:'a'},game:{modes:[{id:'duel',label:'测试'}]},
    controls:{play:async(action:Json)=>{actions.push(action);return true;}}} as unknown as GameRoomProps;
  try {
    const table=createBattleTable({get:()=>({bgm:50,effects:50}),set:()=>{}},win.document.querySelector<HTMLElement>('#layer')!).render(props,view);
    win.document.querySelector('main')!.append(table);await check(table,actions);
  } finally {
    globalThis.document=old.document;globalThis.window=old.window;globalThis.HTMLButtonElement=old.HTMLButtonElement;
    globalThis.requestAnimationFrame=old.requestAnimationFrame;globalThis.matchMedia=old.matchMedia;globalThis.getComputedStyle=old.getComputedStyle;win.close();
  }
}

test('客户端龙胆响应显示出闪并可提交真实杀牌',async()=>{
  const {battle,mode,give}=setup(['frontier-captain','standard-zhaoyun']);const sha=give('b','standard-sha');
  enqueueEvents(battle,[{type:'attack',sourceId:'a',targetId:'b',amount:1,label:'杀'}]);drain(battle,mode,registry);
  const view=rules.view(battle as unknown as Json,'b') as unknown as BattleView;
  await checkChoiceUi(view,'b',async(table,actions)=>{
    const button=(text:string)=>[...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el=>el.textContent===text)!;
    button('龙胆').click();table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${sha.id}"]`)!.click();
    assert.equal(button('确认以1张牌出闪').disabled,false);button('确认以1张牌出闪').click();await Promise.resolve();
    assert.deepEqual(actions[0],{type:'choose',turn:1,choiceId:view.choice!.own!.id,selection:'conversion',skillId:'standard-longdan',materialIds:[sha.id]});
  });
});

test('客户端鬼才可直接选一张手牌改判，不需要先确认发动',async()=>{
  const {battle,mode,give,top}=setup(['standard-simayi']);const card=give('a','standard-tao','heart');top('spade');
  enqueueEvents(battle,[{type:'judge',targetId:'b',ruleId:'standard-lebu'}]);drain(battle,mode,registry);
  const view=rules.view(battle as unknown as Json,'a') as unknown as BattleView;
  await checkChoiceUi(view,'a',async(table,actions)=>{
    table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${card.id}"]`)!.click();
    const button=[...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el=>el.textContent==='确认响应')!;
    assert.equal(button.disabled,false);button.click();await Promise.resolve();
    assert.deepEqual(actions[0],{type:'choose',turn:1,choiceId:view.choice!.own!.id,selection:'card',cardId:card.id});
  });
});

test('势力改变后的赵云可以用龙胆为主公响应护驾',()=>{
  const {battle,mode,give}=setup(['standard-caocao','frontier-captain','standard-zhaoyun']);
  const heroes=new Map(registry.heroes);heroes.set('standard-zhaoyun',{...heroes.get('standard-zhaoyun')!,faction:'wei'});
  const local={...registry,heroes};const sha=give('c','standard-sha');
  const answer=(selection:string,extra:object={})=>{const c=waitingChoice(battle)!.choice;
    applyAction(battle,mode,local,c.playerId,{type:'choose',turn:battle.turn,choiceId:c.id,selection,...extra});};
  enqueueEvents(battle,[{type:'attack',sourceId:'b',targetId:'a',amount:1,label:'杀'}]);drain(battle,mode,local);
  answer('pass');answer('accept');assert.equal(waitingChoice(battle)!.choice.playerId,'c');
  answer('conversion',{skillId:'standard-longdan',materialIds:[sha.id]});
  assert.equal(battle.seats[0].hp,4);assert.ok(battle.discard.some(card=>card.id===sha.id));
});

test('鬼才可以改变护驾协助者的八卦判定',()=>{
  const {battle,mode,answer,give,top}=setup(['standard-caocao','frontier-captain','standard-caocao','standard-simayi']);
  const armor=give('c','standard-bagua');moveCard(battle,armor.id,{kind:'equipment',playerId:'c',slot:'armor'});
  const red=give('d','standard-tao','heart');top('club');
  enqueueEvents(battle,[{type:'attack',sourceId:'b',targetId:'a',amount:1,label:'杀'}]);drain(battle,mode,registry);
  answer('pass');answer('accept');assert.equal(waitingChoice(battle)!.choice.playerId,'c');answer('accept');
  assert.equal(waitingChoice(battle)!.choice.playerId,'d');answer('card',{cardId:red.id});
  assert.equal(battle.seats[0].hp,4);assert.ok(battle.discard.some(card=>card.id===red.id));
  assert.ok(battle.history.some(entry=>entry.type==='responded' && entry.ids?.[0]==='c'));
});
