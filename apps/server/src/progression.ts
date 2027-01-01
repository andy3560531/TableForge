import type { DatabaseSync } from 'node:sqlite';
import { catalog, checkLoadout, fair, honors, item, pendingHonors, progress, tiers } from '@tableforge/protocol';
import type { Json, Policy, Profile, Receipt } from '@tableforge/protocol';

export function policy(input: unknown): Policy {
  const p = input as Policy;
  if (!p || typeof p.tier !== 'string' || !Object.hasOwn(tiers, p.tier)) throw new Error('道具模式无效');
  if (p.tier === 'fair') return { ...fair };
  if (!Array.isArray(p.banned) || p.banned.length > catalog.length) throw new Error('禁用列表无效');
  const [, n, d] = tiers[p.tier];
  const [limit, points] = p.tier === 'custom' ? [p.limit, p.points] : [n, d];
  if (!Number.isInteger(limit) || limit < 0 || limit > 15 || !Number.isInteger(points) || points < 0 || points > 50)
    throw new Error('道具数量或点数无效');
  return {
    tier: p.tier,
    limit,
    points,
    banned: p.banned.map((id) => item(id).id),
    bots: p.bots === true,
    draft: p.draft === true,
  };
}

export function botItems(p: Policy, budget: number) {
  const ids: string[] = [];
  if (!p.bots || !budget) return ids;
  const pool = catalog.filter(
    (i) => i.group !== '选将' && i.id !== 'redraw' && !p.banned.includes(i.id) && !p.unavailable?.includes(i.id),
  );
  while (pool.length && ids.length < p.limit) {
    const next = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    if (next.dp > budget || (next.group === '群攻' && ids.some((id) => item(id).group === '群攻'))) continue;
    ids.push(next.id);
    budget -= next.dp;
  }
  checkLoadout(p, ids);
  return ids;
}

