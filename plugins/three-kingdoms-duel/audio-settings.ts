export type AudioSettings = { bgm: number; effects: number };
export type AudioSetting = keyof AudioSettings;
const key = 'tableforge.three-kingdoms-duel.audio';

export function createAudioSettings(storage: Pick<Storage, 'getItem' | 'setItem'> | null, onChange: (settings: AudioSettings) => void) {
  const values: AudioSettings = { bgm: 100, effects: 100 };
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? 'null');
    for (const name of ['bgm', 'effects'] as const) {
      if (typeof saved?.[name] === 'number' && Number.isFinite(saved[name])) values[name] = Math.max(0, Math.min(100, Math.round(saved[name])));
    }
  } catch { /* Browser storage can be unavailable or contain old data. */ }
  return {
    get: () => ({ ...values }),
    set(name: AudioSetting, value: number) {
      if (!Number.isFinite(value)) return;
      values[name] = Math.max(0, Math.min(100, Math.round(value)));
      try { storage?.setItem(key, JSON.stringify(values)); } catch { /* Keep the setting for this session. */ }
      onChange({ ...values });
    },
  };
}
