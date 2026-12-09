import assert from 'node:assert/strict';
import test from 'node:test';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { renderMarkdown } from '../plugins/three-kingdoms-duel/markdown.ts';

test('武将详情渲染 Markdown 并保留普通换行', () => {
  const purifier = createDOMPurify(new JSDOM('').window as unknown as Parameters<typeof createDOMPurify>[0]);
  const html = renderMarkdown('# 标题\n\n**重要**\n下一行\n\n- 一\n- 二', purifier);
  assert.match(html, /<h1>标题<\/h1>/);
  assert.match(html, /<strong>重要<\/strong><br>/);
  assert.match(html, /<ul>[\s\S]*<li>一<\/li>/);
});

test('武将详情过滤脚本、事件属性和危险链接', () => {
  const purifier = createDOMPurify(new JSDOM('').window as unknown as Parameters<typeof createDOMPurify>[0]);
  const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[危险](javascript:alert(1))', purifier);
  assert.doesNotMatch(html, /<script|<img|onerror|javascript:/i);
});
