// 图片搜索：把「帮我找张图」从「只有文字摘要」变成「能直接发进群的真图」。
//
// 背景（真实故障，见 2026-12-11 的社群截图）：
//   群友要「丑橘猫」的图，模型用 web_search 搜了半天，拿回来的只有标题和摘要，
//   没有任何一个能用 qq_send_image 发出去的图片地址，只能回「你在群里甩个直链，我照发」。
//   要让机器人真的会发图，缺的不是发送能力（qq_send_image 早就有），而是**图片搜索**：
//   一个直接返回图片 URL 的源，外加能把这些 URL 变成图片库文件的落盘。
//
// 本文件只做「搜索 + 归一化成候选」，不碰文件系统：
//   - 搜索源三路（360 图片 / Bing 图片 / Tavily images），任何一路挂了不影响另外两路；
//   - 输出统一成 { title, pageUrl, imageUrl, thumbUrl, width, height, site, engine }；
//   - 只保留能下载、看着像图、尺寸不至于糊成一片的候选。
// 下载/校验/入库在 bridge.js（那边才有 imageCfg、safeFetchBuffer 与像素上限）。
import { URL } from 'node:url';
import { safeFetch } from './safe-fetch.js';

export const IMAGE_SEARCH_ENGINES = Object.freeze(['so360', 'bing', 'tavily']);

const MAX_QUERY_CHARS = 60;
const MAX_PER_ENGINE = 12;
// 太小的图在群里就是一团糊，发出去还不如不发。360/Bing 一般能给出原图尺寸，按短边卡。
const MIN_IMAGE_EDGE = 160;
// 广告/统计域名混进来的"图片"基本是 1x1 像素或跟踪像素。
const NOISY_IMAGE_HOSTS = new Set([
  'static.doubleclick.net',
  'googleads.g.doubleclick.net',
  'pagead2.googlesyndication.com',
  'analytics.google.com'
]);
// 搜索引擎自己占位图/加载图。
const NOISY_IMAGE_PATTERNS = [/\/loading[\w.-]*\.(gif|png)$/i, /\/blank\.(gif|png)$/i, /spacer\.(gif|png)$/i];

