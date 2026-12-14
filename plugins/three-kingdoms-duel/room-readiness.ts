/** 首屏加载有上限，缺失素材或网络异常时仍允许使用已有回退样式。 */
export const ROOM_READY_TIMEOUT_MS = 12000;

type PendingStyle = { url: string; ready: Promise<void>; finish(): void };

/** 样式仍由素材包提供；监听加载和失败，不重复设置相同的地址。 */
export function createStylesheetLoader() {
  const pending = new Map<HTMLLinkElement, PendingStyle>();
  return {
    load(link: HTMLLinkElement, url: string) {
      const previous = pending.get(link);
      if (previous?.url === url) return previous.ready;
      previous?.finish();
      let finish = () => {};
      const ready = new Promise<void>(resolve => {
        finish = () => {
          link.removeEventListener('load', finish);
          link.removeEventListener('error', finish);
          resolve();
        };
        link.addEventListener('load', finish, { once: true });
        link.addEventListener('error', finish, { once: true });
      });
      pending.set(link, { url, ready, finish });
      link.href = url;
      return ready;
    },
    dispose() { for (const item of pending.values()) item.finish(); pending.clear(); },
  };
}

function imageReady(image: HTMLImageElement): Promise<void> {
  if (typeof image.decode === 'function') return image.decode().catch(() => {});
  if (image.complete) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => { image.removeEventListener('load', finish); image.removeEventListener('error', finish); resolve(); };
    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
  });
}

/** 等待实际显示节点引用的图片及 CSS 背景，而不预加载整包素材。 */
export async function waitForVisibleImages(root: ShadowRoot) {
  const document = root.ownerDocument;
  const view = document.defaultView;
  if (!view) return;
  const urls = new Set<string>();
  const tasks: Promise<unknown>[] = [];
  const readUrls = (value: string) => {
    const pattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g;
    for (const match of value.matchAll(pattern)) {
      const source = (match[1] ?? match[2] ?? match[3] ?? '').trim();
      if (!source) continue;
      try { urls.add(new URL(source, document.baseURI).href); } catch { /* 无效素材沿用 CSS 回退。 */ }
    }
  };
  const properties = ['background-image', 'border-image-source', 'mask-image', 'content'];
  for (const node of root.querySelectorAll<HTMLElement>('*')) {
    if (!node.getClientRects().length) continue;
    if (node instanceof view.HTMLImageElement && node.src) tasks.push(imageReady(node));
    for (const pseudo of [null, '::before', '::after']) {
      const styles = view.getComputedStyle(node, pseudo);
      for (const property of properties) readUrls(styles.getPropertyValue(property));
    }
  }
  for (const url of urls) {
    const image = new view.Image();
    image.src = url;
    tasks.push(imageReady(image));
  }
  if (document.fonts?.ready) tasks.push(document.fonts.ready);
  await Promise.allSettled(tasks);
}

type GateOptions<T> = {
  key(value: T): string | null;
  version(value: T): string;
  prepare(value: T): Promise<unknown>;
  render(value: T, preparing: boolean): void;
  visible(): Promise<unknown>;
  timeoutMs?: number;
};

/** 加载期间接收最新状态；切换牌桌或释放插件后，旧任务不能再次显示。 */
export function createInitialLoadGate<T>(options: GateOptions<T>) {
  let latest: T;
  let latestVersion = '';
  let version = 0;
  let readyKey: string | null = null;
  let disposed = false;
  type Task = { key: string; done: boolean; renderedVersion: number; timer: ReturnType<typeof setTimeout>;
    promise: Promise<void>; resolve(): void; reject(error: unknown): void };
  let active: Task | null = null;
  function cancel() {
    if (!active) return;
    const task = active; active = null; task.done = true; clearTimeout(task.timer); task.resolve();
  }
  function finish(task: Task) {
    if (active !== task || task.done || disposed) return;
    task.done = true; clearTimeout(task.timer);
    try {
      if (task.renderedVersion !== version) options.render(latest, true);
      readyKey = task.key; active = null; task.resolve();
    } catch (error) { active = null; task.reject(error); }
  }
  return {
    update(value: T): void | Promise<void> {
      if (disposed) return;
      latest = value;
      const nextVersion = options.version(value);
      if (nextVersion !== latestVersion) { latestVersion = nextVersion; version++; }
      const key = options.key(value);
      if (!key) { cancel(); readyKey = null; options.render(value, false); return; }
      if (readyKey === key) { cancel(); options.render(value, false); return; }
      if (active?.key === key) return active.promise;
      cancel();
      let resolve!: () => void, reject!: (error: unknown) => void;
      const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
      const task: Task = { key, done: false, renderedVersion: -1, promise, resolve, reject,
        timer: setTimeout(() => finish(task), options.timeoutMs ?? ROOM_READY_TIMEOUT_MS) };
      active = task;
      void (async () => {
        await options.prepare(value);
        while (active === task && !task.done && !disposed) {
          const current = version;
          options.render(latest, true);
          task.renderedVersion = current;
          await options.visible();
          if (version === current) { finish(task); return; }
        }
      })().catch(error => {
        if (active !== task || task.done || disposed) return;
        task.done = true; clearTimeout(task.timer); active = null; task.reject(error);
      });
      return promise;
    },
    dispose() { disposed = true; cancel(); },
  };
}
