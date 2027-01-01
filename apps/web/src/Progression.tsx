import { useEffect, useRef, useState } from 'react';
import { catalog, checkLoadout, honors, item, milestones, pendingHonors, progress, tiers } from '@tableforge/protocol';
import type { Policy, Profile, Session, Snapshot } from '@tableforge/protocol';
import './progression.css';

type Send = (event: string, value?: unknown) => Promise<boolean>;
const profile = '个人中心',
  hall = '荣誉殿堂',
  shop = '金币商城',
  bag = '我的背包',
  setup = '道具设置';
const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
function medal(p: Profile, id: string) {
  return milestones.findLast(([n, , , label]) => label.includes('勋章') && p.claims.includes(id + '/' + n))?.[3];
}

export function Progression({
  snapshot,
  session,
  send,
  message,
}: {
  snapshot: Snapshot;
  session: Session;
  send: Send;
  message: string;
}) {
  const p = snapshot.profile,
    room = snapshot.room;
  const [tab, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [confirm, confirmBuy] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const policy = room?.policy;
  const host = room?.hostId === session.id;
  const locked = room?.members.find((m) => m.id === session.id)?.ready;
  const loadout = room?.loadout ?? [];
  const open = (name: string) => {
    select(name);
    setFeedback('');
    confirmBuy('');
  };
  useEffect(() => {
    if (tab && !dialog.current?.open) dialog.current?.showModal();
  }, [tab]);
  if (!p) return null;
  const lv = progress(p.xp);
  const pending = pendingHonors(p);
  const frame = p.medals.some((id) => p.claims.includes(id + '/500'));
  const legendary = p.medals.some((id) => p.claims.includes(id + '/2000'));
  const act = async (event: string, data: unknown, text: string) => {
    if (busy) return false;
    setBusy(true);
    setFeedback('');
    try {
      if (!(await send(event, data))) return false;
      setFeedback(text);
      confirmBuy('');
      return true;
    } finally {
      setBusy(false);
    }
  };
  const tabs = [profile, hall, shop, bag, ...(host && policy ? [setup] : [])];
  const debug = !!(room?.gameOptions as { debugMode?: boolean })?.debugMode;
  const spent = loadout.reduce((sum, id) => sum + item(id).dp, 0);
  const selected = confirm ? item(confirm) : null;
  return (
    <div className="growth">
      <div className="growth-bar">
        <button className="growth-user" onClick={() => open(profile)} aria-label="个人中心">
          <i className={frame ? 'growth-frame' : ''}>{p.avatar}</i>
          <span>
            Lv.{lv.level} {lv.rank}
          </span>
          <b>◆ {p.coins} 金币</b>
        </button>
        <div className="growth-links">
          {tabs.slice(1).map((name) => (
            <button key={name} onClick={() => open(name)}>
              {name}
              {name === hall && pending.length > 0 && <em>{pending.length}</em>}
            </button>
          ))}
        </div>
        {policy && (
          <button className="growth-mode" onClick={() => open(host ? setup : bag)}>
            {tiers[policy.tier][0]}模式 · {loadout.length}/{policy.limit} 件{debug ? ' · 调试局无奖励' : ''}
          </button>
        )}
      </div>
      {tab && (
        <dialog ref={dialog} className="growth-dialog" aria-label={tab} onClose={() => open('')}>
          <div className="growth-title">
            <div>
              <small>
                {session.nickname}　/　Lv.{lv.level}
              </small>
              <h2>{tab}</h2>
            </div>
            <b>◆ {p.coins} 金币</b>
            <button aria-label="关闭" onClick={() => dialog.current?.close()}>
              ×
            </button>
          </div>
          <div className="growth-tabs">
            {tabs.map((name) => (
              <button key={name} aria-pressed={tab === name} onClick={() => open(name)}>
                {name}
              </button>
            ))}
          </div>
          {(message || feedback) && (
            <div className="growth-status" role="status">
              {message || feedback}
            </div>
          )}
          <div className="growth-scroll" key={tab}>
            {tab === profile && (
              <>
                <div className={legendary ? 'growth-hero growth-legend' : 'growth-hero'}>
                  <div>
                    <strong>
                      {p.avatar}　{session.nickname}
                    </strong>
                    <b>
                      {lv.rank} · Lv.{lv.level}
                    </b>
                  </div>
                  <progress value={lv.next ? lv.xp : 1} max={lv.next || 1} />
                  <div>
                    <span>{lv.next ? lv.xp + ' / ' + lv.next + ' 经验' : '已满级'}</span>
                    <span>今日有效对局 {p.daily}</span>
                  </div>
                  <div className="growth-seals">
                    {p.medals.map((id) => (
                      <span key={id} className={p.claims.includes(id + '/1000') ? 'growth-shine' : ''}>
                        {honors.find((h) => h[0] === id)?.[1]}
                        {p.claims.includes(id + '/200') ? '宗师' : ''} · {medal(p, id)}
                      </span>
                    ))}
                  </div>
                </div>
                {p.latest && (
                  <p>
                    上局 · {p.latest.reason || '+' + p.latest.coins + ' 金币 / +' + p.latest.xp + ' 经验'}{' '}
                    {p.latest.titles.join(' · ')}
                  </p>
                )}
                <h3>公平模式战绩</h3>
                <div className="growth-stats">
                  {[
                    ['场次', p.games],
                    ['胜率', p.games ? Math.round((100 * p.wins) / p.games) + '%' : '—'],
                    ['均分', p.games ? Math.round(p.total / p.games) : '—'],
                    ['最高分', p.best],
                  ].map(([k, v]) => (
                    <div key={k}>
                      {k}
                      <strong>{v}</strong>
                    </div>
                  ))}
                </div>
                <p>
                  每日第 1、3、5 局另奖 50、50、80 金币和 100、100、150 经验。升级奖励 100 金币，每 5 级另奖 300 金币。
                </p>
                <details>
                  <summary>对局收益与上限</summary>
                  <p>
                    每局 10 金币、20 经验，再加评分的 12% 和 25%。MVP 加 20 金币、30 经验。真人 1、2、3、4 人以上分别按
                    30%、75%、90%、100% 计，再乘房间系数。
                  </p>
                  <p>对局每日最多 1500 金币、4000 经验，其中单人最多 300 金币、1000 经验。任务、升级和荣誉奖励另计。</p>
                  <p>
                    调试、自定义、强制结束、未实际参与、不足 15 秒或两分钟内同一组玩家超过 3 场有效局，均无对局奖励。
                  </p>
                </details>
                <h3>头像印章</h3>
                <div className="growth-links">
                  {Array.from('将谋龙虎凤羽剑弓').map((avatar) => (
                    <button
                      key={avatar}
                      disabled={busy}
                      aria-pressed={avatar === p.avatar}
                      onClick={() => void act('account:decorate', { avatar, medals: p.medals }, '已保存头像')}
                    >
                      {avatar}
                    </button>
                  ))}
                </div>
                <h3>账号与登录</h3>
                <p>玩家 ID　{session.id}</p>
                {p.login ? (
                  <p>登录名　{p.login}　·　已支持跨设备登录</p>
                ) : (
                  <form
                    className="growth-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      void act('account:bind', Object.fromEntries(data), '绑定成功，可以使用登录名和密码登录');
                    }}
                  >
                    <p>沿用当前游客的 ID 和全部资产。登录名绑定后固定。</p>
                    <input
                      aria-label="登录名"
                      placeholder="登录名，3 至 24 位文字、数字或下划线"
                      autoComplete="username"
                      name="login"
                      required
                      minLength={3}
                      maxLength={24}
                    />
                    <input
                      aria-label="密码"
                      type="password"
                      autoComplete={session.recoveryEnabled ? 'current-password' : 'new-password'}
                      placeholder={session.recoveryEnabled ? '输入原游客密码' : '设置至少 8 位密码'}
                      name="password"
                      required
                      maxLength={128}
                    />
                    <button disabled={busy}>绑定登录名</button>
                  </form>
                )}
                {!room && (p.login || session.recoveryEnabled) && (
                  <button
                    disabled={busy}
                    onClick={async () => {
                      if (await act('account:logout', null, '')) {
                        localStorage.removeItem('tableforge.session');
                        location.reload();
                      }
                    }}
                  >
                    退出登录
                  </button>
                )}
                <h3>近期收支</h3>
                {!p.logs.length && <p>完成有效对局即可获得金币和经验。</p>}
                {p.logs.map((l, i) => (
                  <div className="growth-entry" key={i}>
                    <span>
                      {l.note}
                      <small>{new Date(l.time).toLocaleString()}</small>
                    </span>
                    <b>
                      {l.coins > 0 ? '+' : ''}
                      {l.coins} 金币　+{l.xp} 经验
                    </b>
                  </div>
                ))}
              </>
            )}
            {tab === hall && (
              <>
                <div className="growth-entry">
                  <span>
                    已领取 {p.claims.length} / {honors.length * milestones.length} 阶段
                    <small>每个称号每局最多累计一次，可佩戴三枚勋章</small>
                  </span>
                  <button
                    disabled={busy || !pending.length}
                    onClick={() => void act('honor:claim', 'all', '已领取全部奖励')}
                  >
                    一键领取 ({pending.length})
                  </button>
                </div>
                <div className="growth-grid">
                  {honors.map(([id, label, tip, rate]) => {
                    const count = p.counts[id] ?? 0;
                    const stage = milestones.find(([n]) => !p.claims.includes(id + '/' + n));
                    const key = id + '/' + stage?.[0];
                    const equipped = p.medals.includes(id);
                    const badge = medal(p, id);
                    return (
                      <section key={id}>
                        <div className="growth-entry">
                          <strong>{label}</strong>
                          <b>{count} 次</b>
                        </div>
                        <small>{tip}</small>
                        {stage ? (
                          <>
                            <progress max={stage[0]} value={Math.min(count, stage[0])} />
                            <small>
                              {stage[0]} 次 · {(stage[1] * rate) / 100} 金币 / {(stage[2] * rate) / 100} 经验 {stage[3]}
                            </small>
                            <button
                              disabled={busy || count < stage[0]}
                              onClick={() => void act('honor:claim', key, label + '奖励已领取')}
                            >
                              {count >= stage[0] ? '领取奖励' : '还差 ' + (stage[0] - count) + ' 次'}
                            </button>
                          </>
                        ) : (
                          <b>已全部达成</b>
                        )}
                        {badge && (
                          <button
                            disabled={busy || (!equipped && p.medals.length >= 3)}
                            aria-pressed={equipped}
                            onClick={() =>
                              void act(
                                'account:decorate',
                                { avatar: p.avatar, medals: toggle(p.medals, id) },
                                '勋章已更新',
                              )
                            }
                          >
                            {equipped ? '卸下' : '佩戴'}
                            {badge}
                          </button>
                        )}
                        <details>
                          <summary>全部阶段</summary>
                          {milestones.map(([n, g, x, perk]) => (
                            <small key={n}>
                              {p.claims.includes(id + '/' + n) ? '✓ ' : ''}
                              {n} 次 · {(g * rate) / 100} 金币 / {(x * rate) / 100} 经验 {perk}
                            </small>
                          ))}
                        </details>
                      </section>
                    );
                  })}
                </div>
              </>
            )}
            {tab === shop && (
              <>
                <p>每次兑换 1 件。仅在允许携带的房间生效。选将道具限随机四选一，卡牌须在本局牌池中。</p>
                {selected && (
                  <div className="growth-buy">
                    <strong>
                      兑换「{selected.label}」后剩余 {p.coins - selected.price} 金币
                    </strong>
                    <button
                      disabled={busy || p.coins < selected.price}
                      onClick={() =>
                        void act(
                          'shop:buy',
                          {
                            sku: selected.id,
                            request: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
                          },
                          selected.label + ' 已放入背包',
                        )
                      }
                    >
                      确认兑换
                    </button>
                    <button onClick={() => confirmBuy('')}>取消</button>
                  </div>
                )}
                <div className="growth-grid">
                  {catalog.map((i) => (
                    <section key={i.id}>
                      <div className="growth-entry">
                        <strong>{i.label}</strong>
                        <b>{i.dp} 点</b>
                      </div>
                      <small>
                        {i.group} · 已有 {p.stock[i.id] ?? 0} 件
                      </small>
                      <p>{i.desc}</p>
                      <button disabled={busy || p.coins < i.price} onClick={() => confirmBuy(i.id)}>
                        兑换 · {i.price} 金币
                      </button>
                    </section>
                  ))}
                </div>
              </>
            )}
            {tab === bag && (
              <>
                {policy ? (
                  <div className="growth-entry">
                    <span>
                      {tiers[policy.tier][0]} · 携带 {loadout.length}/{policy.limit} 件 · {spent}/{policy.points} 点
                      <small>
                        {locked
                          ? '已锁定，请先取消准备'
                          : policy.limit
                            ? '点击携带，准备后锁定，实际使用时扣除'
                            : '本房间禁用道具'}
                      </small>
                    </span>
                    <button
                      disabled={busy || locked || !loadout.length}
                      onClick={() => void act('room:equip', [], '已清空携带')}
                    >
                      清空
                    </button>
                  </div>
                ) : (
                  <p>进入道具房间后，可在准备前配置本局携带。</p>
                )}
                {!Object.keys(p.stock).length && (
                  <div className="growth-empty">
                    <h3>背包还是空的</h3>
                    <p>对局得分和荣誉奖励可兑换道具。</p>
                    <button onClick={() => open(shop)}>前往金币商城</button>
                  </div>
                )}
                <div className="growth-grid">
                  {catalog
                    .filter((i) => p.stock[i.id])
                    .map((i) => {
                      const included = loadout.includes(i.id),
                        next = toggle(loadout, i.id);
                      let reason = '';
                      if (policy)
                        try {
                          checkLoadout(policy, next);
                        } catch (e) {
                          reason = (e as Error).message;
                        }
                      return (
                        <section key={i.id}>
                          <div className="growth-entry">
                            <strong>
                              {i.label} × {p.stock[i.id]}
                            </strong>
                            <b>{i.dp} 点</b>
                          </div>
                          <p>{i.desc}</p>
                          {policy && (
                            <button
                              disabled={busy || locked || !!reason}
                              aria-pressed={included}
                              onClick={() => void act('room:equip', next, '本局携带已更新')}
                            >
                              {reason || (included ? '移除' : '携带')}
                            </button>
                          )}
                        </section>
                      );
                    })}
                </div>
              </>
            )}
            {tab === setup && policy && (
              <Settings
                current={policy}
                busy={busy}
                save={(rule) => void act('room:policy', rule, '已应用规则，所有玩家需重新携带并准备')}
              />
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}

function Settings({ current, save, busy }: { current: Policy; save: (p: Policy) => void; busy: boolean }) {
  const [rule, set] = useState(current);
  const custom = rule.tier === 'custom';
  return (
    <div className="growth-form">
      <label>
        道具模式
        <select
          value={rule.tier}
          onChange={(e) => {
            const tier = e.target.value as Policy['tier'];
            set({ ...rule, tier, limit: tiers[tier][1], points: tiers[tier][2] });
          }}
        >
          {Object.entries(tiers).map(([id, [name, n, dp]]) => (
            <option key={id} value={id}>
              {name}
              {id === 'custom' ? '' : ' · ' + n + ' 件 / ' + dp + ' 点'}
            </option>
          ))}
        </select>
      </label>
      <p>
        金币 {tiers[rule.tier][3]}% · 经验 {tiers[rule.tier][4]}% ·{' '}
        {rule.tier === 'fair'
          ? '计入正式战绩'
          : rule.tier === 'party' || custom
            ? '不累计荣誉'
            : '每种荣誉每日最多 3 次'}
      </p>
      {custom && (
        <div className="growth-entry">
          <label>
            件数上限
            <input
              type="number"
              min={0}
              max={15}
              value={rule.limit}
              onChange={(e) => set({ ...rule, limit: +e.target.value })}
            />
          </label>
          <label>
            点数上限
            <input
              type="number"
              min={0}
              max={50}
              value={rule.points}
              onChange={(e) => set({ ...rule, points: +e.target.value })}
            />
          </label>
        </div>
      )}
      {rule.tier !== 'fair' && (
        <>
          <label>
            <input type="checkbox" checked={rule.bots} onChange={(e) => set({ ...rule, bots: e.target.checked })} />
            机器人按真人平均点数随机携带
          </label>
          <label>
            <input type="checkbox" checked={rule.draft} onChange={(e) => set({ ...rule, draft: e.target.checked })} />
            随机四选一，启用选将道具
          </label>
          <strong>禁用道具</strong>
          <div className="growth-links">
            {catalog.map((i) => (
              <button
                key={i.id}
                disabled={current.unavailable?.includes(i.id)}
                aria-pressed={rule.banned.includes(i.id)}
                onClick={() => set({ ...rule, banned: toggle(rule.banned, i.id) })}
              >
                {i.label}
                {current.unavailable?.includes(i.id) ? ' · 不适用' : ''}
              </button>
            ))}
          </div>
        </>
      )}
      <p>同名限一件，群攻、装备、恢复和选将各限一件。保存后全员取消准备并清空本局携带。</p>
      <button disabled={busy} onClick={() => save(rule)}>
        应用到本房间
      </button>
    </div>
  );
}
