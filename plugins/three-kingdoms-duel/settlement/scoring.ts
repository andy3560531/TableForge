import type { Battle, Seat, Result } from '../model.ts';
import type { Points, Score, Settlement } from './model.ts';

const victoryBonus = 50;
const contributionBudget = 1000 - victoryBonus;
type Category = Exclude<keyof Points, 'outcome'>;
// Keep action quotas in their original units. Only the final conversion changes their point value.
const weights: Record<string, Record<Category, number>> = {
  identity: { damage: 25, defense: 10, healing: 10, support: 10, control: 10, defeat: 5, survival: 0 },
  traitor:  { damage: 30, defense: 10, healing: 10, support: 0, control: 15, defeat: 5, survival: 0 },
  duel:     { damage: 30, defense: 15, healing: 5, support: 0, control: 10, defeat: 5, survival: 0 },
  brawl:    { damage: 30, defense: 10, healing: 5, support: 0, control: 10, defeat: 10, survival: 5 },
};

const categories = Object.keys(weights.identity) as Category[];

function makeRow(id: string, units: Record<Category, number>): Score {
  const sum = Object.values(units).reduce((a, b) => a + b, 0);
  const cap = { outcome: victoryBonus, ...units };
  // Round caps to multiples of five and assign the rounding difference to the largest category.
  for (const k of categories) cap[k] = Math.round(units[k] * contributionBudget / sum / 5) * 5;
  cap.damage += contributionBudget - categories.reduce((total, k) => total + cap[k], 0);
  return {
    id, rank: 0, total: 0, awards: [], limits: cap, deduction: 0,
    points: { outcome: 0, damage: 0, defense: 0, healing: 0, support: 0, control: 0, defeat: 0, survival: 0 },
    stats: { damage: 0, effective: 0, kills: 0, assists: 0, healing: 0, selfHeal: 0, teamHeal: 0, rescues: 0,
      dodged: 0, blocked: 0, tanked: 0, covered: 0, gifts: 0, help: 0, stripped: 0, disarmed: 0,
      skips: 0, counters: 0, friendlyDamage: 0, friendlyKills: 0, friendlySkips: 0 },
  };
}

function quota() {
  const used = new Map<string, number>();
  return (key: string, value: number, cap: number) => {
    const prior = used.get(key) ?? 0;
    const credit = Math.min(value, cap - prior);
    used.set(key, prior + credit);
    return credit;
  };
}

function honors(rows: Score[], result: Result) {
  function award(group: Score[], title: string, value: (row: Score) => number, minimum: number) {
    const best = Math.max(...group.map(value));
    if (best >= minimum) for (const row of group) if (value(row) === best) row.awards.push(title);
  }
  award(rows.filter(r => r.rank === 1 && r.total > r.points.outcome), '盖世无双', r => r.total, 1);
  award(rows, '万夫莫敌', r => r.stats.effective, 2);
  award(rows, '固若金汤', r => r.points.defense, 30);
  award(rows, '妙手回春', r => r.points.healing, 20);
  award(rows, '仁义无双', r => r.points.support, 20);
  award(rows, '运筹帷幄', r => r.points.control, 30);
  award(rows, '斩将夺旗', r => r.points.defeat, 20);
  if (result.winnerIds.length) award(rows.filter(r => !result.winnerIds.includes(r.id)), '虽败犹荣', r => r.total, 500);
}

