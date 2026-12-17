import type { TargetLine } from './model.ts';

/** 在独立演示层按牌桌的实际位置绘制，不占用牌桌布局或阻塞结算。 */
export function animateTargetLines(layer: HTMLElement, panels: ReadonlyMap<string, HTMLElement>, events: readonly TargetLine[]) {
  if (!layer.isConnected) return;
  for (const event of events) {
    const source = panels.get(event.sourceId);
    if (!source?.isConnected) continue;
    const from = source.getBoundingClientRect();
    const x = from.left + from.width / 2, y = from.top + from.height / 2;
    for (const id of event.targetIds) {
      const target = panels.get(id);
      if (!target?.isConnected || id === event.sourceId) continue;
      const to = target.getBoundingClientRect();
      const dx = to.left + to.width / 2 - x, dy = to.top + to.height / 2 - y;
      const distance = Math.hypot(dx, dy);
      if (!Number.isFinite(distance) || distance < 1) continue;
      const line = document.createElement('div'); line.className = 'duel-target-line'; line.setAttribute('aria-hidden', 'true');
      Object.assign(line.style, { position: 'fixed', left: `${x}px`, top: `${y}px`, width: `${distance}px`,
        height: 'var(--target-line-width, 3px)', pointerEvents: 'none', transformOrigin: 'left center',
        transform: `translateY(-50%) rotate(${Math.atan2(dy, dx)}rad)` });
      const stroke = document.createElement('span'); stroke.className = 'duel-target-line-stroke';
      Object.assign(stroke.style, { display: 'block', width: '100%', height: '100%', borderRadius: '999px', transformOrigin: 'left center',
        background: 'var(--target-line-background, linear-gradient(to right, transparent, white 55%, white))',
        boxShadow: 'var(--target-line-shadow, 0 0 3px #0009)' });
      line.append(stroke); layer.append(line);
      const durationSetting = getComputedStyle(line).getPropertyValue('--target-line-duration').trim();
      const durationMatch = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(durationSetting);
      const duration = durationMatch ? Number(durationMatch[1]) * (durationMatch[2] === 's' ? 1000 : 1) : 850;
      const motion = stroke.animate([
        { transform: 'scaleX(0)', opacity: 0, offset: 0 },
        { transform: 'scaleX(1)', opacity: 1, offset: .45 },
        { transform: 'scaleX(1)', opacity: 1, offset: .68 },
        { transform: 'scaleX(1)', opacity: 0, offset: 1 },
      ], { duration, easing: 'ease-out', fill: 'forwards' });
      motion.onfinish = motion.oncancel = () => line.remove();
    }
  }
}
