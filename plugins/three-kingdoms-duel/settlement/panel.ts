import { item } from '../../../packages/protocol/progression.ts';
import type { GameRoomProps } from '../../../packages/protocol/index.ts';
import type { BattleView } from '../model.ts';
import { labels, type Points, type Score } from './model.ts';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const element = document.createElement(tag);
  element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element;
}

function breakdown(row: Score, battle: BattleView) {
  const s = row.stats;
  const detail: Record<keyof Points, string> = {
    outcome: !battle.result!.winnerIds.length ? '平局' : row.points.outcome ? '获胜' : '未获胜',
    damage: `实际 ${s.damage} · 有效 ${s.effective}`,
    defense: `闪避 ${s.dodged} · 抵消 ${s.blocked} · 承伤 ${s.tanked} · 代受 ${s.covered}`,
    healing: `实际 ${s.healing} · 有效自疗 ${s.selfHeal} / 队友 ${s.teamHeal} · 救援 ${s.rescues}`,
    support: `赠牌生效 ${s.gifts} · 协助与保护 ${s.help}`,
    control: `移除手牌 ${s.stripped} / 装备 ${s.disarmed} · 跳阶段 ${s.skips} · 反制 ${s.counters}`,
    defeat: `击败 ${s.kills} · 助攻 ${s.assists}`,
    survival: s.effective || row.points.control ? '按退场顺序折算' : '无有效输出或控制',
  };
  const list = node('div', 'score-breakdown');
  for (const key of Object.keys(labels) as (keyof Points)[]) {
    const cap = row.limits[key];
    if (!cap) continue;
    const line = node('div', 'score-line');
    const bar = node('span', 'score-track');
    const fill = node('span', '');
    fill.style.width = row.points[key] / cap * 100 + '%';
    bar.append(fill);
    line.append(node('strong', '', labels[key]), node('span', '', detail[key]), node('b', '', `${row.points[key]} / ${cap}`), bar);
    list.append(line);
  }
  if (row.deduction) list.append(node('div', 'score-penalty', `友伤 ${s.friendlyDamage} · 误杀 ${s.friendlyKills} · 限制队友 ${s.friendlySkips}　−${row.deduction} 分`));
  return list;
}

