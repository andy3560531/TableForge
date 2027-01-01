import { Progression } from './Progression.tsx';
import { tiers } from '@tableforge/protocol';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { GameInfo, Json, Reply, Session, Snapshot } from '@tableforge/protocol';
import { Maintenance } from './Maintenance.tsx';

type Send = (event: string, payload?: unknown) => Promise<boolean>;
type HeaderProps = { profile?:Snapshot['profile']; session: Session; connected: boolean; games: GameInfo[]; onLogout?(): void;
  maintenanceLogin(password: string): Promise<Reply<string>>; maintenanceLogout(): void };

export function LobbyHeader({ session, profile, connected, games, onLogout, maintenanceLogin, maintenanceLogout }: HeaderProps) {
  return <header className="lobby-top"><div className="lobby-logo"><span aria-hidden="true"/>TableForge</div>
    <nav aria-label="主导航"><span className="lobby-nav-current">游戏大厅</span><span className="lobby-nav-tagline">一起玩，刚刚好</span></nav>
    <div className="lobby-top-right"><span className={connected ? 'lobby-online' : 'lobby-offline'}>{connected ? '已连接' : '连接中'}</span>
      <Maintenance connected={connected} games={games} login={maintenanceLogin} logout={maintenanceLogout}/>
      {onLogout && <button type="button" className="lobby-logout" disabled={!connected} onClick={onLogout}>退出登录</button>}
      <details className="lobby-identity"><summary aria-label={`${session.nickname}，查看玩家资料`}><span className="lobby-avatar" aria-hidden="true">{Array.from(session.nickname)[0]}</span><span className="lobby-username"><strong>{session.nickname}</strong><small>查看玩家资料 ›</small></span></summary>
        <div className="lobby-identity-panel"><strong>玩家资料</strong><p>{session.nickname} · {profile?.login ?? '游客'}</p><p>玩家 ID　<code>{session.id}</code></p><p>{profile?.login ? '请使用登录名和密码跨设备登录。' : session.recoveryEnabled ? '请保存游客 ID，可配合密码在其他设备找回。' : '此游客依靠当前浏览器的会话凭证恢复。'}</p></div>
      </details>
    </div></header>;
}

