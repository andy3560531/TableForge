export type Contribution = { target: string; actor?: string; attack?: string } & (
  | { kind: 'loss'; before: number; after: number; forced?: boolean; resisted?: number; coveredFor?: string }
  | { kind: 'heal'; before: number; after: number; rescueSource?: string }
  | { kind: 'death'; forced?: boolean }
  | { kind: 'dodge' | 'block'; amount: number }
  | { kind: 'assist' | 'protect' | 'counter' }
  | { kind: 'gift' | 'disarm' | 'strip' | 'cleanse'; card: string }
  | { kind: 'skip'; phase: 'draw' | 'play'; card: string }
);

// Only the server retains card IDs and the chronology used to calculate scores.
export type Journal = {
  events: (Contribution & { round: number })[];
  round: number;
  first: number;
  gifts: Record<string, { actor: string; target: string }>;
  delayed: Record<string, string>;
};

export const labels = {
  outcome: '胜负', damage: '输出', defense: '防御', healing: '治疗', support: '辅助',
  control: '控制', defeat: '击败', survival: '生存',
};
export type Points = Record<keyof typeof labels, number>;
export type Score = {
  id: string; rank: number; total: number; awards: string[];
  points: Points; limits: Points; deduction: number;
  stats: {
    damage: number; effective: number; kills: number; assists: number;
    healing: number; selfHeal: number; teamHeal: number; rescues: number;
    dodged: number; blocked: number; tanked: number; covered: number;
    gifts: number; help: number; stripped: number; disarmed: number;
    skips: number; counters: number; friendlyDamage: number; friendlyKills: number; friendlySkips: number;
  };
};
export type Settlement = { rows: Score[]; debug: boolean };
