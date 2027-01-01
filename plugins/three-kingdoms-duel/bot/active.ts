import type { Json } from '../../../packages/protocol/index.ts';
import type { BattleView } from '../model.ts';
import { registry } from '../registry.ts';
import { chooseChoice } from './choice.ts';
import { choosePlay } from './play.ts';

/** 机器人和真人共享同一玩家视角，由引擎负责规则及隐藏信息。 */
export function activeAction(view: Json, playerId: string): Json | null {
  const battle = view as unknown as BattleView;
  if (battle.result || battle.cardPresentation || (battle.judgmentPresentation && ['enter', 'reveal', 'depart'].includes(battle.judgmentPresentation.stage))) return null;
  if (battle.openingChoice) return battle.openingChoice === 'choose' ? { type:'opening-choice', turn:battle.turn, redraw:false } : null;
  if (battle.heroSelection) {
    if (battle.heroSelection.playerId !== playerId) return null;
    const score = (id: string) => {
      const hero = registry.heroes.get(id);
      const skills = hero?.defaultSkillIds ?? [];
      return (hero?.maxHp ?? 3) + skills.length * 0.15 + (skills.some(skill => ['standard-paoxiao', 'standard-longdan', 'standard-jizhi', 'standard-zhiheng'].includes(skill)) ? 0.7 : 0);
    };
    const hero = [...battle.heroSelection.options].sort((a, b) => score(b.id) - score(a.id))[0];
    return hero ? { type: 'choose-hero', turn: battle.turn, heroId: hero.id } : null;
  }
  if (battle.choice) return battle.choice.own ? chooseChoice(battle, playerId, battle.choice.own) : null;
  const seat = battle.seats.find(item => item.id === playerId);
  if (seat && !seat.eliminated && battle.activeId === playerId && battle.phase === 'play') return choosePlay(battle, playerId);
  return null;
}