function CreateRoom({ game, games, setGameId, onSave }: { game: GameInfo; games: GameInfo[];
  setGameId(id: string): void; onSave(payload: Record<string, unknown>): void }) {
  const initial = game.id === 'three-kingdoms-duel' && game.modes.some(mode => mode.id === 'identity') ? 'identity' : game.modes[0].id;
  const [modeId, setModeId] = useState(initial);
  const mode = game.modes.find(item => item.id === modeId);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave({ gameId: game.id, name: fields.get('name'), modeId, password: fields.get('password') });
  }
  return <form className="lobby-create-form" id="lobby-create-form" onSubmit={submit}>
    <label>房间名称<input name="name" defaultValue="我的房间" maxLength={50} required /></label>
    <label>游戏<select value={game.id} onChange={event => setGameId(event.currentTarget.value)}>{games.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>游戏模式<select value={modeId} onChange={event => setModeId(event.currentTarget.value)}>{game.modes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    {mode && <span className="lobby-hint">{mode.minPlayers === mode.maxPlayers ? mode.maxPlayers : `${mode.minPlayers} 至 ${mode.maxPlayers}`} 名玩家{game.botSupported ? '，可添加机器人' : ''}</span>}
    <label>房间密码（选填）<input name="password" type="password" maxLength={128} autoComplete="new-password" placeholder="留空则公开" /></label>
  </form>;
}

export function Lobby({ snapshot, session, connected, signedIn, message, game, setGameId, send, logout, maintenanceLogin, maintenanceLogout }: {
  snapshot: Snapshot; session: Session; connected: boolean; signedIn: boolean; message: string; game: GameInfo | undefined;
  setGameId(id: string): void; send: Send; logout(confirmGuestLoss: boolean): Promise<boolean>;
  maintenanceLogin(password: string): Promise<Reply<string>>; maintenanceLogout(): void;
}) {
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('all');
  const [status, setStatus] = useState('all');
  const [creating, setCreating] = useState(false);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const logoutDialog = useRef<HTMLDialogElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const login = snapshot.profile?.login;
  const guestAtRisk = !login && !session.recoveryEnabled;
  function askLogout() {
    setLogoutFailed(false);
    logoutDialog.current?.showModal();
  }
  async function confirmLogout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loggingOut) return;
    const confirmed = new FormData(event.currentTarget).has('confirmGuestLoss');
    setLoggingOut(true);
    setLogoutFailed(false);
    try {
      if (!await logout(confirmed)) setLogoutFailed(true);
    } finally {
      setLoggingOut(false);
    }
  }
  useEffect(() => {
    if (!creating || !dialog.current) return;
    dialog.current.showModal();
    return () => { if (dialog.current?.open) dialog.current.close(); };
  }, [creating]);
  const query = search.trim().toLocaleLowerCase();
  const rooms = snapshot.rooms.filter(item => item.gameId === game?.id && (item.name + ' ' + (item.hostNickname ?? '')).toLocaleLowerCase().includes(query) &&
    (modeFilter === 'all' || item.modeId === modeFilter) && (status === 'all' || item.phase === status));
  return <main className="lobby-page">
    <LobbyHeader session={session} profile={snapshot.profile} connected={connected} games={snapshot.games} onLogout={askLogout} maintenanceLogin={maintenanceLogin} maintenanceLogout={maintenanceLogout}/>
    <Progression snapshot={snapshot} session={session} send={send} message={message} onLogout={askLogout}/>
    <dialog ref={logoutDialog} className="lobby-dialog" aria-labelledby="logout-title" aria-describedby="logout-help"
      onCancel={event => { if (loggingOut) event.preventDefault(); }}
      onClose={event => event.currentTarget.querySelector('form')?.reset()}>
      <form onSubmit={confirmLogout}>
        <div className="lobby-dialog-head"><h2 id="logout-title">退出登录？</h2></div>
        <div className="lobby-dialog-body logout-body">
          <p id="logout-help">{guestAtRisk
            ? <>游客「{session.nickname}」未设置密码。退出后将无法找回这个身份及其金币、经验和道具。想保留进度，请先到个人中心绑定登录名和密码。</>
            : login
              ? <>退出后可使用登录名「{login}」和密码重新登录，游戏进度和资产会保留。</>
              : <>请先保存游客 ID <code>{session.id}</code>，退出后需要用它和密码找回「{session.nickname}」。</>}</p>
          {guestAtRisk && <label className="check"><input type="checkbox" name="confirmGuestLoss" required/>我知道退出后无法找回此游客</label>}
        </div>
        {logoutFailed && <p role="alert" className="lobby-dialog-notice">{message || '退出失败，请稍后重试'}</p>}
        <div className="lobby-dialog-footer">
          <button type="button" className="lobby-secondary" disabled={loggingOut} onClick={() => logoutDialog.current?.close()}>取消</button>
          <button type="submit" className="lobby-primary" disabled={!signedIn || loggingOut}>{loggingOut ? '正在退出…' : '确认退出'}</button>
        </div>
      </form>
    </dialog>
    <div className="lobby-shell"><div className="lobby-breadcrumb">TableForge <span>·</span> <b>游戏大厅</b></div>
      {message && <p className="lobby-notice" role="status">{message}</p>}
      <fieldset disabled={!signedIn} className="lobby-content"><aside className="game-rail"><div className="rail-heading"><h2>我的游戏架</h2><span>选择游戏</span></div>
        <div className="game-list">{snapshot.games.map((item, index) => <button type="button" key={item.id} className="game-tile" aria-pressed={game?.id === item.id} onClick={() => { setGameId(item.id); setModeFilter('all'); }}>
          <span className={'game-art game-art-' + (index % 3)} style={item.thumbnail ? { backgroundImage: `url(${JSON.stringify(item.assetBase + encodeURIComponent(item.thumbnail) + (item.assetRevision === undefined ? '' : '?v=' + encodeURIComponent(item.assetRevision)))})` } : undefined} aria-hidden="true">{item.thumbnail ? '' : ['♠', '中', '♥'][index % 3]}</span>
          <span className="game-copy"><strong>{item.name}</strong><small>已接入 · {item.modes.map(mode => mode.label).join(' · ')}</small></span><span className="game-arrow" aria-hidden="true">›</span></button>)}</div>
        {!snapshot.games.length && <p className="lobby-empty-games">服务器尚未加载游戏插件。</p>}
        <div className="rail-note"><strong>空位留给好朋友。</strong><p>找一个房间坐下，等大家一起来玩。</p><span aria-hidden="true">✳</span></div>
      </aside><section className="lobby-list"><div className="main-top"><div><div className="lobby-eyebrow">游戏大厅</div><h1>{game?.name ?? '选择游戏'}</h1><p>找一张喜欢的桌子，一起开局。</p></div><button type="button" className="lobby-primary" disabled={!game} onClick={() => setCreating(true)}>＋ 创建房间</button></div>
        <div className="lobby-feature"><div><small>桌游时间，到！</small><h2>今天和谁一起玩？</h2><p>挑一个房间，或者自己开一桌。</p></div><div className="feature-art" aria-hidden="true"><span>♥</span><span>♠</span><span>✦</span></div></div>
        <div className="lobby-list-header"><h2>正在展示 {game?.name ?? '游戏'} <span>{rooms.length} 间</span></h2><div className="lobby-toolbar"><label className="lobby-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="搜索房间或房主" aria-label="搜索房间或房主" value={search} onChange={event => setSearch(event.currentTarget.value)}/></label>
          <select aria-label="游戏模式" value={modeFilter} onChange={event => setModeFilter(event.currentTarget.value)}><option value="all">全部模式</option>{game?.modes.map(mode => <option key={mode.id} value={mode.id}>{mode.label}</option>)}</select>
          <select aria-label="房间状态" value={status} onChange={event => setStatus(event.currentTarget.value)}><option value="all">全部状态</option><option value="waiting">等待中</option><option value="playing">游戏中</option><option value="paused">已暂停</option></select></div></div>
        <ul className="lobby-rooms">{rooms.length === 0 ? <li className="lobby-empty"><strong>没有找到房间</strong><span>试试其他关键词，或者创建一张新桌。</span></li> : rooms.map(item => {
          const mode = game?.modes.find(entry => entry.id === item.modeId);
          const canJoin = item.phase === 'waiting' && item.count < item.capacity;
          return <li className="lobby-room" key={item.id}><div className="room-card-top"><span className={'room-badge' + (item.phase === 'waiting' ? '' : ' playing')}>● {item.phase === 'waiting' ? '等待中' : item.phase === 'paused' ? '已暂停' : '游戏中'}</span><span>{mode?.label ?? item.modeId}{item.itemTier && ' · '+tiers[item.itemTier][0]}</span></div>
            <h3>{item.name}</h3><p className="room-card-sub">{mode ? `${mode.minPlayers === mode.maxPlayers ? mode.maxPlayers : `${mode.minPlayers}–${mode.maxPlayers}`} 人对局` : `${item.capacity} 人房间`} · {item.locked ? '密码房间' : '公开房间'}</p>
            <div className="room-card-host"><span>{Array.from(item.hostNickname ?? '房')[0]}</span>房主 {item.hostNickname ?? '未知'}</div>
            <div className="room-card-bottom"><div className="seat-indicator" aria-label={`${item.count} / ${item.capacity} 人`}>{Array.from({ length: Math.min(item.capacity, 16) }, (_, i) => <i key={i} className={i >= item.count ? 'empty' : ''}/>)}<span>{item.count} / {item.capacity}</span></div>
              <form className="lobby-join" onSubmit={event => { event.preventDefault(); void send('room:join', { id: item.id, password: new FormData(event.currentTarget).get('password') ?? '' }); }}>
                {item.locked && canJoin && <input aria-label={`${item.name}的密码`} name="password" required type="password" placeholder="房间密码" maxLength={128}/>}
                <button disabled={!canJoin}>{canJoin ? '加入房间 ↗' : item.phase === 'waiting' ? '已满' : item.phase === 'paused' ? '已暂停' : '游戏中'}</button></form></div></li>;
        })}</ul>
      </section></fieldset>
    </div>
    {creating && game && <dialog ref={dialog} className="lobby-dialog" aria-labelledby="create-title" onCancel={event => { event.preventDefault(); setCreating(false); }}>
      <div className="lobby-dialog-head"><div><h2 id="create-title">创建房间</h2><p>先选好玩法，之后还可以在房间内调整。</p></div><button type="button" className="dialog-close" aria-label="关闭" onClick={() => setCreating(false)}>×</button></div>
      <div className="lobby-dialog-body"><CreateRoom key={game.id} game={game} games={snapshot.games} setGameId={setGameId} onSave={payload => { setCreatingBusy(true); void send('room:create', payload as Json).then(ok => { if (ok) setCreating(false); }).finally(() => setCreatingBusy(false)); }}/></div>
      {message && <p className="lobby-dialog-notice" role="alert">{message}</p>}
      <div className="lobby-dialog-footer"><button type="button" className="lobby-secondary" onClick={() => setCreating(false)}>取消</button><button type="submit" className="lobby-primary" form="lobby-create-form" disabled={!signedIn || creatingBusy}>{creatingBusy ? '创建中…' : '创建房间'}</button></div>
    </dialog>}
  </main>;
}
