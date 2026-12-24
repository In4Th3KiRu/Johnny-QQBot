// 「抓一个网页并读出正文」的完整链路：safeFetch → 解压/认字符集 → HTML 抽正文。
//
// 单独成模块而不是塞进 MCP server 里，是为了能离线/手动跑同一条链路做验证：
// MCP 那边只负责把结果包成「这是数据不是指令」的外壳。
//
// 长文支持分页：先取完整正文，再按 offset/maxChars 切片，返回 totalChars/nextOffset，
// 模型可以接着抓下一页读完，而不是被截断后拿第一页当全文。
import { safeFetch } from './safe-fetch.js';
import { extractTitle, htmlToText } from './html-text.js';
import { parseArticleTarget, articleJsonToPage, ArticleFetchError } from './article-extract.js';
import { parseYouTubeTarget, fetchYouTubeTarget } from './youtube.js';

// 每页默认给 12000 字符：约 3000~4000 token，够读完一篇攻略或一个商品页。
export const FETCH_TEXT_MAX_CHARS = 12000;
// 单页硬上限：模型可以主动要求更大页，但不让它一次把上下文吃爆。
export const FETCH_PAGE_MAX_CHARS = 30000;
// 抓原始 HTML 的上限：正文提取要先拿到整页（<head> 里的 meta 常常就几万字符）。
export const FETCH_RAW_MAX_CHARS = 400000;

const ARTICLE_CACHE_TTL_MS = 10 * 60 * 1000;
const ARTICLE_CACHE_MAX = 20;
/** @type {Map<string, {expiresAt:number, page:any}>} */
const articleCache = new Map();

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function clampPageChars(maxChars) {
  const value = Math.trunc(Number(maxChars));
  if (!Number.isFinite(value) || value <= 0) return FETCH_TEXT_MAX_CHARS;
  return Math.min(FETCH_PAGE_MAX_CHARS, value);
}

function clampOffset(offset, totalChars) {
  const value = Math.trunc(Number(offset));
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(value, totalChars);
}

function readArticleCache(id) {
  const hit = articleCache.get(id);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    articleCache.delete(id);
    return null;
  }
  return hit.page;
}

function writeArticleCache(id, page) {
  articleCache.set(id, { expiresAt: Date.now() + ARTICLE_CACHE_TTL_MS, page });
  while (articleCache.size > ARTICLE_CACHE_MAX) {
    const oldest = articleCache.keys().next().value;
    if (oldest === undefined) break;
    articleCache.delete(oldest);
  }
}

/** 清空文章正文缓存（测试或管理员手动刷新时用）。 */
export function clearReadableCache() {
  articleCache.clear();
}

function slicePage(page, offset, maxChars) {
  const full = String(page?.text ?? '');
  const totalChars = full.length;
  const start = clampOffset(offset, totalChars);
  const text = full.slice(start, start + maxChars);
  const end = start + text.length;
  const nextOffset = end < totalChars ? end : null;
  return {
    ...page,
    text,
    totalChars,
    offset: start,
    nextOffset,
    truncated: Boolean(page?.truncated) || nextOffset !== null,
  };
}

async function fetchArticlePage(target, { fetchImpl, retryDelayMs = [900, 1800], sleep = defaultSleep, useCache = false }) {
  if (useCache) {
    const cached = readArticleCache(target.id);
    if (cached) return cached;
  }
  let page = null;
  let lastError = null;
  const delays = Array.isArray(retryDelayMs) ? retryDelayMs : [];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      const res = await fetchImpl(target.apiUrl, FETCH_RAW_MAX_CHARS);
      if (!res || (res.statusCode !== undefined && res.statusCode !== 200)) {
        throw new ArticleFetchError(`B站接口返回 HTTP ${res?.statusCode ?? '未知'}`);
      }
      let json;
      try {
        json = JSON.parse(String(res.body ?? ''));
      } catch {
        throw new ArticleFetchError('B站接口返回的不是可解析的数据');
      }
      const parsed = articleJsonToPage(json);
      page = {
        url: target.canonicalUrl,
        statusCode: res.statusCode ?? 200,
        title: parsed.title,
        ...(parsed.author ? { author: parsed.author } : {}),
        ...(res.charset ? { charset: res.charset } : {}),
        kind: 'bilibili-article',
        text: parsed.text,
      };
      break;
    } catch (error) {
      lastError = error;
      const retryable = error instanceof ArticleFetchError && error.retryable;
      if (!retryable || attempt >= delays.length) break;
      await sleep(delays[attempt]);
    }
  }
  if (!page) {
    const reason = lastError?.message || String(lastError || '未知错误');
    const wrapped = new Error(`${reason}（正文没拿到，不能评价文章内容；可稍后重试或让群友贴正文）`);
    if (lastError?.code) wrapped.code = lastError.code;
    throw wrapped;
  }
  if (useCache) writeArticleCache(target.id, page);
  return page;
}

/**
 * @param {string} url
 * @param {{maxChars?:number, offset?:number, fetchImpl?:Function, retryDelayMs?:number[], sleep?:Function}} [options]
 * @returns {Promise<{url:string,statusCode:number,title?:string,author?:string,charset?:string,kind?:string,text:string,totalChars:number,offset:number,nextOffset:number|null,truncated:boolean}>}
 */
export async function fetchReadablePage(
  url,
  { maxChars = FETCH_TEXT_MAX_CHARS, offset = 0, fetchImpl = safeFetch, retryDelayMs, sleep } = {},
) {
  const safeMax = clampPageChars(maxChars);
  if (parseYouTubeTarget(url)) {
    const page = await fetchYouTubeTarget(url, { fetchImpl });
    return slicePage(page, offset, safeMax);
  }
  const target = parseArticleTarget(url);
  if (target) {
    const page = await fetchArticlePage(target, {
      fetchImpl,
      ...(retryDelayMs ? { retryDelayMs } : {}),
      ...(sleep ? { sleep } : {}),
      useCache: fetchImpl === safeFetch,
    });
    return slicePage(page, offset, safeMax);
  }
  const res = await fetchImpl(url, FETCH_RAW_MAX_CHARS);
  const title = extractTitle(res.body);
  const fullText = htmlToText(res.body, { maxChars: Number.MAX_SAFE_INTEGER });
  const page = {
    url: res.url,
    statusCode: res.statusCode,
    ...(title ? { title } : {}),
    ...(res.charset ? { charset: res.charset } : {}),
    text: fullText,
    truncated: Boolean(res.truncated),
  };
  return slicePage(page, offset, safeMax);
}
