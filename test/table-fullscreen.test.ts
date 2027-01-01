import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createTableFullscreen } from '../plugins/three-kingdoms-duel/fullscreen.ts';

function fixture() {
  const { window } = new JSDOM('<main></main>');
  const doc = window.document;
  const host = doc.querySelector('main')!;
  const root = host.attachShadow({ mode: 'open' });
  const mount = () => {
    const control = createTableFullscreen(host, root);
    root.append(control.button);
    return control;
  };
  return { window, doc, host, root, mount };
}

test('在稳定的房间容器上全屏，响应系统退出，回到准备区仅退出本房间的全屏', async () => {
  const { window, doc, host, mount } = fixture();
  let current: Element | null = null;
  const change = (element: Element | null) => {
    current = element;
    doc.dispatchEvent(new window.Event('fullscreenchange'));
  };
  Object.defineProperty(doc, 'fullscreenElement', { get: () => current });
  host.requestFullscreen = async function(options) {
    assert.equal(options?.navigationUI, 'hide');
    change(this);
  };
  doc.exitFullscreen = async () => change(null);
  const control = mount();
  const { button } = control;
  button.click();
  await Promise.resolve();
  assert.equal(doc.fullscreenElement, host);
  assert.equal(button.getAttribute('aria-label'), '退出全屏');
  change(null);
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  button.click();
  await Promise.resolve();
  button.click();
  await Promise.resolve();
  assert.equal(doc.fullscreenElement, null);
  button.click();
  await Promise.resolve();
  control.reset();
  assert.equal(doc.fullscreenElement, null);
  change(doc.documentElement);
  control.dispose();
  assert.equal(doc.fullscreenElement, doc.documentElement);
  window.close();
});

test('支持 WebKit 前缀的设备使用原生全屏并同步系统状态', async () => {
  const { window, doc, host, mount } = fixture();
  let current: HTMLElement | null = null;
  Object.defineProperty(doc, 'webkitFullscreenElement', { get: () => current });
  Object.assign(host, { webkitRequestFullscreen() { current = host; } });
  Object.assign(doc, { webkitExitFullscreen() { current = null; } });
  const control = mount();
  control.button.click();
  await Promise.resolve();
  assert.equal(control.button.getAttribute('aria-pressed'), 'true');
  current = null;
  doc.dispatchEvent(new window.Event('webkitfullscreenchange'));
  assert.equal(control.button.title, '进入全屏');
  control.button.click();
  await Promise.resolve();
  control.button.click();
  await Promise.resolve();
  assert.equal(current, null);
  control.dispose();
  window.close();
});

test('iPhone 缺少接口或浏览器拒绝全屏时给出可关闭的操作指引，不误显示退出全屏', async () => {
  for (const apple of [true, false]) {
    const { window, host, root, mount } = fixture();
    if (apple) Object.defineProperty(window.navigator, 'userAgent', { value: 'iPhone Safari' });
    else host.requestFullscreen = async () => { throw new Error('Denied'); };
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    const control = mount();
    control.button.click();
    await Promise.resolve();
    const dialog = root.querySelector('dialog[open]')!;
    assert.match(dialog.textContent!, apple ? /Safari.*隐藏工具栏.*添加到主屏幕/ : /Chrome/);
    assert.equal(control.button.getAttribute('aria-pressed'), 'false');
    assert.equal(control.button.disabled, false);
    dialog.querySelector('button')!.click();
    assert.equal(root.querySelector('dialog'), null);
    control.dispose();
    window.close();
  }
});
