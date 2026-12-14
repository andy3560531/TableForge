import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createInitialLoadGate, createStylesheetLoader } from '../plugins/three-kingdoms-duel/room-readiness.ts';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
type Table = { assets: string; state: number };

test('加载期间收到新状态时，等待最新画面的图片后才显示牌桌', async () => {
  const styles = deferred();
  const firstImages = deferred();
  const latestImages = deferred();
  const renders: number[] = [];
  let imageChecks = 0;
  const gate = createInitialLoadGate<Table>({
    key: value => value.assets,
    version: value => String(value.state),
    prepare: () => styles.promise,
    render: value => { renders.push(value.state); },
    visible: () => (++imageChecks === 1 ? firstImages.promise : latestImages.promise),
  });
  const first = gate.update({ assets: 'default', state: 1 }) as Promise<void>;
  assert.equal(gate.update({ assets: 'default', state: 2 }), first);
  styles.resolve();
  await flush();
  assert.deepEqual(renders, [2]);
  let ready = false;
  void first.then(() => { ready = true; });
  gate.update({ assets: 'default', state: 3 });
  firstImages.resolve();
  await flush();
  assert.deepEqual(renders, [2, 3]);
  assert.equal(ready, false);
  latestImages.resolve();
  await first;
  assert.equal(ready, true);
  assert.equal(gate.update({ assets: 'default', state: 4 }), undefined);
  assert.deepEqual(renders, [2, 3, 4]);
  gate.dispose();
});

test('切换素材包时旧加载任务不会显示旧牌桌', async () => {
  const oldStyles = deferred();
  const newStyles = deferred();
  const renders: string[] = [];
  const gate = createInitialLoadGate<Table>({
    key: value => value.assets,
    version: value => String(value.state),
    prepare: value => value.assets === 'old' ? oldStyles.promise : newStyles.promise,
    render: value => { renders.push(value.assets); },
    visible: async () => {},
  });
  const old = gate.update({ assets: 'old', state: 1 }) as Promise<void>;
  const current = gate.update({ assets: 'new', state: 2 }) as Promise<void>;
  await old;
  oldStyles.resolve();
  await flush();
  assert.deepEqual(renders, []);
  newStyles.resolve();
  await current;
  assert.deepEqual(renders, ['new']);
  gate.dispose();
});

test('素材加载超时后显示最新状态，迟到的加载结果不会重复渲染', async () => {
  const styles = deferred();
  const renders: number[] = [];
  const gate = createInitialLoadGate<Table>({
    key: value => value.assets,
    version: value => String(value.state),
    prepare: () => styles.promise,
    render: value => { renders.push(value.state); },
    visible: async () => {},
    timeoutMs: 10,
  });
  const ready = gate.update({ assets: 'default', state: 1 }) as Promise<void>;
  gate.update({ assets: 'default', state: 2 });
  await ready;
  assert.deepEqual(renders, [2]);
  styles.resolve();
  await flush();
  assert.deepEqual(renders, [2]);
  gate.dispose();
});

test('样式表加载失败可回退，切换地址时不再等待旧地址', async () => {
  const dom = new JSDOM('', { url: 'http://localhost/' });
  const link = dom.window.document.createElement('link');
  const loader = createStylesheetLoader();
  const first = loader.load(link, '/one.css');
  assert.equal(loader.load(link, '/one.css'), first);
  link.dispatchEvent(new dom.window.Event('error'));
  await first;
  const old = loader.load(link, '/two.css');
  const current = loader.load(link, '/three.css');
  await old;
  let ready = false;
  void current.then(() => { ready = true; });
  await flush();
  assert.equal(ready, false);
  link.dispatchEvent(new dom.window.Event('load'));
  await current;
  assert.equal(ready, true);
  loader.dispose();
  dom.window.close();
});
