// Stable IDs are shared by the lobby, the game and the server-side ledger.
export const honors = [
  ['mvp', '盖世无双', '总分第一，有实际贡献', 150],
  ['damage', '万夫莫敌', '有效伤害最高，至少 2 点', 100],
  ['defense', '固若金汤', '防御得分最高，至少 30 分', 120],
  ['healing', '妙手回春', '治疗得分最高，至少 20 分', 100],
  ['support', '仁义无双', '辅助得分最高，至少 20 分', 100],
  ['control', '运筹帷幄', '控制得分最高，至少 30 分', 100],
  ['defeat', '斩将夺旗', '击败得分最高，至少 20 分', 100],
  ['valiant', '虽败犹荣', '败方总分最高，至少 500 分', 150],
] as const;
export const milestones = [
  [1, 10, 10, '图鉴'],
  [5, 50, 50, ''],
  [10, 100, 100, '青铜勋章'],
  [20, 200, 200, ''],
  [50, 500, 500, '白银勋章'],
  [100, 1000, 1000, '黄金勋章'],
  [200, 1500, 2000, '专属称号'],
  [500, 3000, 5000, '传奇头像框'],
  [1000, 5000, 10000, '动态勋章'],
  [2000, 10000, 20000, '限定外观'],
] as const;
export const ranks = [
  [1, '平民'],
  [5, '伍长'],
  [10, '百夫长'],
  [15, '校尉'],
  [20, '偏将军'],
  [25, '裨将军'],
  [30, '前将军'],
  [40, '镇军将军'],
  [50, '骠骑将军'],
  [60, '大将军'],
  [80, '丞相'],
  [100, '三国至尊'],
] as const;
export function progress(xp: number) {
  let level = 1;
  while (level < 100 && xp >= 200 + level * 50) xp -= 200 + level++ * 50;
  return { level, rank: ranks.findLast(([min]) => level >= min)![1], xp, next: level === 100 ? 0 : 200 + level * 50 };
}
export const tiers = {
  fair: ['公平', 0, 0, 100, 100],
  light: ['轻度娱乐', 1, 3, 90, 100],
  standard: ['标准娱乐', 2, 5, 70, 100],
  party: ['欢乐', 3, 8, 30, 50],
  custom: ['自定义', 0, 0, 0, 0],
} as const;
export type Policy = {
  tier: keyof typeof tiers;
  limit: number;
  points: number;
  banned: string[];
  unavailable?: string[];
  bots: boolean;
  draft: boolean;
};
export const fair: Policy = { tier: 'fair', limit: 0, points: 0, banned: [], bots: false, draft: false };
export const catalog = [
  ['standard-sha', '杀', 60, 1, '基本'],
  ['standard-shan', '闪', 80, 1, '基本'],
  ['extra-jiu', '酒', 120, 2, '基本'],
  ['standard-guohe', '过河拆桥', 150, 2, '锦囊'],
  ['standard-shunshou', '顺手牵羊', 180, 2, '锦囊'],
  ['standard-tao', '桃', 180, 3, '恢复'],
  ['standard-wuxie', '无懈可击', 200, 3, '锦囊'],
  ['standard-nanman', '南蛮入侵', 220, 3, '群攻'],
  ['standard-wanjian', '万箭齐发', 220, 3, '群攻'],
  ['standard-wuzhong', '无中生有', 250, 4, '锦囊'],
  ['standard-zhuge', '诸葛连弩', 350, 5, '装备'],
  ['redraw', '换手气卡', 100, 2, '换手', '发牌后可整手重摸一次，保留原牌不消耗'],
  ['refresh', '换将卡', 100, 2, '选将', '四选一时可换一组候选，未换不消耗'],
  ['expand', '扩将卡', 150, 2, '选将', '四选一时自动多展示最多两将'],
  ['pick', '点将卡', 300, 4, '选将', '四选一时自动开放全部可选武将'],
].map(([id, label, price, dp, group, desc]) => ({
  id: String(id),
  label: String(label),
  price: Number(price),
  dp: Number(dp),
  group: String(group),
  desc: desc ? String(desc) : '开局额外获得一张，按普通手牌使用',
}));
export function item(id: string) {
  const value = catalog.find((i) => i.id === id);
  if (!value) throw new Error('未知道具');
  return value;
}
export function checkLoadout(rule: Policy, ids: string[]) {
  if (ids.length > rule.limit) throw new Error('超过携带数量');
  if (new Set(ids).size !== ids.length) throw new Error('不能重复携带同名道具');
  const groups = new Set<string>();
  let points = 0;
  for (const id of ids) {
    const { group, dp, label } = item(id);
    if (rule.unavailable?.includes(id)) throw new Error(label + '不适用当前牌池');
    if (rule.banned.includes(id)) throw new Error(label + '已被房主禁用');
    if (group === '选将' && !rule.draft) throw new Error('选将卡仅限随机四选一');
    if (!['基本', '锦囊'].includes(group) && groups.has(group)) throw new Error(group + '类限一件');
    groups.add(group);
    points += dp;
  }
  if (points > rule.points) throw new Error('超过携带点数');
  return points;
}
export type Supplies = { draft: boolean; items: Record<string, string[]> };
export type Receipt = {
  coins: number;
  xp: number;
  level: number;
  bonus: number;
  reason?: string;
  titles: string[];
  items: string[];
};
export type Profile = {
  login: string | null;
  avatar: string;
  coins: number;
  xp: number;
  games: number;
  wins: number;
  best: number;
  total: number;
  counts: Record<string, number>;
  claims: string[];
  medals: string[];
  stock: Record<string, number>;
  logs: { note: string; coins: number; xp: number; time: number }[];
  daily: number;
  latest?: Receipt;
};
export function pendingHonors(p: Profile) {
  return honors.flatMap(([id, label, , rate]) =>
    milestones.flatMap(([count, gold, xp, perk]) => {
      const key = id + '/' + count;
      return (p.counts[id] ?? 0) >= count && !p.claims.includes(key)
        ? [{ key, label, count, coins: (gold * rate) / 100, xp: (xp * rate) / 100, perk }]
        : [];
    }),
  );
}
