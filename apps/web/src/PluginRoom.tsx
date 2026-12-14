import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameRoom, GameRoomProps } from '@tableforge/protocol';
import { LoadingScreen } from './LoadingScreen.tsx';

export function PluginRoom(props: GameRoomProps) {
  const target = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const controller = useRef<ReturnType<GameRoom> | null>(null);
  const updateSerial = useRef(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const { clientUrl } = props.game;
  function updateRoom(room: ReturnType<GameRoom>, value: GameRoomProps) {
    const serial = ++updateSerial.current;
    try {
      const ready = room.update(value);
      if (!ready) { setStatus('ready'); return; }
      setStatus('loading');
      void Promise.resolve(ready).then(() => {
        if (controller.current === room && updateSerial.current === serial) setStatus('ready');
      }, () => {
        if (controller.current === room && updateSerial.current === serial) setStatus('failed');
      });
    } catch {
      if (controller.current === room && updateSerial.current === serial) setStatus('failed');
    }
  }
  useEffect(() => {
    let mounted = true;
    setStatus('loading');
    import(/* @vite-ignore */ clientUrl).then(module => {
      if (!mounted || !target.current) return;
      if (typeof module.mountRoom !== 'function') throw new Error('缺少插件房间入口');
      const mount: GameRoom = module.mountRoom;
      controller.current = mount(target.current);
      updateRoom(controller.current, latest.current);
    }).catch(() => { if (mounted) setStatus('failed'); });
    return () => {
      mounted = false;
      updateSerial.current++;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [clientUrl]);
  useLayoutEffect(() => {
    latest.current = props;
    if (controller.current) updateRoom(controller.current, props);
  }, [props]);
  return <>
    {status === 'loading' && <LoadingScreen message="正在准备游戏画面…"/>}
    {status === 'failed' && <p role="alert">插件房间加载失败。<button onClick={props.controls.leave}>返回大厅</button></p>}
    <div ref={target} hidden={status === 'failed'} inert={status === 'loading'} aria-hidden={status === 'loading' ? true : undefined}
      style={status === 'loading' ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}/>
  </>;
}
