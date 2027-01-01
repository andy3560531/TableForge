type WebKitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?(): void | Promise<void>;
};
type WebKitHost = HTMLElement & { webkitRequestFullscreen?(): void | Promise<void> };

// The room host survives table redraws and contains the animation and dialog layers.
export function createTableFullscreen(host: WebKitHost, root: ShadowRoot) {
  const doc: WebKitDocument = host.ownerDocument;
  const win = doc.defaultView!;
  const nav = win.navigator as Navigator & { standalone?: boolean };
  const apple = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = nav.standalone || win.matchMedia?.('(display-mode: standalone)').matches;
  const standard = typeof host.requestFullscreen === 'function' && doc.fullscreenEnabled !== false;
  const prefixed = typeof host.webkitRequestFullscreen === 'function' && doc.webkitFullscreenEnabled !== false;
  const active = () => (doc.fullscreenElement ?? doc.webkitFullscreenElement) === host;
  const button = doc.createElement('button');
  button.className = 'duel-fullscreen';
  button.type = 'button';
  const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(icon.namespaceURI, 'path');
  icon.append(path);
  const label = doc.createElement('span');
  button.append(icon, label);
  button.oncontextmenu = e => e.stopPropagation();
  let help: HTMLDialogElement | undefined;
  let disposed = false;

  function sync() {
    const on = active();
    button.title = on ? '退出全屏' : '进入全屏';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(on));
    label.textContent = on ? '退出全屏' : '全屏';
    path.setAttribute('d', on ? 'M3 9h6V3 M15 3v6h6 M3 15h6v6 M15 21v-6h6'
      : 'M3 9V3h6 M15 3h6v6 M3 15v6h6 M15 21h6v-6');
    if (on) help?.remove();
  }

  function showHelp() {
    if (disposed || !button.isConnected || help?.isConnected) return;
    const dialog = doc.createElement('dialog');
    help = dialog;
    dialog.className = 'duel-fullscreen-help';
    dialog.setAttribute('aria-label', '全屏显示帮助');
    const title = doc.createElement('strong');
    const tips = doc.createElement('p');
    const more = doc.createElement('p');
    if (active()) {
      title.textContent = '请使用系统按钮退出全屏';
      tips.textContent = '可尝试手机的返回手势，或按键盘上的 Esc 键。';
    } else if (standalone) {
      title.textContent = '已在独立窗口中运行';
      tips.textContent = '当前设备无法进一步隐藏系统栏。可将手机横过来，扩大牌桌的可用宽度。';
    } else if (apple) {
      title.textContent = '在 Safari 中放大牌桌';
      tips.textContent = '当前浏览器无法直接全屏。在 Safari 中点地址栏旁的「页面菜单」→「更多」→「隐藏工具栏」。';
      more.textContent = '下次游玩前，可点「分享」→「添加到主屏幕」。如果有「作为网页 App 打开」，请开启它，再从主屏幕图标进入。';
    } else {
      title.textContent = '浏览器未允许全屏';
      tips.textContent = '请使用系统浏览器或 Chrome 直接打开游戏，退出其他弹窗后再点「全屏」。';
    }
    const close = doc.createElement('button');
    close.type = 'button';
    close.textContent = '返回牌桌';
    close.onclick = () => { dialog.remove(); button.focus({ preventScroll: true }); };
    dialog.oncancel = () => dialog.remove();
    dialog.append(title, tips);
    if (more.textContent) dialog.append(more);
    dialog.append(close);
    root.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  async function exit() {
    if (doc.exitFullscreen) return doc.exitFullscreen();
    return doc.webkitExitFullscreen?.();
  }

  button.onclick = async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (active()) await exit();
      else if (standard) await host.requestFullscreen({ navigationUI: 'hide' });
      else if (prefixed) await host.webkitRequestFullscreen!();
      else showHelp();
      if ((disposed || !button.isConnected) && active()) await exit();
    } catch {
      showHelp();
    } finally {
      button.disabled = false;
      sync();
    }
  };
  function reset() {
    help?.remove();
    if (active()) void exit().catch(sync);
  }
  sync();
  doc.addEventListener('fullscreenchange', sync);
  doc.addEventListener('webkitfullscreenchange', sync);
  doc.addEventListener('webkitfullscreenerror', showHelp);
  return {
    button, reset,
    dispose() {
      disposed = true;
      doc.removeEventListener('fullscreenchange', sync);
      doc.removeEventListener('webkitfullscreenchange', sync);
      doc.removeEventListener('webkitfullscreenerror', showHelp);
      reset();
    },
  };
}
