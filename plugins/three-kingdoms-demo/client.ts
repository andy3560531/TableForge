import type { GameClient } from '../../packages/protocol/index.ts';

const render: GameClient = (element, { view, paused, send, asset }) => {
  if (!view || typeof view !== 'object' || Array.isArray(view)) return;
  const image = document.createElement('img');
  image.src = asset('three-kingdoms-demo.background.table.svg');
  image.alt = '';
  image.width = 240;
  const status = document.createElement('p');
  status.textContent = `已有 ${view.count} 位玩家打招呼`;
  const button = document.createElement('button');
  button.textContent = '打招呼';
  button.disabled = paused || view.greeted === true;
  button.onclick = () => send('greet');
  element.replaceChildren(image, status, button);
  return () => element.replaceChildren();
};
export default render;
