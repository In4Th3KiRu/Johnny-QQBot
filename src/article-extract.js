// B 站专栏文章（read/cv<id>）的正文提取。
//
// 背景：B 站专栏页是 JS 壳，HTML 里抽不出正文；web_fetch 走 JSON 接口时又被
// 「请求过于频繁 -509」限流，模型只看到外壳或截断数据，只能拿标题/印象编内容。
// 这里统一把 cv 链接/文章 API 归一成公开的文章 JSON 接口，失败时给出明确错误，
// 绝不把「没拿到正文」伪装成「读过了」。
import { htmlToText } from './html-text.js';

export class ArticleFetchError extends Error {
  constructor(message, { code = null, retryable = false } = {}) {
    super(message);
    this.name = 'ArticleFetchError';
    this.code = code;
    this.retryable = Boolean(retryable);
  }
}

/**
 * 识别 B 站专栏链接 / 文章 API 链接，返回统一的文章接口地址。
 * @param {string} rawUrl
 * @returns {{kind:'bilibili-article', id:string, apiUrl:string, canonicalUrl:string} | null}
 */
export function parseArticleTarget(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? '').trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;
  let id = '';
  if (host === 'api.bilibili.com' && /^\/x\/article\/view\/?$/.test(pathname)) {
    id = String(parsed.searchParams.get('id') ?? '').trim();
  } else if (
    host === 'www.bilibili.com'
    || host === 'bilibili.com'
    || host === 'm.bilibili.com'
  ) {
    const match = pathname.match(/^\/read\/(?:cv|mobile\/cv)(\d+)\/?$/i);
    if (match) id = match[1];
    else if (/^\/read\/mobile\/?$/i.test(pathname)) id = String(parsed.searchParams.get('id') ?? '').trim();
  }
  if (!/^\d{1,15}$/.test(id)) return null;
  return {
    kind: 'bilibili-article',
    id,
    apiUrl: `https://api.bilibili.com/x/article/view?id=${id}`,
    canonicalUrl: `https://www.bilibili.com/read/cv${id}`,
  };
}

/**
 * 把 B 站文章接口 JSON 转成正文页；非 0 code 抛带 retryable 语义的错误。
 * @param {any} json
 * @returns {{title:string, author?:string, text:string, totalChars:number}}
 */
export function articleJsonToPage(json) {
  if (!json || typeof json !== 'object') {
    throw new ArticleFetchError('B站接口返回的不是可解析的数据');
  }
  const code = Number(json.code);
  if (!Number.isFinite(code) || code !== 0) {
    const apiMessage = String(json.message || '').trim();
    if (code === -509 || code === -412 || code === -799) {
      throw new ArticleFetchError(
        `B站接口限流（${code}${apiMessage ? ` ${apiMessage}` : ''}），正文没拿到`,
        { code, retryable: true },
      );
    }
    if (code === -404) {
      throw new ArticleFetchError('B站文章不存在或已删除（-404）', { code, retryable: false });
    }
    throw new ArticleFetchError(
      `B站接口返回错误（${Number.isFinite(code) ? code : '未知'}${apiMessage ? ` ${apiMessage}` : ''}）`,
      { code: Number.isFinite(code) ? code : null, retryable: false },
    );
  }
  const data = json.data && typeof json.data === 'object' ? json.data : {};
  const title = String(data.title || '').trim();
  const authorName = data.author && typeof data.author === 'object' ? String(data.author.name || '').trim() : '';
  const content = String(data.content || '');
  if (!content.trim()) {
    throw new ArticleFetchError('B站文章没有正文内容', { code: 0, retryable: false });
  }
  const text = htmlToText(content, { maxChars: Number.MAX_SAFE_INTEGER });
  if (!text) {
    throw new ArticleFetchError('B站文章正文解析为空', { code: 0, retryable: false });
  }
  return {
    title,
    ...(authorName ? { author: authorName } : {}),
    text,
    totalChars: text.length,
  };
}
