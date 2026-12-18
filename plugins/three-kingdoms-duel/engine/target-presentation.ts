import type { Battle } from '../model.ts';

/** 只发布已经确定的公开目标；不为自己画零长度的连线。 */
export function recordTargetLines(battle: Battle, sourceId: string, targets: readonly string[], delayMs = 0) {
  const valid = new Set(battle.seats.map(seat => seat.id));
  if (!valid.has(sourceId)) return;
  const targetIds = [...new Set(targets)].filter(id => id !== sourceId && valid.has(id));
  if (!targetIds.length) return;
  const lines = battle.targetLines ??= [];
  lines.push({ seq: battle.targetLineSeq = (battle.targetLineSeq ?? 0) + 1, sourceId, targetIds, ...(delayMs > 0 ? { delayMs } : {}) });
  if (lines.length > 64) lines.splice(0, lines.length - 64);
}
