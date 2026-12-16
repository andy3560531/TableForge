/** 平台统一管理可见性和连接恢复；宿主应用也可以通过 setVisible 接入生命周期。 */
export type RecoveryStatus = 'hidden' | 'syncing' | 'ready';
export type RecoveryState = { status: RecoveryStatus; generation: number };
type Revisioned = { revision?: number };

/** 系统休眠或移动端冻结时，生命周期事件可能被跳过；长时间停顿后补做同步。 */
export function createWakeMonitor(options: { now(): number; visible(): boolean; refresh(): void; thresholdMs?: number }) {
  let last = options.now();
  return {
    reset() { last = options.now(); },
    check() {
      const now = options.now();
      const elapsed = now - last;
      last = now;
      if (elapsed >= (options.thresholdMs ?? 3000) && options.visible()) options.refresh();
    },
  };
}

export function createSessionRecovery<T extends Revisioned>(options: {
  visible: boolean;
  fetchSnapshot(): Promise<T>;
  applySnapshot(snapshot: T): void;
  onState(state: RecoveryState): void;
  retryMs?: number;
}) {
  let visible = options.visible;
  let authenticated = false;
  let disposed = false;
  let attempt = 0;
  let generation = 0;
  let revision = -1;
  let state: RecoveryStatus = visible ? 'syncing' : 'hidden';
  let buffered: T | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  const snapshotRevision = (snapshot: T) => snapshot.revision ?? -1;
  function cancel() {
    attempt++;
    inFlight = false;
    buffered = null;
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function setState(next: RecoveryStatus) {
    if (state === next) return;
    state = next;
    options.onState({ status: state, generation });
  }
  function apply(snapshot: T) {
    const next = snapshotRevision(snapshot);
    if (next >= 0 && next <= revision) return;
    if (next >= 0) revision = next;
    options.applySnapshot(snapshot);
  }
  function sync() {
    if (disposed || !visible || !authenticated || inFlight || timer) return;
    setState('syncing');
    inFlight = true;
    const token = ++attempt;
    void options.fetchSnapshot().then(snapshot => {
      if (disposed || token !== attempt || !visible || !authenticated) return;
      inFlight = false;
      const latest = buffered && snapshotRevision(buffered) > snapshotRevision(snapshot) ? buffered : snapshot;
      buffered = null;
      apply(latest);
      generation++;
      state = 'ready';
      options.onState({ status: state, generation });
    }).catch(() => {
      if (disposed || token !== attempt || !visible || !authenticated) return;
      inFlight = false;
      timer = setTimeout(() => { timer = null; sync(); }, options.retryMs ?? 1500);
    });
  }
  return {
    setVisible(next: boolean) {
      if (disposed || next === visible) return false;
      visible = next;
      cancel();
      setState(visible ? 'syncing' : 'hidden');
      if (visible) sync();
      return true;
    },
    /** 页面从缓存恢复时可能错过隐藏事件，因此强制重新获取快照。 */
    refresh() {
      if (disposed || !visible || inFlight) return;
      cancel(); setState('syncing'); sync();
    },
    authenticated() {
      if (disposed) return;
      cancel(); authenticated = true; revision = -1;
      setState(visible ? 'syncing' : 'hidden');
      sync();
    },
    disconnected() {
      if (disposed) return;
      cancel(); authenticated = false; revision = -1;
      setState(visible ? 'syncing' : 'hidden');
    },
    receive(snapshot: T) {
      if (disposed || !visible || !authenticated) return;
      if (state === 'ready') { apply(snapshot); return; }
      if (!buffered || snapshotRevision(snapshot) > snapshotRevision(buffered)) buffered = snapshot;
    },
    isReady() { return !disposed && visible && authenticated && state === 'ready'; },
    dispose() { disposed = true; cancel(); authenticated = false; },
  };
}
