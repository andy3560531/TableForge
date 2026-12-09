import DOMPurify from 'dompurify';
import { marked } from 'marked';

// 素材包来自外部，解析 Markdown 后只保留安全的文本排版标签。
export function renderMarkdown(text: string, purifier = DOMPurify): string {
  const html = marked.parse(text, { async: false, breaks: true, gfm: true });
  return purifier.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['href', 'title', 'align'],
  });
}
