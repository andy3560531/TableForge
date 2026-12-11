import { renderResponseHint } from './response-hint.ts';

type Prompt = { id: string; text: string };
/** 提示层独立于牌桌重绘：等待响应期间停留，响应后飞回。 */
export function createResponseHintFlight(layer: HTMLElement) {
  let current: { id: string; node: HTMLElement; text: string } | null = null;
  const returning = new Set<HTMLElement>();
  let hiddenHints = new Set<HTMLElement>();
  let epoch = 0;
  function reset() {
    epoch++;
    current?.node.remove(); current = null;
    for (const node of returning) node.remove(); returning.clear();
    for (const hint of hiddenHints) hint.style.visibility = '';
    hiddenHints.clear();
  }
  function hide(hint: HTMLElement) { hint.style.visibility = 'hidden'; hiddenHints.add(hint); }
  function restore() {
    if (current || returning.size) return;
    for (const hint of hiddenHints) hint.style.visibility = '';
    hiddenHints.clear();
  }
  function update(prompt: Prompt | null, table: HTMLElement, hint: HTMLElement) {
    if (!layer.isConnected || !table.isConnected) return;
    const range = document.createRange();
    range.selectNodeContents(hint);
    const textRect = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
    const source = textRect && Number.isFinite(textRect.left) && Number.isFinite(textRect.top) && textRect.width > 0 && textRect.height > 0
      ? textRect : hint.getBoundingClientRect();
    const target = hint.getBoundingClientRect();
    const x = target.left + target.width / 2;
    const y = source.top + source.height / 2;
    const dx = source.left + source.width / 2 - x, dy = source.top + source.height / 2 - y;
    const position = 'translate(-50%, -50%)';
    const end = `${position} translate(${dx}px, ${dy}px) scale(.75)`;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const styles = getComputedStyle(table);
    const easing = styles.getPropertyValue('--response-flight-easing').trim() || 'cubic-bezier(.22,.75,.25,1)';
    const raw = styles.getPropertyValue('--response-flight-duration').trim();
    const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(raw);
    const duration = match ? Math.min(2000, Number(match[1]) * (match[2] === 's' ? 1000 : 1)) : 500;
    if (current && current.id !== prompt?.id) {
      const old = current.node; current = null;
      hide(hint); returning.add(old);
      const finish = () => { old.remove(); returning.delete(old); restore(); };
      if (reduced || !duration) finish();
      else {
        const token = epoch;
        const animation = old.animate([{ transform: position, opacity: 1 }, { transform: end, opacity: 0 }], { duration, easing, fill: 'forwards' });
        animation.onfinish = animation.oncancel = () => { if (token === epoch) finish(); };
      }
    }
    if (!prompt) { if (returning.size) hide(hint); else restore(); return; }
    hide(hint);
    if (current?.id === prompt.id) {
      if (current.text !== prompt.text) { current.text = prompt.text; renderResponseHint(current.node, prompt.text); }
      current.node.style.left = x + 'px'; current.node.style.top = y + 'px';
      return;
    }
    const node = document.createElement('div'); node.className = 'duel-response-flight';
    node.setAttribute('role', 'status'); node.setAttribute('aria-live', 'polite');
    renderResponseHint(node, prompt.text);
    node.style.left = x + 'px'; node.style.top = y + 'px'; node.style.transform = position;
    layer.append(node); current = { id: prompt.id, node, text: prompt.text };
    if (!reduced && duration) node.animate([{ transform: end, opacity: 1 }, { transform: position, opacity: 1 }], { duration, easing });
  }
  return { update, reset };
}
