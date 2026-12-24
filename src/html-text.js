// HTML → 可读正文。
//
// 为什么需要：web_fetch 原来把整页 HTML 原样丢给模型，而 6000 字符的预算经常
// 连 `<head>` 里的 meta / title / 内联脚本都装不下，正文一个字都进不了上下文
// （实测 9game.cn 的文章页就是这种：6000 字符里 130 个标签，全在 head 里）。
// 这个模块只做一件事：把标签、脚本、样式、导航壳子去掉，留下段落文本。

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', bull: '•',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  copy: '©', reg: '®', trade: '™', times: '×', divide: '÷', deg: '°',
  euro: '€', pound: '£', yen: '¥', sect: '§', para: '¶', dagger: '†',
  frac12: '½', frac14: '¼', plusmn: '±', ne: '≠', le: '≤', ge: '≥',
};

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (whole, body) => {
    if (body[0] === '#') {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const code = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      return whole;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

/** 取 <title>，取不到就返回空串。 */
export function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html ?? ''));
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}

// 整块丢弃：里面的内容不是正文，或者是"读不了但很占字符"的东西。
const DROP_BLOCKS = [
  'head', 'script', 'style', 'noscript', 'template', 'svg', 'canvas',
  'iframe', 'nav', 'footer', 'form', 'aside', 'button', 'select',
];

const BLOCK_TAGS = 'p|div|section|article|main|h[1-6]|li|tr|table|ul|ol|dl|dt|dd|blockquote|pre|figure|figcaption|header|hr';

function stripDroppedBlocks(html) {
  let out = html;
  for (const tag of DROP_BLOCKS) {
    // 不跨块匹配（避免吃掉后面的正文），但允许内部有嵌套同名标签的常见深度。
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    let prev;
    do {
      prev = out;
      out = out.replace(re, ' ');
    } while (out !== prev);
    // 自闭合 / 未闭合的残留标签
    out = out.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), ' ');
  }
  return out;
}

export function htmlToText(html, { maxChars = 12000 } = {}) {
  const source = String(html ?? '');
  if (!source.trim()) return '';
  let body = source;
  const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(source);
  if (bodyMatch) body = bodyMatch[1];
  body = stripDroppedBlocks(body);

  // 注释、条件注释、CDATA 一律去掉。
  body = body.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ');

  // 块级边界换行；<br> 与 <li> 单独处理，保留可读的列表结构。
  body = body.replace(/<br\s*\/?>/gi, '\n');
  body = body.replace(/<li\b[^>]*>/gi, '\n- ');
  body = body.replace(new RegExp(`<\\/(?:${BLOCK_TAGS})\\s*>`, 'gi'), '\n');
  body = body.replace(new RegExp(`<(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n');

  // 剩下的标签（a/span/strong/img/...）直接去掉；图片用占位符表示，免得正文里凭空多出空格。
  body = body.replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*>/gi, ' [$1] ');
  body = body.replace(/<[^>]+>/g, ' ');

  body = decodeEntities(body);

  const lines = body
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u00a0\u3000]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  // 去重相邻重复行（移动端页面常把同一段渲染两遍）。
  const kept = [];
  for (const line of lines) {
    if (kept.length && kept[kept.length - 1] === line) continue;
    kept.push(line);
  }

  const text = kept.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars)}` : text;
}
