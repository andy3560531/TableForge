import type { PublicCard } from './model.ts';

/** Keep the previously visible discard face until all in-flight cards have arrived. */
export function createDiscardPresentation() {
  let visible: PublicCard | null = null;
  let latest: PublicCard | null = null;
  let pending = 0;
  return {
    update(actual: PublicCard | null | undefined, arrivals: number) {
      latest = actual ?? null;
      if (pending === 0 && arrivals === 0) visible = latest;
      pending += arrivals;
      return visible;
    },
    finish() {
      pending = Math.max(0, pending - 1);
      if (pending === 0) visible = latest;
      return { visible, settled: pending === 0 };
    },
    reset() { visible = null; latest = null; pending = 0; },
  };
}
