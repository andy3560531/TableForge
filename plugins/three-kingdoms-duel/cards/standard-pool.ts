import type { CardPoolRules } from '../model.ts';

// Each entry is a selectable physical card variant. Repeated values represent copies.
// Cards not yet supported by the engine are intentionally absent.
const cards: ReadonlyArray<readonly [string, string, number]> = [
  ...([7, 8, 8, 9, 9, 10, 10] as const).map(rank => ['sha', 'spade', rank] as const),
  ...([2, 3, 4, 5, 6, 7, 8, 8, 9, 9, 10, 10, 11, 11] as const).map(rank => ['sha', 'club', rank] as const),
  ...([10, 10, 11] as const).map(rank => ['sha', 'heart', rank] as const),
  ...([6, 7, 8, 9, 10, 13] as const).map(rank => ['sha', 'diamond', rank] as const),
  ...([2, 2, 13] as const).map(rank => ['shan', 'heart', rank] as const),
  ...([2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11] as const).map(rank => ['shan', 'diamond', rank] as const),
  ...([3, 4, 6, 7, 8, 9, 12] as const).map(rank => ['tao', 'heart', rank] as const),
  ['tao', 'diamond', 12], ['fangtian', 'diamond', 12], ['zhuge', 'club', 1], ['zhuge', 'diamond', 1],
  ...([7, 8, 9, 11] as const).map(rank => ['wuzhong', 'heart', rank] as const),
  ['taoyuan', 'heart', 1], ['nanman', 'spade', 7], ['nanman', 'spade', 13], ['nanman', 'club', 7], ['wanjian', 'heart', 1],
  ['juedou', 'spade', 1], ['juedou', 'club', 1], ['juedou', 'diamond', 1],
  ['jiedao', 'club', 12], ['jiedao', 'club', 13],
  ['wugu', 'heart', 3], ['wugu', 'heart', 4],
  ...([3, 4, 11] as const).map(rank => ['shunshou', 'spade', rank] as const),
  ...([3, 4] as const).map(rank => ['shunshou', 'diamond', rank] as const),
  ...([3, 4, 12] as const).map(rank => ['guohe', 'spade', rank] as const),
  ...([3, 4] as const).map(rank => ['guohe', 'club', rank] as const), ['guohe', 'heart', 12],
  ['wuxie', 'spade', 11], ['wuxie', 'club', 12], ['wuxie', 'club', 13], ['wuxie', 'diamond', 12],
  ['lebu', 'spade', 6], ['lebu', 'club', 6], ['lebu', 'heart', 6],
  ['shandian', 'spade', 1], ['shandian', 'heart', 12],
  ['jueying', 'spade', 5], ['dilu', 'club', 5], ['zhuahuang', 'heart', 13],
  ['chitu', 'heart', 5], ['dawan', 'spade', 13], ['zixin', 'diamond', 13],
  ['qinglong', 'spade', 5], ['guanshi', 'diamond', 5], ['zhangba', 'spade', 12], ['cixiong', 'spade', 2], ['qilin', 'heart', 5], ['hanbing', 'spade', 2], ['renwang', 'club', 2],
  ['bagua', 'spade', 2], ['bagua', 'club', 2], ['qinggang', 'spade', 6],
];

const variants = new Map<string, { id: string; definitionId: string; suit: string; rank: number; defaultCount: number }>();
for (const [name, suit, rank] of cards) {
  const id = `standard-${name}-${suit}-${rank}`;
  const variant = variants.get(id);
  if (variant) variant.defaultCount++;
  else variants.set(id, { id, definitionId: `standard-${name}`, suit, rank, defaultCount: 1 });
}

export const standardPool: CardPoolRules = {
  entries: [...variants.values()], minCards: 4, maxCards: 120, requiresAttack: true,
};