export function settlementPanel(props: GameRoomProps, battle: BattleView) {
  const { rows, debug } = battle.settlement!;
  const dialog = node('dialog', 'score-panel');
  dialog.setAttribute('aria-label', '本局结算');
  const seats = new Map(battle.seats.map(seat => [seat.id, seat]));
  const result = battle.result!;
  const maximum = Object.values(rows[0].limits).reduce((a, b) => a + b, 0);
  const mode = props.game.modes.find(m => m.id === battle.modeId)?.label ?? battle.modeId;
  const title = ({ lord: '主公阵营获胜', rebels: '反贼阵营获胜', traitor: '内奸获胜' } as Record<string, string>)[result.reason]
    ?? (result.winnerIds.length ? result.winnerIds.includes(props.player.id) ? '胜利' : '战败' : '平局');
  const head = node('div', 'score-head');
  head.tabIndex = -1;
  head.autofocus = true;
  head.append(node('div', 'score-kicker', `${mode} · 第 ${battle.turn} 回合${debug ? ' · 调试对局' : ''}`), node('h2', '', title));
  if (result.winnerIds.length) head.append(node('div', 'score-victors', '获胜玩家　' + result.winnerIds.map(id => seats.get(id)!.nickname).join('、')));
  const receipt=props.room.receipt;
  if (receipt) {
    const rewards=receipt.reason ? receipt.reason+' · 无成长奖励' :
      '金币 +'+receipt.coins+'　经验 +'+receipt.xp+'　Lv.'+receipt.level+(receipt.bonus?'（含升级奖励 '+receipt.bonus+' 金币）':'');
    head.append(node('div','score-victors',rewards));
    if (receipt.titles.length) head.append(node('div','score-kicker','累计荣誉　'+receipt.titles.join(' · ')));
    if (receipt.items.length) head.append(node('div','score-kicker','已消耗　'+receipt.items.map(id=>item(id).label).join(' · ')));
  }
  const body = node('div', 'score-body');
  const board = node('div', 'score-board');
  const info = node('div', 'score-info');
  info.setAttribute('aria-live', 'polite');
  const header = node('div', 'score-row score-columns');
  for (const label of ['名次', '玩家 / 武将', '有效伤害', '击败', '治疗', '评分']) header.append(node('span', '', label));
  board.append(header);
  const buttons = new Map<string, HTMLButtonElement>();
  function select(row: Score) {
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === row.id));
    const seat = seats.get(row.id)!;
    const profile = node('div', 'score-profile');
    const name = node('div', '');
    name.append(node('strong', '', seat.nickname), node('div', '', seat.hero + (battle.modeId === 'brawl' ? '' : ' · ' + seat.identity)));
    if (seat.heroId) {
      const portrait = node('img', '');
      portrait.alt = '';
      portrait.onerror = () => { portrait.hidden = true; };
      portrait.src = props.asset(`three-kingdoms-duel.hero.${seat.heroId}.portrait.jpg`);
      profile.append(portrait);
    }
    profile.append(name, node('b', '', row.total + ' / ' + maximum));
    const honors = node('div', 'score-honors');
    for (const award of row.awards) honors.append(node('span', '', award === '盖世无双' ? 'MVP · ' + award : award));
    info.replaceChildren(profile, honors, breakdown(row, battle));
  }
  for (const row of rows) {
    const seat = seats.get(row.id)!;
    const button = node('button', 'score-row');
    button.type = 'button';
    button.onclick = () => select(row);
    const who = node('span', 'score-player');
    const me = row.id === props.player.id;
    const bot = props.room.members.some(m => m.id === row.id && m.bot);
    const name = node('strong', '', seat.nickname + (me ? '（我）' : bot ? '（机器人）' : ''));
    const hero = node('small', '', seat.hero + (battle.modeId === 'brawl' ? '' : ' · ' + seat.identity));
    if (row.awards.includes('盖世无双')) hero.prepend(node('b', '', 'MVP '));
    who.append(name, hero);
    button.append(node('span', '', String(row.rank)), who, node('span', '', String(row.stats.effective)),
      node('span', '', String(row.stats.kills)), node('span', '', String(row.stats.healing)), node('b', '', String(row.total)));
    buttons.set(row.id, button);
    board.append(button);
  }
  const initial = rows.find(r => r.id === props.player.id) ?? rows[0];
  select(initial);
  dialog.addEventListener('toggle', () => {
    if (!dialog.open) return;
    const active = board.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (active) board.scrollTop += active.getBoundingClientRect().top - board.getBoundingClientRect().top - header.offsetHeight;
  });
  body.append(board, info);
  const foot = node('div', 'score-footer');
  const rules = node('details', 'score-rules');
  rules.append(node('summary', '', '计分说明'),
    node('div', '', `满分 ${maximum} 分。个人贡献最高 ${maximum - initial.limits.outcome} 分，获胜加 ${initial.limits.outcome} 分，战败或平局不加分。败方也能获得 MVP。`),
    node('div', '', '点击玩家查看明细。只计算首次压低的正体力，重复伤害和溢出不加分。治疗仅奖励补回敌方首次打掉的体力，救援每人限一次。'),
    node('div', '', '每次击败的奖励中，80% 按有效伤害分配，20% 归最后一击。防御、控制按轮限分，赠牌和拆牌按实体牌去重。各项按权重折算并四舍五入，合计后扣除友伤等罚分，同分并列。'));
  const actions = node('div', 'score-actions');
  for (const [label, selector] of [['查看牌桌', '.duel-table'], ['返回房间', '.lobby-room-players']]) {
    const button = node('button', '', label);
    button.type = 'button';
    button.onclick = () => {
      dialog.close();
      dialog.parentNode?.querySelector(selector)?.scrollIntoView?.({ block: 'start' });
    };
    actions.append(button);
  }
  foot.append(rules, actions);
  dialog.append(head, body, foot);
  return dialog;
}
