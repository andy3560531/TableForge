import type { ModeDefinition } from '../model.ts';
import { duel } from './duel.ts';
import { identity } from './identity.ts';
import { brawl } from './brawl.ts';

const modes = new Map<string, ModeDefinition>([[duel.id, duel], [identity.id, identity], [brawl.id, brawl]]);

export function getMode(id: string): ModeDefinition {
  const mode = modes.get(id);
  if (!mode) throw new Error('未知游戏模式');
  return mode;
}