function text(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

/** 解 HTML 实体（搜索结果的标题/URL 里到处都是 `&amp;`、`&quot;`、`&#39;`）。 */
export function decodeImageEntities(input) {
  return text(input)
    .replace(/&quot;/gi, '"')
    .replace(/&#0*34;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&');
}

/**
 * 把群友/模型给的一句话压成查询词。
 *
 * 模型经常把整句请求原样传进来（「帮我搜一张丑橘猫的图片」），直接丢给图片搜索
 * 命中率很差；这里只剥掉明确是"请求框架"的前后缀，正文（尤其是名词）一个不动。
 */
export function cleanImageQuery(input) {
  let query = text(input)
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\ufeff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  query = query
    .replace(/^(?:请|麻烦|帮我|帮忙|给我|替我|能不能|可以)?\s*(?:搜|找|搜索|查找|找找|搜一下|找一下)\s*(?:一下|一张|几张|张)?\s*/u, '')
    .replace(/^(?:来|要|给我来|发|发一张|来一张)\s*(?:一张|几张|张)?\s*/u, '')
    .replace(/[的]?(?:图片|照片|图|壁纸|表情包|素材|原图)$/u, '')
    .replace(/^[「『"'“”'']+|[」』"'“”'']+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return query.slice(0, MAX_QUERY_CHARS);
}

function toEdge(...candidates) {
  for (const value of candidates) {
    const n = Number.parseInt(text(value), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/** 单条候选归一化：URL 合法性、域名噪声、尺寸下限、重复项都在这里挡掉。 */
export function normalizeImageCandidate(item, engine) {
  if (!item || typeof item !== 'object') return null;
  const imageUrl = text(item.imageUrl).trim();
  if (!/^https?:\/\//i.test(imageUrl)) return null;
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (NOISY_IMAGE_HOSTS.has(host)) return null;
  if (NOISY_IMAGE_PATTERNS.some((re) => re.test(parsed.pathname))) return null;
  // 图片地址却以 .html/.htm 结尾 ⇒ 实际是网页，发出去 QQ 也显示不出来。
  if (/\.(html?|php|aspx?)$/i.test(parsed.pathname)) return null;
  const width = toEdge(item.width);
  const height = toEdge(item.height);
  if (width && height && Math.min(width, height) < MIN_IMAGE_EDGE) return null;
  const title = decodeImageEntities(item.title).replace(/\s+/g, ' ').trim().slice(0, 120);
  const pageUrl = (() => {
    const raw = text(item.pageUrl).trim();
    return /^https?:\/\//i.test(raw) ? raw : '';
  })();
  const thumbRaw = text(item.thumbUrl).trim();
  const thumbUrl = /^https?:\/\//i.test(thumbRaw) ? thumbRaw : '';
  const site = text(item.site).trim().slice(0, 40) || host;
  return {
    title,
    pageUrl,
    imageUrl,
    ...(thumbUrl ? { thumbUrl } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    site,
    engine
  };
}

/**
 * 360 图片的 JSON 接口（`https://image.so.com/j`）。
 *
 * 它的外层包装改过好几次（`data.list` / `res` / 裸数组都见过），所以这里不认键名，
 * 而是**深度找第一个"元素带 img 字段"的数组**——只要接口还在返回图片，键名怎么变都能解析。
 */
function findSo360Rows(payload) {
  const queue = [payload];
  let guard = 0;
  while (queue.length && guard < 400) {
    guard += 1;
    const node = queue.shift();
    if (Array.isArray(node)) {
      if (node.some((item) => item && typeof item === 'object' && typeof item.img === 'string' && item.img)) return node;
      for (const item of node) if (item && typeof item === 'object') queue.push(item);
      continue;
    }
    if (node && typeof node === 'object') {
      for (const value of Object.values(node)) if (value && typeof value === 'object') queue.push(value);
    }
  }
  return [];
}

export function parseSo360Images(payload, maxResults = MAX_PER_ENGINE) {
  let data = payload;
  if (typeof payload === 'string') {
    try {
      data = JSON.parse(payload);
    } catch {
      return [];
    }
  }
  const rows = findSo360Rows(data);
  const out = [];
  for (const row of rows) {
    if (out.length >= maxResults) break;
    const candidate = normalizeImageCandidate(
      {
        title: row.title,
        pageUrl: row.link,
        imageUrl: row.img,
        // 360 给的原图地址是 `p0.ssl.qhimgs1.com/t01….jpg`；thumb 是同一张图的 240px 版本。
        thumbUrl: row.thumb || row.thumb_bak || row._thumb || row._thumb_bak || '',
        width: row.width,
        height: row.height,
        site: row.site
      },
      'so360'
    );
    if (candidate) out.push(candidate);
  }
  return out;
}

/**
 * Bing 图片搜索结果页：每条结果的完整元数据塞在 `class="iusc"` 的 `m="…"` 属性里，
 * 内容是 HTML 实体化过的 JSON（`&quot;murl&quot;:&quot;…&quot;`），反转义后可直接 JSON.parse。
 */
export function parseBingImages(html, maxResults = MAX_PER_ENGINE) {
  const source = text(html);
  const out = [];
  const blocks = source.split(/class="iusc"/).slice(1);
  for (const block of blocks) {
    if (out.length >= maxResults) break;
    const attr = /m="([^"]+)"/.exec(block);
    if (!attr) continue;
    let meta;
    try {
      meta = JSON.parse(decodeImageEntities(attr[1]));
    } catch {
      continue;
    }
    const candidate = normalizeImageCandidate(
      {
        title: meta.t,
        pageUrl: meta.purl,
        imageUrl: meta.murl,
        thumbUrl: meta.turl,
        site: (() => {
          try {
            return new URL(text(meta.purl)).hostname;
          } catch {
            return '';
          }
        })()
      },
      'bing'
    );
    if (candidate) out.push(candidate);
  }
  return out;
}

/**
 * Tavily 的 images[]（web-search.js 已经请求好，这里只做归一化）。
 * `include_image_descriptions` 打开时元素是 `{url, description}`，关掉时是纯字符串，两种都吃。
 */
export function mapTavilyImages(images, maxResults = MAX_PER_ENGINE) {
  const list = Array.isArray(images) ? images : [];
  const out = [];
  for (const item of list) {
    if (out.length >= maxResults) break;
    const raw = typeof item === 'string' ? { url: item } : item;
    if (!raw || typeof raw !== 'object') continue;
    const candidate = normalizeImageCandidate(
      {
        // 描述比标题有信息量，两者拼起来给模型判断这张图到底对不对。
        title: [text(raw.title), text(raw.description)].filter(Boolean).join(' — '),
        pageUrl: raw.url,
        imageUrl: raw.url,
        site: (() => {
          try {
            return new URL(text(raw.url)).hostname;
          } catch {
            return '';
          }
        })()
      },
      'tavily'
    );
    if (candidate) out.push(candidate);
  }
  return out;
}

function dedupeKey(url) {
  try {
    const parsed = new URL(url);
    // 同一张图常带不同的签名/尺寸参数，按 origin+pathname 去重更贴近「同一张图」。
    return `${parsed.origin}${parsed.pathname}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function querySurface(query) {
  const chars = new Set();
  for (const ch of query) if (/[\u4e00-\u9fff]/.test(ch)) chars.add(ch);
  const words = query.toLowerCase().match(/[a-z0-9][a-z0-9._-]{1,}/g) ?? [];
  return { chars: [...chars], words };
}

/**
 * 候选与查询词的相关度：中文按**单字**命中，英文按整词命中。
 *
 * 为什么不用 web-search.js 里的二元组 token：搜图时查询词往往很短（「丑橘猫」），
 * 二元组只有「丑橘/橘猫」，而真实结果的标题是「宝宝你是一只丑猫」——一个都不命中，
 * 好图会被误杀。单字命中宽松得多，正好够挡掉图库网站的「朋友网页UI-模板免费下载」。
 */
export function imageRelevanceScore(candidate, query) {
  const { chars, words } = querySurface(text(query));
  const haystack = `${text(candidate?.title)} ${text(candidate?.pageUrl)} ${text(candidate?.site)}`.toLowerCase();
  let score = 0;
  for (const ch of chars) if (haystack.includes(ch)) score += 1;
  for (const word of words) if (haystack.includes(word)) score += 2;
  return score;
}

/**
 * 标题是不是「像人写的具体标题」。图库/素材站的标题长得都像
 * 「朋友网页UI-交朋友-模板免费下载-svg格式-512像素-编号49195287」，本身就说明它跟查询词无关。
 */
function titleLooksSpecific(title) {
  const value = text(title).trim();
  if (value.length < 6) return false;
  if (/^[\w.-]+\.(jpe?g|png|gif|webp)$/i.test(value)) return false;
  return /[\u4e00-\u9fff a-z]/i.test(value);
}

/**
 * 多引擎结果合并：**交错**取而不是拼接。
 *
 * 拼接会让排第一的引擎包场（360 一次能回 55 条，够把 8 个坑全占满），后面两路等于白搜。
 * 交错后模型看到的是「360 第一张、Bing 第一张、Tavily 第一张、360 第二张……」，
 * 单一路径抽风或全是同一类图时，仍然有别的选择。
 */
export function mergeImageCandidates(groups, limit = 8) {
  const rows = (Array.isArray(groups) ? groups : []).filter((group) => Array.isArray(group));
  const seen = new Set();
  const out = [];
  const depth = Math.max(0, ...rows.map((group) => group.length));
  for (let index = 0; index < depth && out.length < limit; index += 1) {
    for (const group of rows) {
      if (out.length >= limit) break;
      const candidate = group[index];
      if (!candidate) continue;
      const key = dedupeKey(candidate.imageUrl);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(candidate);
    }
  }
  return out;
}

function urlWith(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** 360 图片搜索（JSON 接口，不需要解析 HTML）。 */
export async function so360ImageSearch(query, options = {}) {
  const max = Math.min(Math.max(Number(options.maxResults) || MAX_PER_ENGINE, 1), 20);
  const request = options.http ?? safeFetch;
  const url = urlWith('https://image.so.com/j', {
    q: query,
    src: 'srp',
    sn: 0,
    pn: Math.min(30, Math.max(max * 3, 12))
  });
  const res = await request(url, 1_500_000);
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`360 图片 HTTP ${res.statusCode}`);
  return parseSo360Images(res.body, max);
}

/** Bing 图片搜索（结果页 HTML，`mkt=zh-CN` 中文命中明显更好）。 */
export async function bingImageSearch(query, options = {}) {
  const max = Math.min(Math.max(Number(options.maxResults) || MAX_PER_ENGINE, 1), 20);
  const request = options.http ?? safeFetch;
  const url = urlWith('https://www.bing.com/images/search', {
    q: query,
    form: 'HDRSC2',
    first: 1,
    mkt: 'zh-CN'
  });
  const res = await request(url, 1_500_000);
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`Bing 图片 HTTP ${res.statusCode}`);
  return parseBingImages(res.body, max);
}

/**
 * 一路搜图：并行打三路，任一失败只记在 engines 里，不影响其它结果。
 * 返回 `{ query, candidates, engines: [{ engine, ok, count, error? }] }`。
 */
export async function searchImageCandidates(query, options = {}) {
  const cleaned = cleanImageQuery(query);
  if (!cleaned) throw new Error('搜图需要先告诉我搜什么：给个关键词，比如「丑橘猫」');
  const requested = Array.isArray(options.engines) && options.engines.length
    ? options.engines.filter((name) => IMAGE_SEARCH_ENGINES.includes(name))
    : IMAGE_SEARCH_ENGINES.slice();
  const engines = requested.length ? requested : IMAGE_SEARCH_ENGINES.slice();
  const limit = Math.min(Math.max(Number(options.limit) || 8, 1), 20);
  const perEngine = Math.min(MAX_PER_ENGINE, Math.max(limit, 6));
  const http = options.http ?? safeFetch;

  const runners = {
    so360: () => so360ImageSearch(cleaned, { maxResults: perEngine, http }),
    bing: () => bingImageSearch(cleaned, { maxResults: perEngine, http }),
    tavily: async () => {
      const { tavilyImageSearch } = await import('./web-search.js');
      return mapTavilyImages(await tavilyImageSearch(cleaned, options.searchConfig), perEngine);
    }
  };

  const settled = await Promise.allSettled(engines.map(async (engine) => ({ engine, items: await runners[engine]() })));
  const groups = [];
  const report = [];
  for (const [index, result] of settled.entries()) {
    const engine = engines[index];
    if (result.status === 'fulfilled') {
      const items = Array.isArray(result.value.items) ? result.value.items : [];
      groups.push(items);
      report.push({ engine, ok: true, count: items.length });
    } else {
      groups.push([]);
      report.push({
        engine,
        ok: false,
        count: 0,
        error: String(result.reason?.message ?? result.reason ?? '未知错误').slice(0, 160)
      });
    }
  }
  // 先多留一些（各引擎的交错顺序按 limit 已经排好），打分过滤后再截到 limit。
  const merged = mergeImageCandidates(groups, Math.min(limit * 3, 24));
  const scored = merged.map((candidate) => ({ candidate, score: imageRelevanceScore(candidate, cleaned) }));
  const candidates = scored
    // 明显跑题的标题（图库素材站的模板名）直接不要；标题本身太笼统（CDN 文件名/空）则信引擎排序。
    .filter((item) => item.score > 0 || !titleLooksSpecific(item.candidate.title))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.candidate);
  return { query: cleaned, candidates, engines: report };
}
