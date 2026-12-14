import type { CardPoolRules, CardSource, DamageNature } from '../model.ts';

const source: CardSource = { packId: 'extra', packName: '军争牌包', reference: { project: 'noname', cardId: 'extra' } };
const physical: ReadonlyArray<readonly [string, string, number, DamageNature?]> = [
  ...[4, 7, 10].map(rank => ['sha', 'heart', rank, 'fire'] as const),
  ...[4, 5].map(rank => ['sha', 'diamond', rank, 'fire'] as const),
  ...[4, 5, 6, 7, 8].map(rank => ['sha', 'spade', rank, 'thunder'] as const),
  ...[5, 6, 7, 8].map(rank => ['sha', 'club', rank, 'thunder'] as const),
  ...[8, 9, 11, 12].map(rank => ['shan', 'heart', rank] as const),
  ...[6, 7, 8, 10, 11].map(rank => ['shan', 'diamond', rank] as const),
  ...[5, 6].map(rank => ['tao', 'heart', rank] as const),
  ...[2, 3].map(rank => ['tao', 'diamond', rank] as const),
  ['jiu', 'diamond', 9], ['jiu', 'spade', 3], ['jiu', 'spade', 9], ['jiu', 'club', 3], ['jiu', 'club', 9],
  ['hualiu', 'diamond', 13], ['baiyin', 'club', 1], ['tengjia', 'spade', 2], ['tengjia', 'club', 2],
  ['guding', 'spade', 1], ['zhuque', 'diamond', 1],
  ['huogong', 'heart', 2], ['huogong', 'heart', 3], ['huogong', 'diamond', 12],
  ['tiesuo', 'spade', 11], ['tiesuo', 'spade', 12], ['tiesuo', 'club', 10], ['tiesuo', 'club', 11], ['tiesuo', 'club', 12], ['tiesuo', 'club', 13],
  ['wuxie', 'heart', 1], ['wuxie', 'heart', 13], ['wuxie', 'spade', 13],
  ['bingliang', 'spade', 10], ['bingliang', 'club', 4], ['muniu', 'diamond', 5],
];

export const extraPool: CardPoolRules = {
  entries: physical.map(([name, suit, rank, nature]) => ({ id: `extra-${name}-${suit}-${rank}${nature ? '-' + nature : ''}`,
    definitionId: `${['sha', 'shan', 'tao', 'wuxie'].includes(name) ? 'standard' : 'extra'}-${name}`,
    source, suit, rank, defaultCount: 1, ...(nature ? { nature } : {}) })),
  minCards: 4, maxCards: 120, requiresAttack: true,
};