type MatchRow = { id: string; total: number; awards: string[] };
type EndView = { settlement?: { rows: MatchRow[]; debug: boolean }; result?: { winnerIds: string[] } };
export type Round = {
  id: string;
  players: string[];
  active: Set<string>;
  tier: Policy['tier'];
  start: number;
  consumed: Record<string, string[]>;
  debug: boolean;
};
const dayKey = (now: number) => new Date(now).toLocaleDateString('sv-SE');
const tasks = new Map([
  [1, [50, 100]],
  [3, [50, 100]],
  [5, [80, 150]],
]);
export class Progression {
  private db: DatabaseSync;
  private cache = new Map<string, { day: string; profile: Profile }>();
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY, login TEXT UNIQUE COLLATE NOCASE, avatar TEXT DEFAULT '将',
        coins INTEGER NOT NULL DEFAULT 0 CHECK(coins>=0), xp INTEGER NOT NULL DEFAULT 0,
        medals TEXT DEFAULT '[]'
      ) STRICT;
      CREATE TABLE IF NOT EXISTS inventory (
        id TEXT, sku TEXT, qty INTEGER NOT NULL CHECK(qty>=0), PRIMARY KEY(id,sku)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ledger (
        id TEXT, ref TEXT, note TEXT, coins INTEGER, xp INTEGER, time INTEGER, PRIMARY KEY(id,ref)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS match_rewards (
        id TEXT, match TEXT, day TEXT, time INTEGER, solo INTEGER, participants TEXT,
        score INTEGER, won INTEGER, tier TEXT, valid INTEGER, coins INTEGER, xp INTEGER, receipt TEXT,
        PRIMARY KEY(id,match)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS rewards_day ON match_rewards(id,day);
      CREATE TABLE IF NOT EXISTS honor_records (
        id TEXT, match TEXT, title TEXT, day TEXT, limited INTEGER, PRIMARY KEY(id,match,title)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS honor_claims (id TEXT, stage TEXT, PRIMARY KEY(id,stage)) STRICT;
      CREATE TABLE IF NOT EXISTS item_uses (
        match TEXT, id TEXT, sku TEXT, status TEXT, PRIMARY KEY(match,id,sku)
      ) STRICT;
    `);
    // Games live in memory. Pending deliveries at startup belong to interrupted games.
    this.transaction(() => {
      for (const row of db.prepare("SELECT DISTINCT match FROM item_uses WHERE status='open'").all())
        this.close(String(row.match), true);
    });
  }
  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.cache.clear();
    }
  }
  private ensure(id: string) {
    this.db.prepare('INSERT OR IGNORE INTO profiles(id) VALUES(?)').run(id);
  }
  loginId(name: string) {
    return this.db.prepare('SELECT id FROM profiles WHERE login=?').get(name)?.id as string | undefined;
  }
  bind(id: string, name: string, hash: string, createGuest?: () => void) {
    if (!/^[\p{L}\d_]{3,24}$/u.test(name)) throw new Error('登录名须为 3 至 24 位文字、数字或下划线');
    this.transaction(() => {
      this.ensure(id);
      createGuest?.();
      if (this.loginId(name)) throw new Error('登录名已被使用');
      if (!this.db.prepare('UPDATE profiles SET login=? WHERE id=? AND login IS NULL').run(name, id).changes)
        throw new Error('已经绑定登录名');
      if (!this.db.prepare('UPDATE guests SET passwordHash=? WHERE id=?').run(hash, id).changes)
        throw new Error('账号不存在');
    });
  }
  profile(id: string): Profile {
    const cached = this.cache.get(id);
    const day = dayKey(Date.now());
    if (cached?.day === day) return cached.profile;
    const db = this.db;
    this.ensure(id);
    const p = db.prepare('SELECT login,avatar,medals,coins,xp FROM profiles WHERE id=?').get(id)!;
    const stats = db
      .prepare(
        `SELECT COUNT(*) games, COALESCE(SUM(won),0) wins, COALESCE(MAX(score),0) best, COALESCE(SUM(score),0) total
      FROM match_rewards WHERE id=? AND valid=1 AND tier='fair'`,
      )
      .get(id);
    const latest = db.prepare('SELECT receipt FROM match_rewards WHERE id=? ORDER BY rowid DESC LIMIT 1').get(id);
    const profile = {
      ...p,
      ...stats,
      medals: JSON.parse(String(p.medals)),
      daily: db
        .prepare('SELECT COUNT(*) n FROM match_rewards WHERE id=? AND day=? AND valid=1')
        .get(id, dayKey(Date.now()))!.n,
      counts: Object.fromEntries(
        db
          .prepare('SELECT title,COUNT(*) n FROM honor_records WHERE id=? GROUP BY title')
          .all(id)
          .map((r) => [r.title, r.n]),
      ),
      claims: db
        .prepare('SELECT stage FROM honor_claims WHERE id=?')
        .all(id)
        .map((r) => r.stage),
      stock: Object.fromEntries(
        db
          .prepare('SELECT sku,qty FROM inventory WHERE id=? AND qty>0')
          .all(id)
          .map((r) => [r.sku, r.qty]),
      ),
      logs: db.prepare('SELECT note,coins,xp,time FROM ledger WHERE id=? ORDER BY rowid DESC LIMIT 16').all(id),
      ...(latest ? { latest: JSON.parse(String(latest.receipt)) } : {}),
    } as Profile;
    if (this.cache.size >= 128) this.cache.clear();
    this.cache.set(id, { day, profile });
    return profile;
  }
  decorate(id: string, avatar: string, medals: unknown) {
    const p = this.profile(id);
    if (
      !['将', '谋', '龙', '虎', '凤', '羽', '剑', '弓'].includes(avatar) ||
      !Array.isArray(medals) ||
      medals.length > 3 ||
      new Set(medals).size !== medals.length ||
      medals.some((m) => typeof m !== 'string' || !p.claims.includes(m + '/10'))
    )
      throw new Error('请选择已领取的勋章，最多三枚');
    this.cache.delete(id);
    this.db.prepare('UPDATE profiles SET avatar=?,medals=? WHERE id=?').run(avatar, JSON.stringify(medals), id);
  }
  private credit(id: string, ref: string, note: string, coins: number, xp: number, time = Date.now()) {
    this.ensure(id);
    const before = Number(this.db.prepare('SELECT xp FROM profiles WHERE id=?').get(id)!.xp);
    const from = progress(before).level,
      level = progress(before + xp).level;
    const bonus = (level - from) * 100 + (Math.floor(level / 5) - Math.floor(from / 5)) * 300;
    if (
      !this.db
        .prepare('UPDATE profiles SET coins=coins+?, xp=xp+? WHERE id=? AND coins+?>=0')
        .run(coins + bonus, xp, id, coins + bonus).changes
    )
      throw new Error('金币不足');
    this.db
      .prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?)')
      .run(id, ref, note + (bonus ? ' · 升级奖励 ' + bonus : ''), coins + bonus, xp, time);
    return { coins: coins + bonus, xp, level, bonus };
  }
  buy(id: string, sku: string, request: string) {
    const product = item(sku);
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(request)) throw new Error('购买编号无效');
    this.transaction(() => {
      const ref = 'buy/' + request;
      if (this.db.prepare('SELECT 1 FROM ledger WHERE id=? AND ref=?').get(id, ref)) return;
      this.credit(id, ref, '购买 · ' + product.label, -product.price, 0);
      this.db.prepare('INSERT INTO inventory VALUES(?,?,1) ON CONFLICT(id,sku) DO UPDATE SET qty=qty+1').run(id, sku);
    });
  }
  claim(id: string, key: string) {
    this.transaction(() => {
      const rewards = pendingHonors(this.profile(id)).filter((r) => key === 'all' || r.key === key);
      if (!rewards.length) throw new Error('没有可领取的奖励');
      for (const r of rewards) {
        this.db.prepare('INSERT INTO honor_claims VALUES(?,?)').run(id, r.key);
        this.credit(id, 'honor/' + r.key, r.label + ' · ' + r.count + ' 次', r.coins, r.xp);
      }
    });
  }
  stock(id: string, ids: string[]) {
    for (const sku of ids)
      if (!this.db.prepare('SELECT 1 FROM inventory WHERE id=? AND sku=? AND qty>0').get(id, sku))
        throw new Error(item(sku).label + '库存不足');
  }
  deliver(match: string, batch: Record<string, string[]>) {
    this.transaction(() => {
      for (const [id, ids] of Object.entries(batch))
        for (const sku of ids) {
          if (!this.db.prepare("INSERT OR IGNORE INTO item_uses VALUES(?,?,?,'open')").run(match, id, sku).changes)
            continue;
          if (!this.db.prepare('UPDATE inventory SET qty=qty-1 WHERE id=? AND sku=? AND qty>0').run(id, sku).changes)
            throw new Error('道具库存不足');
        }
    });
  }
  private close(match: string, refund: boolean) {
    if (refund)
      this.db
        .prepare(
          "UPDATE inventory SET qty=qty+1 WHERE (id,sku) IN (SELECT id,sku FROM item_uses WHERE match=? AND status='open')",
        )
        .run(match);
    this.db
      .prepare("UPDATE item_uses SET status=? WHERE match=? AND status='open'")
      .run(refund ? 'refunded' : 'spent', match);
  }
  stop(match: string, refund = false) {
    this.transaction(() => this.close(match, refund));
  }
  settle(round: Round, view: Json, now = Date.now()) {
    const { settlement, result } = view as EndView;
    return this.transaction(() => {
      const receipts = new Map<string, Receipt>();
      this.close(round.id, false);
      if (!settlement || !result) return receipts;
      const day = dayKey(now),
        participants = [...round.players].sort().join(',');
      const solo = Number(round.players.length === 1);
      const [, , , coinRate, xpRate] = tiers[round.tier];
      for (const id of round.players) {
        const row = settlement.rows.find((r) => r.id === id);
        if (!row || !Number.isInteger(row.total) || row.total < 0 || row.total > 1000) continue;
        const existing = this.db.prepare('SELECT receipt FROM match_rewards WHERE id=? AND match=?').get(id, round.id);
        if (existing) {
          receipts.set(id, JSON.parse(String(existing.receipt)));
          continue;
        }
        const recent = this.db
          .prepare('SELECT COUNT(*) n FROM match_rewards WHERE id=? AND participants=? AND time>? AND valid=1')
          .get(id, participants, now - 120000)!.n;
        const reason =
          round.debug || settlement.debug
            ? '调试局'
            : !xpRate
              ? '自定义局'
              : !round.active.has(id)
                ? '未实际参与'
                : now - round.start < 15000 || Number(recent) >= 3
                  ? '对局过短或过于频繁'
                  : '';
        const receipt: Receipt = { coins: 0, xp: 0, bonus: 0, level: 0, items: round.consumed[id] ?? [], titles: [] };
        let coins = 0,
          xp = 0;
        if (reason) receipt.reason = reason;
        else {
          const totals = this.db
            .prepare(
              `SELECT COUNT(*) n, SUM(coins) gold, SUM(xp) exp, SUM(solo*coins) sg, SUM(solo*xp) se
            FROM match_rewards WHERE id=? AND day=? AND valid=1`,
            )
            .get(id, day)!;
          const rate = [0, 30, 75, 90, 100][Math.min(4, round.players.length)];
          const mvp = row.awards.includes('盖世无双');
          coins = Math.min(
            1500 - Number(totals.gold),
            solo ? 300 - Number(totals.sg) : Infinity,
            Math.floor(((10 + Math.floor((row.total * 12) / 100) + (mvp ? 20 : 0)) * rate * coinRate) / 10000),
          );
          xp = Math.min(
            4000 - Number(totals.exp),
            solo ? 1000 - Number(totals.se) : Infinity,
            Math.floor(((20 + Math.floor(row.total / 4) + (mvp ? 30 : 0)) * rate * xpRate) / 10000),
          );
          const n = Number(totals.n) + 1;
          const [g, e] = tasks.get(n) ?? [0, 0];
          Object.assign(
            receipt,
            this.credit(
              id,
              'game/' + round.id,
              '对局 ' + row.total + ' 分' + (g ? ' · 每日第 ' + n + ' 局' : ''),
              coins + g,
              xp + e,
              now,
            ),
          );
          const limited = solo || round.tier !== 'fair';
          if (round.tier !== 'party')
            for (const [key, title] of honors) {
              if (!row.awards.includes(title)) continue;
              if (
                limited &&
                Number(
                  this.db
                    .prepare('SELECT COUNT(*) n FROM honor_records WHERE id=? AND title=? AND day=? AND limited=1')
                    .get(id, key, day)!.n,
                ) >= 3
              )
                continue;
              this.db
                .prepare('INSERT INTO honor_records VALUES(?,?,?,?,?)')
                .run(id, round.id, key, day, Number(limited));
              const count = this.db
                .prepare('SELECT COUNT(*) n FROM honor_records WHERE id=? AND title=?')
                .get(id, key)!.n;
              receipt.titles.push(title + ' × ' + count);
            }
        }
        this.db
          .prepare('INSERT INTO match_rewards VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(
            id,
            round.id,
            day,
            now,
            solo,
            participants,
            row.total,
            Number(result.winnerIds.includes(id)),
            round.tier,
            Number(!reason),
            coins,
            xp,
            JSON.stringify(receipt),
          );
        receipts.set(id, receipt);
      }
      return receipts;
    });
  }
}