// Replay resolved facts only. Rebuilding a view after reconnect cannot add credit.
export function scoreBattle(battle: Battle, result: Result): Settlement {
  const { modeId, seats } = battle;
  const players = new Map(seats.map(seat => {
    const units = modeId === 'identity' && seat.identity === '内奸' ? weights.traitor : weights[modeId] ?? weights.duel;
    return [seat.id, {
      row: makeRow(seat.id, units), units, seat, low: seat.maxHp, wounds: new Set<number>(),
      attackers: new Map<string, number>(), rescued: false, place: 1,
    }];
  }));
  function allies(a: Seat, b: Seat) {
    if (modeId !== 'identity' || a.id === b.id) return false;
    const side = (s: Seat) => s.identity === '忠臣' ? '主公' : s.identity;
    return side(a) === side(b) && a.identity !== '内奸';
  }
  const defense = quota(), control = quota(), help = quota();
  const gifts = new Set<string>(), disabled = new Set<string>();
  const events = battle.journal?.events ?? [];
  // 贯石斧可以令同一张已被闪避的杀继续结算。追击使用另一张杀，有独立的出牌事件。
  const hits = new Set(events.flatMap(e => e.kind === 'loss' && e.attack ? [e.attack + ':' + e.target] : []));
  let alive = seats.length;
  for (const e of events) {
    const target = players.get(e.target)!;
    const actor = e.actor ? players.get(e.actor) : undefined;
    const friend = actor && allies(actor.seat, target.seat);
    const enemy = actor && actor !== target && !friend;
    const penalty = e.round === 1 && target.seat.identity !== '主公' ? .5 : 1;
    const pair = JSON.stringify([e.actor, e.target]);
    const key = e.round + pair;
    const taken = target.row.stats;
    if (e.kind === 'loss') {
      const low = Math.max(0, Math.min(e.before, target.low));
      target.low = Math.max(0, Math.min(low, e.after));
      if (!actor || actor === target) continue;
      const stats = actor.row.stats;
      if (friend) {
        if (!e.forced) {
          stats.friendlyDamage += e.before - e.after;
          actor.row.deduction += (e.before - e.after) * 30 * penalty;
        }
        continue;
      }
      const effective = low - target.low;
      stats.damage += e.before - e.after;
      stats.effective += effective;
      if (effective) target.attackers.set(actor.seat.id, (target.attackers.get(actor.seat.id) ?? 0) + effective);
      // A wound belongs to a particular HP interval. Self-damage cannot create or cash out a credit.
      for (let hp = target.low; hp < low; hp++) target.wounds.add(hp);
      const covered = e.coveredFor && players.get(e.coveredFor);
      if (covered && allies(covered.seat, target.seat)) taken.covered += effective;
      else if ((e.resisted ?? 0) > effective) taken.blocked += defense(key, e.resisted!, 2);
      else taken.tanked += defense(key, effective, 2);
    } else if (e.kind === 'heal') {
      let credit = 0;
      for (let hp = Math.max(0, e.before); hp < e.after; hp++) if (target.wounds.delete(hp)) credit++;
      if (!actor) continue;
      const stats = actor.row.stats;
      stats.healing += e.after - e.before;
      if (actor === target) stats.selfHeal += credit;
      if (friend) {
        stats.teamHeal += credit;
        const attacker = e.rescueSource && players.get(e.rescueSource);
        if (e.before <= 0 && e.after > 0 && attacker && attacker !== target && !allies(attacker.seat, target.seat) && !target.rescued) {
          target.rescued = true;
          stats.rescues++;
        }
      }
    } else if (e.kind === 'death') {
      target.place = alive--;
      const sum = [...target.attackers.values()].reduce((a, b) => a + b, 0);
      for (const [id, amount] of target.attackers) {
        const row = players.get(id)!.row;
        row.points.defeat += 4 * amount / sum;
        if (id !== e.actor) row.stats.assists++;
      }
      if (actor && enemy) {
        actor.row.points.defeat++;
        actor.row.stats.kills++;
      } else if (actor && friend && !e.forced) {
        actor.row.stats.friendlyKills++;
        actor.row.deduction += 80 * penalty;
      }
    } else if (e.kind === 'dodge' || e.kind === 'block') {
      if (e.attack && hits.has(e.attack + ':' + e.target)) continue;
      if (enemy) taken[e.kind === 'dodge' ? 'dodged' : 'blocked'] += defense(key, e.amount, 2);
    } else if (actor && friend && (e.kind === 'gift' || e.kind === 'assist' || e.kind === 'protect' || e.kind === 'cleanse')) {
      if (e.kind === 'gift') {
        if (gifts.has(e.card)) continue;
        gifts.add(e.card);
        actor.row.stats.gifts++;
      } else actor.row.stats.help++;
      actor.row.points.support += help(pair, e.kind === 'gift' ? 1 : 2, 5);
    } else if (actor && friend && e.kind === 'skip') {
      actor.row.stats.friendlySkips++;
      actor.row.deduction += (e.phase === 'play' ? 30 : 20) * penalty;
    } else if (actor && enemy) {
      if (e.kind === 'strip' || e.kind === 'disarm' || e.kind === 'skip') {
        if (disabled.has(e.card)) continue;
        disabled.add(e.card);
        actor.row.stats[e.kind === 'strip' ? 'stripped' : e.kind === 'disarm' ? 'disarmed' : 'skips']++;
        actor.row.points.control += control(key, e.kind === 'strip' ? 1 : e.kind === 'skip' && e.phase === 'play' ? 3 : 2, 3);
      } else if (e.kind === 'counter') {
        actor.row.stats.counters++;
        actor.row.points.control += control(key, 2, 3);
      }
    }
  }

  const rows = [...players.values()].map(({ row, place, units }) => {
    const { stats: s, points: p, limits: cap } = row;
    p.outcome = result.winnerIds.includes(row.id) ? cap.outcome : 0;
    p.damage = modeId === 'duel' ? units.damage * s.effective / seats.find(seat => seat.id !== row.id)!.maxHp : 4 * s.effective;
    const baseDefense = Math.min(4, s.dodged) + Math.min(4, s.blocked) + Math.min(4, s.tanked) + Math.min(6, 2 * s.covered);
    p.defense = baseDefense * units.defense / 10;
    p.healing = s.selfHeal + 2 * s.teamHeal + 3 * s.rescues;
    if (units.survival && (s.effective || p.control)) p.survival = units.survival * (seats.length - place) / (seats.length - 1);
    for (const k of categories) {
      p[k] = units[k] ? Math.round(Math.min(units[k], p[k]) * cap[k] / units[k]) : 0;
    }
    row.total = Math.max(0, Object.values(p).reduce((a, b) => a + b, 0) - row.deduction);
    return row;
  }).sort((a, b) => b.total - a.total);
  rows.forEach((row, i) => { row.rank = i && row.total === rows[i - 1].total ? rows[i - 1].rank : i + 1; });
  honors(rows, result);
  return { rows, debug: !!battle.debugMode };
}
