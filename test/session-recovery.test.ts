import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createSessionRecovery, createWakeMonitor } from '../apps/web/src/session-recovery.ts';

type View = { revision: number; value: string };
function fixture(visible = true) {
  const requests: { resolve(value: View): void; reject(error: Error): void }[] = [];
  const applied: View[] = [];
  const states: string[] = [];
  const controller = createSessionRecovery<View>({ visible, retryMs: 5,
    fetchSnapshot: () => new Promise<View>((resolve, reject) => requests.push({ resolve, reject })),
    applySnapshot: snapshot => applied.push(snapshot),
    onState: state => states.push(`${state.status}:${state.generation}`),
  });
  return { controller, requests, applied, states };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test('恢复时请求快照，合并较新推送并丢弃过期状态', async () => {
  const { controller: c, requests, applied, states } = fixture();
  c.authenticated();
  requests[0].resolve({ revision: 1, value: '初始' }); await flush();
  assert.equal(c.isReady(), true);
  c.setVisible(false);
  assert.equal(c.isReady(), false);
  c.receive({ revision: 2, value: '后台消息' });
  assert.deepEqual(applied.map(view => view.value), ['初始']);
  c.setVisible(true);
  c.receive({ revision: 4, value: '较新推送' });
  requests[1].resolve({ revision: 3, value: '同步快照' }); await flush();
  assert.deepEqual(applied.map(view => view.value), ['初始', '较新推送']);
  c.receive({ revision: 3, value: '过期推送' });
  c.receive({ revision: 5, value: '后续事件' });
  assert.deepEqual(applied.map(view => view.value), ['初始', '较新推送', '后续事件']);
  assert.deepEqual(states, ['ready:1', 'hidden:1', 'syncing:1', 'ready:2']);
  c.dispose();
});

test('断线或再次隐藏后旧同步请求失效，重连允许新服务序号', async () => {
  const { controller: c, requests, applied } = fixture();
  c.authenticated();
  c.setVisible(false);
  requests[0].resolve({ revision: 99, value: '已过期的同步' }); await flush();
  assert.equal(applied.length, 0);
  c.setVisible(true);
  c.disconnected(); c.authenticated();
  requests[1].resolve({ revision: 100, value: '旧连接' });
  requests[2].resolve({ revision: 1, value: '新连接' }); await flush();
  assert.deepEqual(applied.map(view => view.value), ['新连接']);
  assert.equal(c.isReady(), true);
  c.dispose();
});

test('同步失败时保持不可操作，自动重试并在成功后恢复', async () => {
  const { controller: c, requests, applied } = fixture();
  c.authenticated();
  requests[0].reject(new Error('超时')); await flush();
  assert.equal(c.isReady(), false);
  await delay(20);
  assert.equal(requests.length, 2);
  requests[1].resolve({ revision: 7, value: '成功' }); await flush();
  assert.equal(c.isReady(), true);
  assert.equal(applied[0].value, '成功');
  c.dispose();
});

test('重复前台信号不会重复同步，缓存页面恢复可主动重新同步', async () => {
  const { controller: c, requests, applied } = fixture(false);
  c.authenticated(); assert.equal(requests.length, 0);
  assert.equal(c.setVisible(true), true);
  assert.equal(c.setVisible(true), false);
  c.refresh();
  assert.equal(requests.length, 1);
  requests[0].resolve({ revision: 1, value: '首次' }); await flush();
  c.refresh();
  requests[1].resolve({ revision: 2, value: '缓存恢复' }); await flush();
  assert.equal(applied.at(-1)?.value, '缓存恢复');
  c.dispose();
});

test('普通失焦不触发同步，错过生命周期事件的长时间冻结会触发同步', () => {
  let now = 0, visible = true, refreshes = 0;
  const wake = createWakeMonitor({ now: () => now, visible: () => visible, refresh: () => { refreshes++; } });
  now = 1000; wake.check();
  now = 2000; wake.check(); assert.equal(refreshes, 0);
  now = 6000; wake.check(); assert.equal(refreshes, 1);
  visible = false; now = 11000; wake.check(); assert.equal(refreshes, 1);
  visible = true; wake.reset(); now = 12000; wake.check(); assert.equal(refreshes, 1);
});
