import type { BattleView } from './model.ts';

type PlayerRef = NonNullable<BattleView['logPlayers']>[number][number];
type DisplayLog = { index: number; event: string; players: PlayerRef[]; subject?: string };

export function displayLogs(battle: Pick<BattleView, 'log' | 'logPlayers' | 'logGroups'>): DisplayLog[] {
  const displayed: DisplayLog[] = [];
  for (const [index, event] of battle.log.entries()) {
    const group = battle.logGroups?.[index];
    const players = battle.logPlayers?.[index] ?? [];
    const subject = players.find(ref => ref.start === 0);
    const previous = displayed.at(-1);
    if (group && previous && battle.logGroups?.[index - 1] === group) {
      const omit = subject && subject.playerId === previous.subject ? subject.length : 0;
      const remainder = event.slice(omit).replace(/^\s+/, '');
      const removed = event.length - remainder.length;
      previous.event = previous.event.replace(/。$/, '') + '，';
      const offset = previous.event.length;
      previous.event += remainder;
      previous.players.push(...players.filter(ref => ref.start >= removed).map(ref => ({ ...ref, start: ref.start - removed + offset })));
      previous.subject = subject?.playerId;
    } else displayed.push({ index, event, players: [...players], subject: subject?.playerId });
  }
  return displayed;
}
