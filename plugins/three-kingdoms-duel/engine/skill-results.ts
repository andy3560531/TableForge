import { logPlayers, logPrivatePlayers } from '../model.ts';
import type { Battle, Card, CardZone, EventFrame, Phase, Registry, SkillCause, HistoryEntry } from '../model.ts';
import { describeCard, record } from './frames.ts';

type SkillResult =
  | { kind: 'card-moved'; card: Card; from: CardZone; to: CardZone; alreadyLogged: boolean }
  | { kind: 'health-lost' | 'health-gained' | 'cards-drawn'; playerId: string; amount: number; alreadyLogged?: boolean }
  | { kind: 'skill-added' | 'skill-removed'; playerId: string; skillId: string }
  | { kind: 'phase-skip-scheduled'; playerId: string; phase: Phase }
  | { kind: 'attack-cancelled'; playerId: string };

type LogPart = string | { playerId: string };
const phaseLabels: Record<Phase, string> = { prepare: '准备', judge: '判定', draw: '摸牌', play: '出牌', discard: '弃牌', end: '结束' };

/** A hook can also modify or cancel its current event without producing child effects. */
export function recordSkillAdjustment(battle: Battle, frame: EventFrame, cause: SkillCause, change: NonNullable<HistoryEntry['skillAdjustment']>) {
  if (change.amountBefore === undefined && !change.cancelled && !change.armorIgnored) return;
  record(battle, { type: 'skill-adjustment', eventId: frame.id, parentId: frame.parentId, skillCause: cause,
    ids: [cause.ownerId, ...(change.targetId ? [change.targetId] : [])], skillAdjustment: change });
  // Equipment hooks already have their own card/equipment messages.
  if (cause.source.kind === 'equipment') return;
  const labels: Partial<Record<EventFrame['event']['type'], string>> = {
    attack: '伤害', damage: '伤害', 'respond-or-damage': '伤害', draw: '摸牌数量', 'phase-draw': '摸牌数量',
    heal: '回复量', 'lose-hp': '失去的体力', judge: '判定',
  };
  const label = labels[change.eventType] ?? '效果';
  const subject: LogPart[] = change.targetId ? [{ playerId: change.targetId }, ' 的'] : ['本次'];
  if (change.amountBefore !== undefined) {
    logPlayers(battle, [{ playerId: cause.ownerId }, ' 将 ', ...subject, `${label}由 ${change.amountBefore} 调整为 ${change.amountAfter}。`]);
  }
  if (change.cancelled) {
    if (frame.event.type === 'phase') {
      logPlayers(battle, [{ playerId: frame.event.playerId }, ` 跳过了${phaseLabels[frame.event.phase]}阶段。`]);
    } else {
      logPlayers(battle, [{ playerId: cause.ownerId }, ' 取消了 ', ...subject, `${label}。`]);
    }
  }
  if (change.armorIgnored && change.targetId) logPlayers(battle, [{ playerId: change.targetId }, ' 的防具对此次攻击无效。']);
}

/** Log resolved effects by operation and visibility, independently of the skill ID. */
export function recordSkillResult(battle: Battle, frame: EventFrame, result: SkillResult, registry: Registry) {
  const before = battle.log.length;
  writeSkillResult(battle, frame, result, registry);
  if (frame.skillLogGroup && battle.log.length === before + 1) (battle.skillLogEntries ??= {})[before] = frame.skillLogGroup;
  else if (frame.skillLogGroup && battle.log.length !== before + 1) (battle.interruptedSkillLogs ??= {})[frame.skillLogGroup] = true;
}

