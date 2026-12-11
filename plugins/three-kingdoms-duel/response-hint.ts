/** 将提示里的扑克牌花色与点数一起着色，其他文字保留原样。 */
export function renderResponseHint(node: HTMLElement, text: string) {
  node.replaceChildren();
  const pattern = /([♥♦♠♣])\s*(10|[2-9AJQK1])?/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    node.append(document.createTextNode(text.slice(offset, start)));
    const face = document.createElement('span');
    face.className = 'duel-response-face ' + ('♥♦'.includes(match[1]) ? 'red' : 'black');
    face.textContent = match[0];
    node.append(face);
    offset = start + match[0].length;
  }
  node.append(document.createTextNode(text.slice(offset)));
}
