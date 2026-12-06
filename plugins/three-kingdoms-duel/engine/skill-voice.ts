import type { Battle, Registry } from '../model.ts';

export function skillVoice(battle: Battle, registry: Registry, skillId: string) {
  const variants = registry.skills.get(skillId)?.audioVariants ?? 0;
  if (!Number.isSafeInteger(variants) || variants < 1) return false;
  const voices = battle.skillVoices ??= [];
  voices.push({ seq: battle.skillVoiceSeq = (battle.skillVoiceSeq ?? 0) + 1, skillId, variants });
  if (voices.length > 64) voices.splice(0, voices.length - 64);
  return true;
}