function writeSkillResult(battle: Battle, frame: EventFrame, result: SkillResult, registry: Registry) {
  const cause = frame.skillCause;
  if (!cause) return;
  if (result.kind === 'skill-added' || result.kind === 'skill-removed') {
    const label = registry.skills.get(result.skillId)?.label ?? result.skillId;
    record(battle, { type: result.kind, eventId: frame.id, parentId: frame.parentId, ids: [result.playerId, result.skillId] });
    logPlayers(battle, [{ playerId: result.playerId }, ` ${result.kind === 'skill-added' ? '获得' : '失去'}技能「${label}」。`]);
    return;
  }
  if (result.kind === 'phase-skip-scheduled') {
    record(battle, { type: result.kind, eventId: frame.id, parentId: frame.parentId, ids: [result.playerId], phase: result.phase });
    logPlayers(battle, [{ playerId: result.playerId }, ` 将跳过${phaseLabels[result.phase]}阶段。`]);
    return;
  }
  if (result.kind === 'attack-cancelled') {
    record(battle, { type: result.kind, eventId: frame.id, parentId: frame.parentId, ids: [result.playerId] });
    logPlayers(battle, ['对 ', { playerId: result.playerId }, ' 的攻击被取消。']);
    return;
  }
  if (result.kind === 'health-lost' || result.kind === 'health-gained' || result.kind === 'cards-drawn') {
    if (result.amount <= 0 || result.alreadyLogged) return;
    const verb = result.kind === 'health-lost' ? '失去' : result.kind === 'health-gained' ? '回复' : '摸了';
    const unit = result.kind === 'cards-drawn' ? '张牌' : '点体力';
    logPlayers(battle, [{ playerId: result.playerId }, ` ${verb} ${result.amount} ${unit}。`]);
    return;
  }

  if (result.kind !== 'card-moved') return;
  const { card, from, to } = result;
  const sourceOwner = 'playerId' in from ? from.playerId : undefined;
  const destinationOwner = 'playerId' in to ? to.playerId : undefined;
  const publicZone = (zone: CardZone) => zone.kind === 'discard' || zone.kind === 'processing' || zone.kind === 'equipment' || zone.kind === 'judgment' || zone.kind === 'public';
  const cardPublic = to.kind !== 'deck' && (publicZone(from) || publicZone(to));
  const viewers = [...new Set([...((from.kind === 'hand' || from.kind === 'private') ? [from.playerId] : []), ...(to.kind === 'hand' ? [to.playerId] : [])])];
  // The full history is server-side only; cardViewers records the visibility at this moment.
  record(battle, { type: 'card-moved', eventId: frame.id, parentId: frame.parentId, cardIds: [card.id],
    cardMove: { card: { ...card }, from: { ...from }, to: { ...to }, cardViewers: cardPublic ? 'public' : viewers } });

  if (result.alreadyLogged || (from.kind === 'hand' && to.kind === 'hand' && from.playerId === to.playerId)) return;
  const name = describeCard(card, registry, to.kind === 'judgment' && to.definitionId ? registry.cards.get(to.definitionId)?.label : undefined);
  const subject = destinationOwner ? { playerId: destinationOwner } : { playerId: cause.ownerId };
  let publicParts: LogPart[];
  let detailedParts: LogPart[] | null = null;
  if (to.kind === 'hand') {
    if (from.kind === 'hand') {
      publicParts = [subject, ' 获得了 ', { playerId: from.playerId }, ' 的一张手牌。'];
      detailedParts = [subject, ' 获得了 ', { playerId: from.playerId }, ` 的手牌${name}。`];
    } else {
      publicParts = cardPublic ? [subject, ` 获得了${name}。`] : [subject, ' 获得了一张牌。'];
      if (!cardPublic) detailedParts = [subject, ` 获得了${name}。`];
    }
  } else if (to.kind === 'discard') {
    publicParts = sourceOwner ? [{ playerId: sourceOwner }, ` 的${name}被弃置。`] : [`${name}被弃置。`];
  } else if (to.kind === 'equipment') {
    publicParts = [subject, ` 装备了${name}。`];
  } else if (to.kind === 'judgment') {
    publicParts = [subject, ` 的判定区加入了${name}。`];
  } else if (to.kind === 'processing') {
    publicParts = [`${name}进入处理区。`];
  } else {
    publicParts = sourceOwner ? [{ playerId: sourceOwner }, ' 的一张牌被置入牌堆。'] : ['一张牌被置入牌堆。'];
    if (viewers.length) detailedParts = sourceOwner ? [{ playerId: sourceOwner }, ` 的${name}被置入牌堆。`] : [`${name}被置入牌堆。`];
  }
  if (detailedParts && viewers.length) logPrivatePlayers(battle, publicParts, detailedParts, viewers);
  else logPlayers(battle, publicParts);
}
