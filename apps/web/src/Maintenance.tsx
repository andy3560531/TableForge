import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { GameInfo, Reply } from '@tableforge/protocol';

type Upgrade = {
  gameId: string;
  name: string;
  currentVersion: string;
  incomingVersion: string;
};

type AssetPack = { id: string; name: string; version: string; gameId: string };
type AssetPacks = { packs: AssetPack[]; selected: Record<string, string>; games?: { id: string; name: string }[]; error?: string };

type Props = {
  connected: boolean;
  games: GameInfo[];
  login(password: string): Promise<Reply<string>>;
  logout(): void;
};

export function Maintenance({ connected, games, login, logout }: Props) {
  const [open, setOpen] = useState(false);
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<File | null>(null);
  const [upgrade, setUpgrade] = useState<Upgrade | null>(null);
  const [packs, setPacks] = useState<AssetPack[]>([]);
  const [activePacks, setActivePacks] = useState<Record<string, string>>({});
  const [assetGames, setAssetGames] = useState<{ id: string; name: string }[]>([]);
  const [assetGame, setAssetGame] = useState('');
  const [chosenPack, setChosenPack] = useState('');
  const [assetFile, setAssetFile] = useState<File | null>(null);
  useEffect(() => {
    if (!connected) {
      setCredential('');
      setSelected(null);
      setUpgrade(null);
      setPacks([]);
      setAssetGames([]);
      setActivePacks({});
      setAssetGame('');
      setAssetFile(null);
    }
  }, [connected]);

  function acceptPacks(result: AssetPacks) {
    setPacks(result.packs);
    setActivePacks(result.selected ?? {});
    if (result.games) setAssetGames(result.games);
  }

  const availableGames = Array.from(new Map([...packs.map(pack => ({ id: pack.gameId, name: pack.gameId })), ...assetGames, ...games]
    .map(game => [game.id, game])).values());
  const currentGame = availableGames.some(game => game.id === assetGame) ? assetGame : availableGames[0]?.id ?? '';
  const activePack = activePacks[currentGame] ?? '';
  useEffect(() => { setChosenPack(activePack); }, [currentGame, activePack]);

  useEffect(() => {
    if (!credential) return;
    const abort = new AbortController();
    void fetch('/api/maintenance/asset-packs', {
      headers: { Authorization: 'Bearer ' + credential }, signal: abort.signal,
    }).then(async response => {
      const result = await response.json() as AssetPacks;
      if (response.status === 401) setCredential('');
      if (!response.ok) throw new Error(result.error ?? '无法读取素材包');
      acceptPacks(result);
    }).catch(error => {
      if (!abort.signal.aborted) setMessage(error instanceof Error ? error.message : '无法读取素材包');
    });
    return () => abort.abort();
  }, [credential]);

  async function uploadAssets(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage('');
    try {
      if (!assetFile || !assetFile.name.toLowerCase().endsWith('.zip')) throw new Error('请选择 ZIP 素材包');
      if (assetFile.size > 64 * 1024 * 1024) throw new Error('ZIP 素材包不能超过 64 MiB');
      const response = await fetch('/api/maintenance/asset-packs', {
        method: 'POST', headers: { 'Content-Type': 'application/zip', Authorization: 'Bearer ' + credential }, body: assetFile,
      });
      const result = await response.json() as AssetPacks;
      if (response.status === 401) setCredential('');
      if (!response.ok) throw new Error(result.error ?? '素材包导入失败');
      acceptPacks(result);
      setAssetFile(null);
      form.reset();
      setMessage('素材包已导入或升级；已启用的素材包会自动更新。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '素材包导入失败');
    } finally { setBusy(false); }
  }

  async function selectAssets(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/maintenance/asset-packs/selection', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + credential },
        body: JSON.stringify({ gameId: currentGame, id: chosenPack || null }),
      });
      const result = await response.json() as AssetPacks;
      if (response.status === 401) setCredential('');
      if (!response.ok) throw new Error(result.error ?? '素材包切换失败');
      acceptPacks(result);
      setMessage('素材包已切换。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '素材包切换失败');
    } finally { setBusy(false); }
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get('maintenancePassword') ?? '');
    form.reset();
    setBusy(true);
    setMessage('');
    try {
      const response = await login(password);
      if (!response.ok) throw new Error(response.error);
      setCredential(response.data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '维护登录失败');
    } finally {
      setBusy(false);
    }
  }

  async function install(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage('');
    try {
      if (!selected || !selected.name.toLowerCase().endsWith('.zip')) {
        throw new Error('请选择 ZIP 插件包');
      }
      if (selected.size > 9 * 1024 * 1024) throw new Error('ZIP 文件不能超过 9 MiB');
      const response = await fetch('/api/maintenance/plugins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip', Authorization: 'Bearer ' + credential,
          ...(upgrade ? { 'X-Confirm-Plugin-Upgrade': 'yes' } : {}),
        },
        body: selected,
      });
      const result = await response.json() as { game?: GameInfo; error?: string; upgrade?: Upgrade; upgraded?: boolean };
      if (response.status === 409 && result.upgrade) {
        setUpgrade(result.upgrade);
        return;
      }
      setUpgrade(null);
      if (response.status === 401) setCredential('');
      if (!response.ok || !result.game) throw new Error(result.error ?? '安装失败');
      setMessage(result.upgraded
        ? `${result.game.name} 已升级至 ${result.game.version}，可以创建新房间。`
        : `${result.game.name} 已加载，可以创建该类型的房间。`);
      setSelected(null);
      form.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '安装失败');
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (credential) logout();
    setCredential('');
    setSelected(null);
    setUpgrade(null);
    setPacks([]);
    setAssetGames([]);
    setActivePacks({});
    setAssetGame('');
    setAssetFile(null);
    setMessage('');
    setOpen(false);
  }

  return <>
    <button className="secondary" aria-expanded={open} disabled={busy} onClick={() => open ? close() : setOpen(true)}>设置</button>
    {open && <section className="panel stack settings" aria-label="服务端设置">
      <h2>服务端设置</h2>
      {credential ? <><form className="stack" onSubmit={install}>
        <label>插件 ZIP 包<input type="file" accept=".zip" disabled={busy}
          onChange={event => {
            setSelected(event.currentTarget.files?.[0] ?? null);
            setUpgrade(null);
            setMessage('');
          }}/></label>
        {upgrade ? <div className="notice stack" role="group" aria-label="确认插件升级">
          <p><strong>{upgrade.name}</strong> 当前运行 {upgrade.currentVersion}，待安装 {upgrade.incomingVersion}。</p>
          <p>确认后将结束此游戏的所有对局并关闭房间，玩家返回大厅。其他游戏不受影响。</p>
          <div className="actions">
            <button disabled={!connected || busy || !selected}>{busy ? '正在升级…' : '确认升级'}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => setUpgrade(null)}>取消升级</button>
          </div>
        </div> : <>
          <p>请选择 TableForge 插件 ZIP。只安装可信来源的插件。</p>
          <button disabled={!connected || busy || !selected}>{busy ? '正在安装…' : '加载插件'}</button>
        </>}
      </form>
      <hr />
      <h3>素材包</h3>
      <p>素材包按游戏管理，对本服务的所有玩家生效；未提供的素材使用游戏默认素材。ZIP 上限为 64 MiB。</p>
      <label>选择游戏<select value={currentGame} disabled={busy || !availableGames.length} onChange={event => setAssetGame(event.currentTarget.value)}>
        {!availableGames.length && <option value="">暂无游戏</option>}
        {availableGames.map(game => <option key={game.id} value={game.id}>{game.name}</option>)}
      </select></label>
      <form className="stack" onSubmit={uploadAssets}>
        <label>素材包 ZIP<input type="file" accept=".zip" disabled={busy}
          onChange={event => setAssetFile(event.currentTarget.files?.[0] ?? null)}/></label>
        <p>素材包的游戏归属由包内清单决定；导入后可在对应游戏下查看。</p>
        <button disabled={!connected || busy || !assetFile}>{busy ? '处理中…' : '导入素材包'}</button>
      </form>
      <form className="stack" onSubmit={selectAssets}>
        <label>当前素材包<select value={chosenPack} disabled={busy} onChange={event => setChosenPack(event.currentTarget.value)}>
          <option value="">游戏默认素材</option>
          {packs.filter(pack => pack.gameId === currentGame).map(pack => <option key={pack.id} value={pack.id}>{pack.name} · {pack.version}</option>)}
        </select></label>
        <button disabled={!connected || busy || !currentGame || chosenPack === activePack}>应用素材包</button>
      </form></> : <form className="stack" onSubmit={authenticate}>
        <label>维护密码<input name="maintenancePassword" type="password" required maxLength={128} autoComplete="current-password" /></label>
        <button disabled={!connected || busy}>进入服务端设置</button>
      </form>}
      {message && <p role="status">{message}</p>}
    </section>}
  </>;
}
