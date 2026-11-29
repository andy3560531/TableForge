import { useEffect, useRef, useState } from 'react';
import type { GameRoom, GameRoomProps } from '@tableforge/protocol';

export function PluginRoom(props: GameRoomProps) {
  const target = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const controller = useRef<ReturnType<GameRoom> | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const { clientUrl } = props.game;
  useEffect(() => {
    let mounted = true;
    import(/* @vite-ignore */ clientUrl).then(module => {
      if (!mounted || !target.current) return;
      if (typeof module.mountRoom !== 'function') throw new Error('缺少插件房间入口');
      const mount: GameRoom = module.mountRoom;
      controller.current = mount(target.current);
      controller.current.update(latest.current);
      setStatus('ready');
    }).catch(() => { if (mounted) setStatus('failed'); });
    return () => {
      mounted = false;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [clientUrl]);
  useEffect(() => {
    latest.current = props;
    try {
      controller.current?.update(props);
    } catch {
      setStatus('failed');
    }
  }, [props]);
  return <>
    {status === 'loading' && <p role="status">正在加载游戏房间…</p>}
    {status === 'failed' && <p role="alert">插件房间加载失败。<button onClick={props.controls.leave}>返回大厅</button></p>}
    <div ref={target} hidden={status === 'failed'}/>
  </>;
}
