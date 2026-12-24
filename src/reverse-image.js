// 反向图搜（以图搜人）——纯函数模块，不依赖 MCP/桥接，便于离线测试。
//
// 为什么选 Yandex：国内网络下无需 Key 的识图引擎里，百度 graph 接口要求 Acs-Token
// 反爬令牌（无令牌直接 {"status":1,"msg":"Reject"}），Bing 的 searchbyimage 在
// cn.bing.com 会被丢弃参数退化成普通搜索，Google Lens 直连超时。实测 yandex.ru 的
// images 上传接口（images/search?rpt=imageview&format=json）可以匿名拿到 cbirId，
// 再用 cbir_page=sites 取回「包含这张图的网页」，标题/摘要里通常就有人名。
//
// 输出只保留「页面标题/摘要/域名」，不猜测结论：认人交给调用方（视觉模型）结合
// 看到的画面判断，避免把错误名字当成事实写进群里。

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const UPLOAD_REQUEST = JSON.stringify({
  blocks: [{ block: 'b-page_type_search-by-image__link' }]
});

const MAX_SITES = 8;
const MAX_DESC = 300;

function unescapeHtmlEntities(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    // Yandex 的标题里会用 &#x27; 这种十六进制实体（Dirty Harry 梗图那条就是这样）。
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    // &amp; 放最后，避免把 &amp;quot; 这类二次转义提前解开。
    .replace(/&amp;/g, '&');
}

/**
 * 从 text[start] 处的 `{` 开始，按括号配对截出一个 JSON 对象文本。
 * 需要它是因为结果页把整页数据塞在 HTML 属性里，正则匹配不了嵌套结构。
 */
function sliceJsonObject(text, start) {
  if (text[start] !== '{') return '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
}

function parseJsonAt(text, key) {
  const idx = text.indexOf(`"${key}":`);
  if (idx < 0) return null;
  const brace = text.indexOf('{', idx);
  if (brace < 0) return null;
  const raw = sliceJsonObject(text, brace);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 上传图片到 Yandex，拿到 cbirId。
 * .ru 实测可用；.com 会返回 smart captcha 空壳页，因此 .ru 为主、.com 兜底。
 */
async function yandexUpload(buf, mimeType, host, timeoutMs) {
  const url = new URL(`${host}/images/search`);
  url.searchParams.set('rpt', 'imageview');
  url.searchParams.set('format', 'json');
  url.searchParams.set('request', UPLOAD_REQUEST);
  const form = new FormData();
  form.append('upfile', new Blob([buf], { type: mimeType || 'image/jpeg' }), 'blob');
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      'user-agent': UA,
      accept: 'application/json, text/plain, */*',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8,ru;q=0.6',
      origin: host,
      referer: `${host}/images/`
    },
    body: form,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await res.text();
  if (/SmartCaptcha|smart-captcha/i.test(text)) {
    throw new Error('触发了 Yandex 人机验证');
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`上传返回的不是 JSON（HTTP ${res.status}）`);
  }
  const params = json?.blocks?.[0]?.params;
  const cbirId = params?.cbirId;
  if (!cbirId) throw new Error('上传未返回 cbirId');
  return { cbirId, originalImageUrl: params?.originalImageUrl || '' };
}

/** 取「包含这张图的网页」列表 + 自动打的内容标签。 */
async function yandexSites(cbirId, host, timeoutMs) {
  const url = new URL(`${host}/images/search`);
  url.searchParams.set('rpt', 'imageview');
  url.searchParams.set('cbir_id', cbirId);
  url.searchParams.set('cbir_page', 'sites');
  const res = await fetch(url.toString(), {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8,ru;q=0.6'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`结果页 HTTP ${res.status}`);
  const html = unescapeHtmlEntities(await res.text());
  const sitesBlock = parseJsonAt(html, 'cbirSites');
  const tagsBlock = parseJsonAt(html, 'cbirTags');

  const tags = Array.isArray(tagsBlock?.tags)
    ? tagsBlock.tags.map((t) => clip(t?.text, 40)).filter(Boolean).slice(0, 12)
    : [];

  const seen = new Set();
  const sites = [];
  for (const item of Array.isArray(sitesBlock?.sites) ? sitesBlock.sites : []) {
    const title = clip(item?.title, 160);
    const link = String(item?.url ?? '').trim();
    if (!title || !link || seen.has(link)) continue;
    seen.add(link);
    sites.push({
      title,
      description: clip(item?.description, MAX_DESC),
      domain: clip(item?.domain, 60),
      url: link
    });
    if (sites.length >= MAX_SITES) break;
  }
  return { tags, sites };
}

/**
 * 以图搜图。返回结构化数据，不写结论。
 * @param {Buffer} buf 图片二进制
 * @param {string} mimeType 例如 image/jpeg
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<{engine: string, host: string, tags: string[], sites: object[], warnings: string[]}>}
 */
export async function identifyImage(buf, mimeType = 'image/jpeg', options = {}) {
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || 20000);
  if (!buf || !buf.length) throw new Error('图片内容为空');
  const warnings = [];
  let lastError = null;
  for (const host of ['https://yandex.ru', 'https://yandex.com']) {
    try {
      const up = await yandexUpload(buf, mimeType, host, timeoutMs);
      const { tags, sites } = await yandexSites(up.cbirId, host, timeoutMs);
      if (!sites.length) warnings.push('识图成功，但没有找到包含这张图的网页');
      return { engine: 'yandex', host, cbirId: up.cbirId, tags, sites, warnings };
    } catch (error) {
      lastError = error;
      warnings.push(`${host.replace('https://', '')}: ${error?.message ?? error}`);
    }
  }
  throw new Error(lastError?.message ? String(lastError.message) : '识图失败');
}
