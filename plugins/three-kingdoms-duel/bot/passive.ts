import type { Json } from '../../../packages/protocol/index.ts';
import type { BattleView } from '../model.ts';

/** Choose only required actions, using the same private view provided to a player. */
export function passiveAction(view: Json, playerId: string): Json | null {
  const battle = view as unknown as BattleView;
  if (battle.result || battle.cardPresentation || (battle.judgmentPresentation && ['enter', 'reveal', 'depart'].includes(battle.judgmentPresentation.stage))) return null;
  if (battle.heroSelection) {
    if (battle.heroSelection.playerId !== playerId) return null;
    const hero = battle.heroSelection.options[0];
    if (!hero) throw new Error('机器人没有可选择的武将');
    return { type: 'choose-hero', turn: battle.turn, heroId: hero.id };
  }
  if (battle.choice) {
    const choice = battle.choice.own;
    if (!choice) return null;
    if (choice.canPass) return { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'pass' };
    if (battle.choice.kind === 'arrange-deck') return { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'arrange-deck', topIds: [...choice.cardIds], bottomIds: [] };
    if (battle.choice.kind === 'distribute-private') return { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'distribution', assignments: choice.cardIds.map(cardId => ({ cardId, playerId })) };
    if (battle.choice.kind === 'select-players') return { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'players', playerIds: (choice.playerIds ?? []).slice(0, choice.min ?? 1) };
    if (battle.choice.kind === 'discard') {
      if (choice.cardIds.length < (choice.count ?? 1)) throw new Error('机器人无法完成必选操作：discard');
      return { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'cards', cardIds: choice.cardIds.slice(0, choice.count ?? 1) };
    }
    const id = choice.options?.[0]?.id ?? choice.cardIds[0];
    if (!id) throw new Error('机器人无法完成必选操作：' + battle.choice.kind);
    return { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'card', cardId: id };
  }
  const seat = battle.seats.find(item => item.id === playerId);
  if (seat && !seat.eliminated && battle.activeId === playerId && battle.phase === 'play') {
    return { type: 'end-turn', turn: battle.turn };
  }
  return null;
}
