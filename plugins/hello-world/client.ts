import type { GameClient } from '../../packages/protocol/index.ts';

const render: GameClient = (element, { view, paused, send }) => {
  const title = document.createElement('h2');
  title.textContent = 'Hello, TableForge!';
  const count = document.createElement('p');
  count.textContent = `全房间已收到 ${view} 次问候`;
  const button = document.createElement('button');
  button.textContent = '发送 Hello';
  button.disabled = paused;
  button.addEventListener('click', () => send('hello'));
  element.replaceChildren(title, count, button);
  return () => element.replaceChildren();
};
export default render;
