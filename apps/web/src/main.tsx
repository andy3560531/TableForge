import { Progression } from './Progression.tsx';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import type { GameClient, GameInfo, Json, Reply, RoomSummary, Session, Snapshot } from '@tableforge/protocol';
import './style.css';
import './lobby.css';
import { Maintenance } from './Maintenance.tsx';
import { PluginRoom } from './PluginRoom.tsx';
import { LoadingScreen } from './LoadingScreen.tsx';
import { Lobby, LobbyHeader } from './Lobby.tsx';
import { createSessionRecovery, createWakeMonitor } from './session-recovery.ts';
import type { RecoveryState } from './session-recovery.ts';

const socket = io({ autoConnect: false });
const sessionKey = 'tableforge.session';
type Send = (event: string, payload?: unknown) => Promise<boolean>;

function assetUrl(game: GameInfo, filename: string) {
  const base = game.assetBase + encodeURIComponent(filename);
  return game.assetRevision === undefined ? base : base + '?v=' + encodeURIComponent(String(game.assetRevision));
}

function request<T>(event: string, payload: unknown) {
  return socket.timeout(5000).emitWithAck(event, payload) as Promise<Reply<T>>;
}

function RoomForm({ game, room, onSave }: {
  game: GameInfo;
  room?: RoomSummary;
  onSave: (payload: Record<string, unknown>) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = fields.get('password');
    onSave({
      gameId: game.id,
      name: fields.get('name'),
      modeId: fields.get('modeId'),
      password: room && !password && !fields.has('clearPassword') ? undefined : password,
    });
    event.currentTarget.querySelector<HTMLInputElement>('[name=password]')!.value = '';
  }
  return <form className="stack" onSubmit={submit}>
    <label>房间名<input name="name" required maxLength={50} defaultValue={room?.name ?? '我的房间'}/></label>
    <label>游戏模式<select name="modeId" defaultValue={room?.modeId ?? (game.id === 'three-kingdoms-duel' && game.modes.some(mode => mode.id === 'identity') ? 'identity' : game.modes[0].id)}>
      {game.modes.map(mode => <option key={mode.id} value={mode.id}>{mode.label} · {mode.minPlayers === mode.maxPlayers ? mode.maxPlayers : `${mode.minPlayers}–${mode.maxPlayers}`} 人</option>)}
    </select></label>
    <label>{room ? '新房间密码（留空保持不变）' : '房间密码（选填）'}<input name="password" type="password" maxLength={128} autoComplete="new-password"/></label>
    {room?.locked && <label className="check"><input type="checkbox" name="clearPassword"/>留空并移除原密码</label>}
    <button>{room ? '保存房间设置' : '创建房间'}</button>
  </form>;
}

function Table({ game, room, send }: { game: GameInfo; room: NonNullable<Snapshot['room']>; send: Send }) {
  const element = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<{ render: GameClient }>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setClient(undefined);
    setError('');
    import(/* @vite-ignore */ game.clientUrl).then(module => {
      if (typeof module.default !== 'function') throw new Error('游戏界面入口无效');
      if (current) setClient({ render: module.default });
    }).catch(() => { if (current) setError('游戏界面加载失败，请刷新后重试。'); });
    return () => { current = false; };
  }, [game.clientUrl]);
  useEffect(() => {
    if (!client || !element.current) return;
    try {
      return client.render(element.current, {
        view: room.view, paused: room.phase === 'paused',
        asset: filename => assetUrl(game, filename),
        send: (action: Json) => { void send('match:action', { matchId: room.matchId, action }); },
      });
    } catch {
      setError('游戏界面无法显示当前状态。');
    }
  }, [client, game.assetBase, game.assetRevision, room.view, room.phase, room.matchId, send]);
  return <>{error && <p role="alert">{error}</p>}{!client && !error && <p>正在加载牌桌…</p>}<div ref={element}/></>;
}

