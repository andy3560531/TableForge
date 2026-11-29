import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { GameInfo, Reply } from '@tableforge/protocol';

type Upgrade = {
  gameId: string;
  name: string;
  currentVersion: string;
  incomingVersion: string;
};

type Props = {
  connected: boolean;
  login(password: string): Promise<Reply<string>>;
  logout(): void;
};

export function Maintenance({ connected, login, logout }: Props) {
  const [open, setOpen] = useState(false);
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<File | null>(null);
  const [upgrade, setUpgrade] = useState<Upgrade | null>(null);
  useEffect(() => {
    if (!connected) {
      setCredential('');
      setSelected(null);
      setUpgrade(null);
    }
  }, [connected]);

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
    setMessage('');
    setOpen(false);
  }

  return <>
    <button className="secondary" aria-expanded={open} disabled={busy} onClick={() => open ? close() : setOpen(true)}>设置</button>
    {open && <section className="panel stack settings" aria-label="服务端设置">
      <h2>服务端设置</h2>
      {credential ? <form className="stack" onSubmit={install}>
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
      </form> : <form className="stack" onSubmit={authenticate}>
        <label>维护密码<input name="maintenancePassword" type="password" required maxLength={128} autoComplete="current-password" /></label>
        <button disabled={!connected || busy}>进入服务端设置</button>
      </form>}
      {message && <p role="status">{message}</p>}
    </section>}
  </>;
}
