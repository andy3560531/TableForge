import type { BattleView } from './model.ts';

type Voice = NonNullable<BattleView['cardVoices']>[number];

export function createVoiceTracker<T extends { seq: number }>(play: (voice: T) => void) {
  let match: string | null = null;
  let last = 0;
  return {
    update(matchId: string, voices: readonly T[]) {
      if (match !== matchId) {
        match = matchId;
        last = voices.at(-1)?.seq ?? 0;
        return;
      }
      for (const voice of voices) {
        if (voice.seq > last) { last = voice.seq; play(voice); }
      }
    },
    reset() { match = null; last = 0; },
  };
}

export function createCardVoices(play: (voice: Voice) => void) { return createVoiceTracker(play); }