function App() {
  const [connected, setConnected] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [message, setMessage] = useState('');
  const [gameId, setGameId] = useState('');
  const [busy, setBusy] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [restoring, setRestoring] = useState(() => !!localStorage.getItem(sessionKey));
  const [recovery, setRecovery] = useState<RecoveryState>(() => ({ status: document.hidden ? 'hidden' : 'syncing', generation: 0 }));
  const recoveryController = useRef<ReturnType<typeof createSessionRecovery<Snapshot>> | null>(null);
  if (!recoveryController.current) recoveryController.current = createSessionRecovery<Snapshot>({
    visible: !document.hidden,
    async fetchSnapshot() {
      const connectionId = socket.id;
      const reply = await request<Snapshot>('snapshot:sync', null);
      if (!reply.ok) throw new Error(reply.error);
      if (!connectionId || socket.id !== connectionId) throw new Error('连接已变化');
      return reply.data;
    },
    applySnapshot(next) {
      setSnapshot(next);
      if (next.notice) setMessage(next.notice);
    },
    onState: setRecovery,
  });
  const authPending = useRef<string | undefined>(undefined);
  const currentToken = useRef(localStorage.getItem(sessionKey));
  const authenticate = useRef(async (payload: Record<string, unknown>) => {
    const connectionId = socket.id;
    if (!connectionId || authPending.current === connectionId) return;
    authPending.current = connectionId;
    setBusy(true);
    setMessage('');
    try {
      const result = await request<Session>('auth', payload);
      if (socket.id !== connectionId) return;
      if (!result.ok) {
        if (payload.kind === 'resume') {
          currentToken.current = null;
          if (localStorage.getItem(sessionKey) === payload.token) localStorage.removeItem(sessionKey);
          setSession(null);
          setSnapshot(null);
        }
        throw new Error(result.error);
      }
      currentToken.current = result.data.token;
      localStorage.setItem(sessionKey, result.data.token);
      setSession(result.data);
      setSignedIn(true);
      recoveryController.current!.authenticated();
    } catch (error) {
      if (socket.id === connectionId) {
        if (payload.kind === 'resume') setRestoring(false);
        setMessage(error instanceof Error ? error.message : '登录失败，请刷新重试');
      }
    } finally {
      if (authPending.current === connectionId) {
        authPending.current = undefined;
        setBusy(false);
      }
    }
  });

  useEffect(() => {
    function connect() {
      setConnected(true);
      if (currentToken.current) void authenticate.current({ kind: 'resume', token: currentToken.current });
    }
    function disconnect() { recoveryController.current!.disconnected(); setConnected(false); setSignedIn(false); }
    function update(next: Snapshot) {
      wake.check();
      recoveryController.current!.setVisible(!document.hidden);
      if (next.notice) setMessage(next.notice);
      recoveryController.current!.receive(next);
    }
    function superseded() {
      recoveryController.current!.disconnected();
      currentToken.current = null;
      setRestoring(false);
      setSignedIn(false);
      setSession(null);
      setSnapshot(null);
      setMessage('此游客已在另一个连接登录。刷新页面可再次登录。');
    }
    socket.on('connect', connect).on('disconnect', disconnect).on('snapshot', update)
      .on('superseded', superseded).on('problem', setMessage);
    const wake = createWakeMonitor({ now: Date.now, visible: () => !document.hidden,
      refresh: () => recoveryController.current!.refresh() });
    const visibility = () => { wake.reset(); recoveryController.current!.setVisible(!document.hidden); };
    const pagehide = () => { wake.reset(); recoveryController.current!.setVisible(false); };
    const pageshow = (event: PageTransitionEvent) => {
      wake.reset();
      const changed = recoveryController.current!.setVisible(!document.hidden);
      if (event.persisted && !document.hidden && !changed) recoveryController.current!.refresh();
    };
    const focus = () => wake.check();
    const online = () => { if (!document.hidden && socket.connected) recoveryController.current!.refresh(); };
    const watchdog = setInterval(() => wake.check(), 1000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pagehide);
    window.addEventListener('pageshow', pageshow);
    window.addEventListener('focus', focus);
    window.addEventListener('online', online);
    socket.connect();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', pagehide);
      window.removeEventListener('pageshow', pageshow);
      window.removeEventListener('focus', focus);
      window.removeEventListener('online', online);
      clearInterval(watchdog);
      recoveryController.current!.disconnected();
      socket.off('connect', connect).off('disconnect', disconnect).off('snapshot', update)
        .off('superseded', superseded).off('problem', setMessage).disconnect();
    };
  }, []);

  useEffect(() => {
    if (!restoring) return;
    if (session && snapshot) { setRestoring(false); return; }
    const timeout = setTimeout(() => setRestoring(false), 12000);
    return () => clearTimeout(timeout);
  }, [restoring, session, snapshot]);

  const send: Send = async (event, payload = null) => {
    if (!socket.connected || !signedIn || !recoveryController.current!.isReady()) return false;
    setMessage('');
    try {
      const response = await request(event, payload);
      if (!response.ok) throw new Error(response.error);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '操作失败');
      return false;
    }
  };
  async function logout(confirmGuestLoss: boolean) {
    if (!session || !(await send('account:logout', { confirmGuestLoss }))) return false;
    if (localStorage.getItem(sessionKey) === session.token) localStorage.removeItem(sessionKey);
    currentToken.current = null;
    recoveryController.current!.disconnected();
    setSignedIn(false);
    setRestoring(false);
    setSession(null);
    setSnapshot(null);
    setGameId('');
    setShowLogin(true);
    setMessage('已退出登录');
    return true;
  }
  function login(kind: 'register' | 'recover', event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void authenticate.current({ kind, login:form.get('login') ?? '', nickname: form.get('nickname'), id: form.get('id'), password: form.get('password') });
  }
  const room = snapshot?.room;
  const game = snapshot?.games.find(item => item.id === gameId) ?? snapshot?.games.find(item => item.id === 'three-kingdoms-duel') ?? snapshot?.games[0];
  const roomGame = snapshot?.games.find(item => item.id === room?.gameId);
  const member = room?.members.find(item => item.id === session?.id);
  const host = room?.hostId === session?.id;
  const mode = roomGame?.modes.find(item => item.id === room?.modeId);
  const waiting = room?.phase === 'waiting';
  const canStart = !!room && !!mode && room.count >= mode.minPlayers && room.members.every(item => item.ready && item.online);
  if (restoring && (!session || !snapshot)) return <LoadingScreen message="正在恢复游戏连接…"/>;
  if (session && recovery.status !== 'ready') return <LoadingScreen message={connected ? '正在同步游戏状态…' : '正在重新连接…'}/>;
  const maintenanceLogin = (password: string) => request<string>('maintenance:auth', password);
  const maintenanceLogout = () => { if (socket.connected) void request('maintenance:logout', null).catch(() => {}); };
  if (room && roomGame?.roomUi === 'plugin' && snapshot) {
    return <main className={room.phase === 'waiting' ? 'plugin-waiting-shell' : 'plugin-table-shell'}>{room.phase === 'waiting' && session && <LobbyHeader session={session} profile={snapshot.profile} connected={connected} games={snapshot.games} maintenanceLogin={maintenanceLogin} maintenanceLogout={maintenanceLogout}/>}{waiting && session && <Progression key={room.id} snapshot={snapshot} session={session} send={send} message={message}/>}<PluginRoom key={`${room.id}:${recovery.generation}`} room={room} game={roomGame} player={snapshot.me}
      connected={signedIn} message={message}
      asset={filename => assetUrl(roomGame, filename)} controls={{
        configure: settings => { void send('room:configure', settings); },
        ready: ready => { void send('room:ready', ready); },
        start: () => { void send('match:start'); },
        finish: () => { void send('match:finish'); },
        leave: () => { void send('room:leave'); },
        addBot: () => { void send('room:add-bot'); },
        removeBot: id => { void send('room:remove-bot', id); },
        removePlayer: id => { void send('room:remove-player', id); },
        fillBots: () => { void send('room:fill-bots'); },
        play: action => send('match:action', { matchId: room.matchId, action }),
      }}/></main>;
  }
  if (snapshot && session && !room) return <Lobby snapshot={snapshot} session={session} connected={connected} signedIn={signedIn} message={message} game={game} setGameId={setGameId} send={send} logout={logout} maintenanceLogin={maintenanceLogin} maintenanceLogout={maintenanceLogout} />;
  return <main>
    <header><div className="brand">TableForge</div><div className="header-actions">
      <span className={connected ? 'online' : 'offline'}>{connected ? '已连接' : '连接中'}</span>
      <Maintenance connected={connected} games={snapshot?.games ?? []} login={password => request<string>('maintenance:auth', password)}
        logout={() => { if (socket.connected) void request('maintenance:logout', null).catch(() => {}); }}/>
    </div></header>
    {message && <p className="notice" role="status">{message}</p>}
    {session && <details className="identity"><summary>{session.nickname} · 游客身份</summary><p>游客 ID <code>{session.id}</code></p>
      <p>{session.recoveryEnabled ? '请保存游客 ID，可配合密码在其他设备找回。' : '此游客依靠当前浏览器的会话凭证恢复。'}</p></details>}
    {!session && !snapshot ? <section className="panel login">
      <h1>进入大厅</h1>
      <form className="stack" onSubmit={event => login('register', event)}>
        <label>昵称<input name="nickname" required maxLength={30}/></label>
        <label>登录名（选填）<input name="login" autoComplete="username" minLength={3} maxLength={24} placeholder="留空可先以游客身份体验"/></label>
        <label>密码（设置登录名时至少 8 位）<input name="password" type="password" maxLength={128} autoComplete="new-password"/></label>
        <button disabled={!connected || busy}>创建账号并进入</button>
      </form>
      <details open={showLogin} onToggle={event => setShowLogin(event.currentTarget.open)}><summary>登录已有账号 / 找回游客</summary><form className="stack" onSubmit={event => login('recover', event)}>
        <label>登录名或游客 ID<input autoComplete="username" name="id" required maxLength={36}/></label>
        <label>密码<input name="password" required maxLength={128} type="password" autoComplete="current-password"/></label>
        <button disabled={!connected || busy}>登录</button>
      </form></details>
    </section> : !snapshot ? <p>正在获取大厅状态…</p> : <fieldset disabled={!signedIn}>
      {room ? <section className="panel stack">
        <div className="row"><div><h1>{room.name}</h1><p>{roomGame?.name} · {mode?.label} · {room.count}/{room.capacity} 人</p></div>
          <button className="secondary" onClick={() => void send('room:leave')}>{host ? '解散房间' : '退出房间'}</button></div>
        {room.phase === 'paused' && <p className="notice">对局暂停，等待断线玩家重连。</p>}
        <ul className="players">{room.members.map(item => <li key={item.id}>
          <span>{item.nickname}{item.id === room.hostId ? '（房主）' : ''}{item.bot ? '（机器人）' : ''}</span>
          <span>{item.botTakeover ? '机器人托管中' : !item.online ? '等待重连' : waiting ? item.ready ? '已准备' : '待准备' : '在线'}</span>
          {host && waiting && item.id !== room.hostId && <button type="button" onClick={() => void send(item.bot ? 'room:remove-bot' : 'room:remove-player', item.id)}>移除</button>}
        </li>)}</ul>
        {waiting ? <>
          <div className="actions">
            <button onClick={() => void send('room:ready', !member?.ready)}>{member?.ready ? '取消准备' : '准备'}</button>
            {host && <button disabled={!canStart} onClick={() => void send('match:start')}>开始游戏</button>}
            {host && roomGame?.botSupported && <>
              <button type="button" disabled={room.count >= room.capacity} onClick={() => void send('room:add-bot')}>添加机器人</button>
              <button type="button" disabled={!mode || room.count >= mode.minPlayers} onClick={() => void send('room:fill-bots')}>补足最低人数</button>
            </>}
          </div>
          {host && roomGame && <details><summary>修改房间设置</summary><RoomForm key={`${room.id}:${room.modeId}:${room.name}:${room.locked}`} game={roomGame} room={room} onSave={payload => void send('room:configure', payload)}/></details>}
        </> : <>
          {roomGame && <Table key={`${room.matchId}:${recovery.generation}`} game={roomGame} room={room} send={send}/>}
          {host && <button className="secondary" disabled={room.phase === 'paused'} onClick={() => void send('match:finish')}>结束本局</button>}
        </>}
      </section> : <div className="layout">
        <section className="panel"><h1>大厅</h1>
          {!snapshot.rooms.length && <p>目前没有房间。</p>}
          <ul className="rooms">{snapshot.rooms.map(item => {
            const selected = snapshot.games.find(game => game.id === item.gameId);
            return <li key={item.id}><div><strong>{item.name}</strong><p>{selected?.name} · {selected?.modes.find(mode => mode.id === item.modeId)?.label} · {item.count}/{item.capacity} 人{item.locked ? ' · 密码房' : ''}</p></div>
              <form className="join" onSubmit={event => {
                event.preventDefault();
                void send('room:join', { id: item.id, password: new FormData(event.currentTarget).get('password') ?? '' });
              }}>
                {item.locked && <input aria-label={`${item.name}的密码`} name="password" required type="password" placeholder="房间密码" maxLength={128}/>}
                <button disabled={item.phase !== 'waiting' || item.count >= item.capacity}>{item.phase === 'waiting' ? '加入' : '游戏中'}</button>
              </form>
            </li>;
          })}</ul>
        </section>
        <section className="panel stack"><h2>创建房间</h2>
          {game ? <><label>游戏<select value={game.id} onChange={event => setGameId(event.target.value)}>
            {snapshot.games.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label><RoomForm key={game.id} game={game} onSave={payload => void send('room:create', payload)}/></> : <p>服务器尚未加载游戏插件。</p>}
        </section>
      </div>}
    </fieldset>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<App/>);
