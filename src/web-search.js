// 联网搜索（MCP `web_search` 的实现）。
//
// 设计目标：**优先复用 DSH 原本的联网搜索能力**，而不是自己抓 Bing 的搜索结果页。
//
// DSH 的 `web_search` 工具背后是 `@deepseek-ai/dsh-web-search-deepseek`：
// 向 DeepSeek 的 Anthropic 兼容 Messages 端点发一次带 `web_search_20250305`
// 服务端工具的请求，从 `web_search_tool_result` 里取结构化结果。本模块照同一
// 端点/模型/工具参数实现一份最小客户端，于是 QQ 里的 AI 和 DSH 里的 AI 拿到的是
// **同一路搜索结果**；搜索词只发给 DeepSeek（也就是本来就在处理这段对话的同一家），
// 不再把群聊里提炼出来的词发给 Bing。
//
// 凭据解析顺序与 DSH 一致：
//   1. config.json 的 `webSearch.apiKey`（不推荐，明文）
//   2. 环境变量 `DEEPSEEK_API_KEY`（可用 `webSearch.apiKeyEnv` 改）
//   3. DSH 的 `$DSH_HOME/.credentials.yaml` → `refs.<ref>`（DSH 的 Models 页写入的 key）
// 都没有时：回退 Bing（`cn.bing.com` 的 RSS，失败再退回 HTML），保证"永远有一个能用的搜索"。
//
// 安全边界：
// - API key 只发往**校验过**的 HTTPS 端点：必须是 https、必须解析到公网地址
//   （防止把 key 发到 localhost/内网），且禁止跟随重定向（`redirect: error`）。
// - key 永远不写日志、不进错误信息、不进返回结果。
// - 响应体有大小上限；请求有总超时；查询词在 MCP 层已清洗。
// - Bing 走 safe-fetch（SSRF 防护 + 多地址故障切换）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { URL } from 'node:url';
import YAML from 'js-yaml';
import { resolveSafeAddresses, safeFetch } from './safe-fetch.js';

const DEFAULT_BASE_URL = 'https://api.deepseek.com/anthropic/v1';
const DEFAULT_MODEL = 'deepseek-v4-flash';
const DEFAULT_API_VERSION = '2023-06-01';
const DEFAULT_API_KEY_ENV = 'DEEPSEEK_API_KEY';
const TAVILY_BASE_URL = 'https://api.tavily.com';
const DEFAULT_TAVILY_KEY_ENV = 'TAVILY_API_KEY';
const DEFAULT_TIMEOUT_MS = 35000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 64;
// Anthropic 兼容响应里文本块/结果块都可能有；这里只要结构化结果。
const SEARCH_TOOL_TYPE = 'web_search_20250305';

const defaultConfig = Object.freeze({
  provider: 'auto',
  apiKey: '',
  apiKeyEnv: DEFAULT_API_KEY_ENV,
  tavilyApiKey: '',
  tavilyApiKeyEnv: DEFAULT_TAVILY_KEY_ENV,
  baseURL: '',
  model: DEFAULT_MODEL,
  maxUses: 5,
  maxTokens: 4096,
  maxResults: 8,
  timeoutMs: DEFAULT_TIMEOUT_MS
});

// 可用的搜索引擎。`auto` 会并行跑这几路再把结果合并排序：
// - deepseek：与 DSH 同源，英文/长尾词召回最好，但中文小站覆盖差
// - bing：RSS 通道稳定，覆盖国际站点
// - so360：国内中文站点覆盖最好（实测"赛博朋克2077 强尼银手 是谁"这类词，Bing 只回品牌官网）
// - bilibili：B 站站内搜索，专治"XX是什么梗/这梗哪来的"——360 这类词经常一条都搜不到，
//   而 B 站视频标题本身就把梗名写全了。只有标题没有正文，所以命中要求比别的引擎更严
//   （见 BILIBILI_MIN_RELEVANCE），宁可少给也不让"好图分享236"这种噪声混进来。
// - tavily：需要注册 key（免费额度），返回带正文摘要的检索结果，专治"只有标题没有正文、
//   模型只能靠标题编"的问题；没配 key 时这一路静默跳过（不报错、不加噪声）。
//   实测不可用的免费引擎（本机网络，2026-11）：百度（安全验证）、搜狗（验证码）、
//   DuckDuckGo/Brave/Startpage/Qwant（超时）、Mojeek（403）、各公共 SearXNG（超时/机器人确认）、
//   萌百 API（Cloudflare）；因此免费能加的只有 B 站，带正文的召回只能靠 Tavily 这类 API。
export const SEARCH_ENGINES = Object.freeze(['deepseek', 'bing', 'so360', 'bilibili', 'tavily']);
const DEFAULT_ENGINES = Object.freeze(['deepseek', 'bing', 'so360', 'bilibili', 'tavily']);

function num(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** 读取 config.json 里的 webSearch 段（不存在就用默认值）。 */
export function loadSearchConfig(root) {
  let file = {};
  try {
    const text = fs.readFileSync(path.join(root, 'config.json'), 'utf8');
    file = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {}
  const raw = file?.webSearch && typeof file.webSearch === 'object' && !Array.isArray(file.webSearch) ? file.webSearch : {};
  const provider = SEARCH_ENGINES.includes(raw.provider) ? raw.provider : 'auto';
  // provider 指定单一引擎时忽略 engines；auto 时按 engines 列表并行搜索（默认为全部引擎）。
  let engines = DEFAULT_ENGINES.slice();
  if (provider !== 'auto') {
    engines = [provider];
  } else if (Array.isArray(raw.engines)) {
    const picked = raw.engines
      .map((name) => String(name ?? '').trim().toLowerCase())
      .filter((name) => SEARCH_ENGINES.includes(name));
    if (picked.length) engines = [...new Set(picked)];
  }
  return {
    ...defaultConfig,
    provider,
    engines,
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    apiKeyEnv: typeof raw.apiKeyEnv === 'string' && raw.apiKeyEnv.trim() ? raw.apiKeyEnv.trim() : DEFAULT_API_KEY_ENV,
    tavilyApiKey: typeof raw.tavilyApiKey === 'string' ? raw.tavilyApiKey.trim() : '',
    tavilyApiKeyEnv:
      typeof raw.tavilyApiKeyEnv === 'string' && raw.tavilyApiKeyEnv.trim()
        ? raw.tavilyApiKeyEnv.trim()
        : DEFAULT_TAVILY_KEY_ENV,
    baseURL: typeof raw.baseURL === 'string' ? raw.baseURL.trim().replace(/\/+$/, '') : '',
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : DEFAULT_MODEL,
    maxUses: num(raw.maxUses, defaultConfig.maxUses, 1, 5),
    maxTokens: num(raw.maxTokens, defaultConfig.maxTokens, 256, 8192),
    maxResults: num(raw.maxResults, defaultConfig.maxResults, 1, 20),
    timeoutMs: num(raw.timeoutMs, defaultConfig.timeoutMs, 5000, 120000)
  };
}

/** DSH home：与 dsh-client 的判定保持一致（`DSH_HOME` 优先）。 */
export function resolveDshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

/**
 * 从 DSH 的凭据文件里取 key。
 * 结构：`refs: { <名称>: <明文值> }`（实测；不是记录 id）。只看指定 ref，绝不遍历其它凭据。
 */
export function readDshCredential(ref) {
  const name = String(ref ?? '').trim();
  if (!name) return '';
  try {
    const doc = YAML.load(fs.readFileSync(path.join(resolveDshHome(), '.credentials.yaml'), 'utf8'));
    const value = doc?.refs?.[name];
    return typeof value === 'string' ? value.trim() : '';
  } catch {
    return '';
  }
}

/** 解析搜索用的 DeepSeek key；返回 { key, source } —— key 只在这里出现，不落日志。 */
export function resolveSearchApiKey(config) {
  const literal = String(config?.apiKey ?? '').trim();
  if (literal) return { key: literal, source: 'config' };
  const envName = String(config?.apiKeyEnv || DEFAULT_API_KEY_ENV);
  const fromEnv = String(process.env[envName] ?? '').trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  const fromDsh = readDshCredential(envName);
  if (fromDsh) return { key: fromDsh, source: 'dsh-credentials' };
  return { key: '', source: 'none' };
}

/** 解析 Tavily key（顺序与 DeepSeek 一致：config → 环境变量 → DSH 凭据）。 */
export function resolveTavilyApiKey(config) {
  const literal = String(config?.tavilyApiKey ?? '').trim();
  if (literal) return { key: literal, source: 'config' };
  const envName = String(config?.tavilyApiKeyEnv || DEFAULT_TAVILY_KEY_ENV);
  const fromEnv = String(process.env[envName] ?? '').trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  const fromDsh = readDshCredential(envName);
  if (fromDsh) return { key: fromDsh, source: 'dsh-credentials' };
  return { key: '', source: 'none' };
}

function normalizeSearchUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  // DeepSeek 的结果 URL 会带 `#1` 这类"第几条"的锚点（不是页面真实片段），去掉更干净；
  // 但真实的 `#section` 也可能有意义，所以只去纯数字锚点。
  const cleaned = s.replace(/#\d+$/, '');
  try {
    const url = new URL(cleaned);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    if (url.username || url.password) return '';
    return url.toString();
  } catch {
    return '';
  }
}

/** 把 Anthropic Messages 响应映射成统一结果（参照 dsh-web-search-deepseek 的实现）。 */
export function mapDeepSeekResponse(response, maxResults = 8) {
  const blocks = Array.isArray(response?.content) ? response.content : [];
  const resultBlocks = blocks.filter((block) => block?.type === 'web_search_tool_result');
  if (!resultBlocks.length) {
    throw Object.assign(new Error('DeepSeek 没有返回 web_search_tool_result（可能未触发联网搜索）'), { code: 'NO_RESULT_BLOCK' });
  }
  const snippets = new Map();
  for (const block of blocks) {
    if (block?.type !== 'text') continue;
    for (const cite of block.citations ?? []) {
      const url = normalizeSearchUrl(cite?.url);
      if (!url || snippets.has(url)) continue;
      const text = String(cite?.cited_text ?? '').trim();
      if (text) snippets.set(url, text);
    }
  }
  const seen = new Set();
  const results = [];
  for (const block of resultBlocks) {
    for (const item of block?.content ?? []) {
      if (item?.type !== 'web_search_result') continue;
      const url = normalizeSearchUrl(item.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const title = String(item.title ?? '').trim().slice(0, 200);
      // 结果条目自带 snippet（搜索索引里的原文摘录）。以前只取 citations.cited_text，
      // 而模型常常引用为空 → 返回里只剩标题和 URL，调用方只能从标题里猜细节（群里
      // "搜完还瞎说" 的现场）。citations 有就用 citations，没有就退回 item.snippet。
      const snippet = String(snippets.get(url) ?? item.snippet ?? '').trim().slice(0, 500);
      results.push({
        title,
        url,
        ...(snippet ? { snippet } : {}),
        ...(item.site_name ? { siteName: String(item.site_name).slice(0, 80) } : {}),
        ...(item.page_age ? { publishedAt: String(item.page_age).slice(0, 40) } : {})
      });
      if (results.length >= maxResults) return results;
    }
  }
  return results;
}

/** 校验搜索端点：https + 公网地址。返回 { url, addresses }。 */
async function validateSearchEndpoint(baseURL) {
  let url;
  try {
    url = new URL(String(baseURL ?? '').trim());
  } catch {
    throw new Error('webSearch.baseURL 无效');
  }
  if (url.protocol !== 'https:') throw new Error('webSearch.baseURL 必须是 https（API key 只能发给加密端点）');
  if (url.username || url.password) throw new Error('webSearch.baseURL 不能包含凭据');
  const addresses = await resolveSafeAddresses(url.hostname);
  return { url, addresses };
}

/**
 * 向搜索端点 POST JSON（单个已校验地址）。
 * 不复用 safeFetch（它只做 GET）：这里需要 POST、禁止重定向，并把 key 只交给校验过的地址。
 * 网络层失败（连接/超时/中断）由 postJson() 换地址重试；HTTP 状态是结果，不在这里重试。
 */
function postJsonOnce(url, address, { headers, body, timeoutMs, maxBytes = MAX_RESPONSE_BYTES }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let req;
    let response;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      const error = new Error(`联网搜索请求超时（${Math.round(timeoutMs / 1000)}s）`);
      finish(error);
      req?.destroy(error);
      response?.destroy();
    }, timeoutMs);
    try {
      req = https.request({
        hostname: address,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          ...headers,
          host: url.host,
          'content-length': Buffer.byteLength(body)
        },
        // 证书校验用真实域名（SNI/Host 与站点一致），连接目标才是固定 IP。
        servername: url.hostname,
        rejectUnauthorized: true,
        timeout: timeoutMs
      }, (res) => {
        response = res;
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          finish(new Error(`联网搜索端点返回重定向（HTTP ${status}），已拒绝跟随`));
          res.destroy();
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          if (settled) return;
          size += chunk.length;
          if (size > maxBytes) {
            finish(new Error('联网搜索响应体过大，已中止'));
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', (error) => finish(error));
        res.on('aborted', () => finish(new Error('联网搜索响应中断')));
        res.on('close', () => { if (!res.complete) finish(new Error('联网搜索响应中断')); });
        res.on('end', () => {
          if (settled) return;
          const text = Buffer.concat(chunks).toString('utf8');
          finish(null, { status, text });
        });
      });
      req.on('timeout', () => {
        const error = new Error(`联网搜索请求超时（${Math.round(timeoutMs / 1000)}s）`);
        finish(error);
        req.destroy(error);
        response?.destroy();
      });
      req.on('error', (error) => finish(error));
      req.end(body);
    } catch (error) {
      finish(error);
      req?.destroy();
    }
  });
}

/** 依次尝试前两个已校验地址（同一失败形态：DNS 先给 IPv6、本机没有 IPv6 出口）。 */
async function postJson(url, addresses, options) {
  const list = (Array.isArray(addresses) ? addresses : [addresses]).filter(Boolean);
  if (!list.length) throw new Error('没有任何可用地址');
  const deadline = Date.now() + options.timeoutMs;
  const attempts = Math.min(list.length, 2);
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 500) break;
    const budget = attempts === 1 ? options.timeoutMs : Math.min(remaining, Math.ceil(options.timeoutMs / 2));
    try {
      return await postJsonOnce(url, list[i], { ...options, timeoutMs: budget });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('联网搜索请求失败');
}

/** DeepSeek 原生联网搜索。失败时抛出带稳定 code 的错误，由调用方决定是否回退。 */
export async function deepseekSearch(query, config = defaultConfig) {
  const { key } = resolveSearchApiKey(config);
  if (!key) {
    throw Object.assign(new Error('没有可用的 DeepSeek API key'), { code: 'NO_KEY' });
  }
  const baseURL = config.baseURL || process.env.DEEPSEEK_SEARCH_BASE_URL || DEFAULT_BASE_URL;
  const { url, addresses } = await validateSearchEndpoint(baseURL);
  const endpoint = new URL(`${url.toString().replace(/\/+$/, '')}/messages`);
  const body = JSON.stringify({
    model: config.model || DEFAULT_MODEL,
    max_tokens: config.maxTokens || defaultConfig.maxTokens,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: `Perform a web search for the query: ${query}` }]
    }],
    tools: [{
      type: SEARCH_TOOL_TYPE,
      name: 'web_search',
      max_uses: config.maxUses || defaultConfig.maxUses
    }]
  });
  const response = await postJson(endpoint, addresses, {
    headers: {
      'x-api-key': key,
      authorization: `Bearer ${key}`,
      'anthropic-version': DEFAULT_API_VERSION,
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'qq-bridge-web-search/0.2.0'
    },
    body,
    timeoutMs: config.timeoutMs || DEFAULT_TIMEOUT_MS
  });
  if (response.status < 200 || response.status >= 300) {
    // 只回显 HTTP 状态与主体里的简短错误，绝不拼接请求头（里面是 key）。
    let detail = '';
    try {
      const parsed = JSON.parse(response.text);
      const message = typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message ?? parsed?.message;
      if (typeof message === 'string') detail = message.slice(0, 200);
    } catch {}
    throw Object.assign(
      new Error(`DeepSeek 搜索接口 HTTP ${response.status}${detail ? `：${detail}` : ''}`),
      { code: 'HTTP_ERROR', status: response.status }
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(response.text);
  } catch {
    throw Object.assign(new Error('DeepSeek 搜索接口返回了无法解析的响应'), { code: 'BAD_BODY' });
  }
  return mapDeepSeekResponse(parsed, config.maxResults || defaultConfig.maxResults);
}

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickTag(block, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return match ? decodeEntities(match[1]) : '';
}

/** Bing 的 RSS 结果（比 HTML 页面稳定：没有 JS、结构固定）。 */
export function parseBingRss(xml, maxResults = 8) {
  const results = [];
  const seen = new Set();
  for (const match of String(xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const url = normalizeSearchUrl(pickTag(block, 'link'));
    if (!url || seen.has(url)) continue;
    const title = pickTag(block, 'title').slice(0, 200);
    const snippet = pickTag(block, 'description').slice(0, 500);
    seen.add(url);
    results.push({ title: title || url, url, ...(snippet ? { snippet } : {}) });
    if (results.length >= maxResults) break;
  }
  return results;
}

/** Bing 的 HTML 结果页（RSS 不可用时的兜底，保持旧实现的解析口径）。 */
export function parseBingHtml(html, maxResults = 8) {
  const results = [];
  const seen = new Set();
  const blocks = String(html ?? '').split('<li class="b_algo"').slice(1);
  for (const block of blocks) {
    const hrefMatch = block.match(/<a[^>]+href="(https?:\/\/[^"]+)"/i);
    if (!hrefMatch) continue;
    const url = normalizeSearchUrl(decodeEntities(hrefMatch[1]));
    if (!url || seen.has(url)) continue;
    const titleMatch = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const title = titleMatch ? decodeEntities(titleMatch[1]).slice(0, 200) : '';
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snippetMatch ? decodeEntities(snippetMatch[1]).slice(0, 500) : '';
    seen.add(url);
    results.push({ title: title || url, url, ...(snippet ? { snippet } : {}) });
    if (results.length >= maxResults) break;
  }
  return results;
}

/** Bing 搜索（RSS 优先，HTML 兜底）。 */
export async function bingSearch(query, config = defaultConfig) {
  const maxResults = config.maxResults || defaultConfig.maxResults;
  const rss = new URL('https://cn.bing.com/search');
  rss.searchParams.set('q', query);
  rss.searchParams.set('format', 'rss');
  rss.searchParams.set('count', String(Math.min(20, maxResults)));
  rss.searchParams.set('setlang', 'zh-hans');
  rss.searchParams.set('cc', 'CN');
  try {
    const res = await safeFetch(rss.toString(), 512000);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const results = parseBingRss(res.body, maxResults);
      if (results.length) return results;
    }
  } catch {}
  const html = new URL('https://cn.bing.com/search');
  html.searchParams.set('q', query);
  html.searchParams.set('count', String(Math.min(20, maxResults)));
  html.searchParams.set('setlang', 'zh-hans');
  html.searchParams.set('cc', 'CN');
  const res = await safeFetch(html.toString(), 512000);
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`Bing 搜索 HTTP ${res.statusCode}`);
  return parseBingHtml(res.body, maxResults);
}

/**
 * 360 搜索的结果页（so.com）。中文查询的覆盖比 Bing 的 RSS 好很多：
 * 国内站点、游戏攻略、百科都能命中，而且每条都带一段真实摘要。
 * 实测 DuckDuckGo/Mojeek 在本机网络下不可达（超时/403），Bing 对中文长尾词
 * 又常只回品牌官网，所以多接一个国内引擎是"搜索变准"最直接的一步。
 */
export function parseSo360(html, maxResults = 8) {
  const results = [];
  const seen = new Set();
  const source = String(html ?? '');
  const re = /<h3[^>]*>([\s\S]*?)<\/h3>/gi;
  let match;
  while ((match = re.exec(source)) !== null && results.length < maxResults) {
    const block = match[1];
    const anchor = /<a[^>]+>([\s\S]*?)<\/a>/i.exec(block);
    if (!anchor) continue;
    // 360 的 href 一律是 https://www.so.com/link?m=… 这种 JS 跳转壳，
    // 直接抓它只会拿到一个空壳页（实测 title/text 全空），
    // 真正的目标地址在同一个 <a> 的 data-mdurl 里。
    const tag = anchor[0].slice(0, anchor[0].indexOf('>') + 1);
    const mdurl = /data-mdurl="([^"]+)"/i.exec(tag);
    const hrefAttr = /href="([^"]+)"/i.exec(tag);
    let href = decodeEntities((mdurl?.[1] || hrefAttr?.[1] || '').trim());
    if (!href) continue;
    if (href.startsWith('/')) href = `https://www.so.com${href}`;
    const url = normalizeSearchUrl(href);
    if (!url || seen.has(url)) continue;
    // 标题里 360 会插 <em> 高亮，剥标签后才是干净标题。
    const title = decodeEntities(anchor[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (title.length < 4) continue;
    // 摘要紧跟在标题后面：截到下一个 <h3> 之前，再剥标签。
    const tail = source.slice(match.index + match[0].length, match.index + match[0].length + 900);
    const stopAt = tail.search(/<h3[^>]*>/i);
    const snippet = cleanSnippet(decodeEntities(stopAt >= 0 ? tail.slice(0, stopAt) : tail), 300);
    seen.add(url);
    results.push({ title, url, ...(snippet ? { snippet } : {}) });
  }
  return results;
}

/** 360 搜索（HTML，无 JS 依赖）。 */
export async function so360Search(query, config = defaultConfig) {
  const maxResults = config.maxResults || defaultConfig.maxResults;
  const url = new URL('https://www.so.com/s');
  url.searchParams.set('q', query);
  url.searchParams.set('pn', '1');
  const res = await safeFetch(url.toString(), 800000);
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`360 搜索 HTTP ${res.statusCode}`);
  return parseSo360(res.body, maxResults);
}

/**
 * B 站站内搜索的命中门槛（relevanceScore 满分 2：标题命中记 2 分、摘要命中记 1 分，
 * 最后除以词数）。1.5 ≈ 查询词的 3/4 得出现在标题里。
 *
 * 为什么门槛比别的引擎高这么多：B 站结果页只发标题，没有正文/描述。拿到一条
 * 「好图分享236」这种只是碰巧沾了两个字的标题，模型照样能编出一段"解释"来——
 * 所以这一路只做加法：标题几乎就是查询词本身时才收（例如「牢大是什么梗？【网梗指南】」）。
 */
const BILIBILI_MIN_RELEVANCE = 1.5;

/** 解析 B 站搜索结果页（SSR，`h3.bili-video-card__info--tit` 的 title 属性即完整标题）。 */
export function parseBilibiliSearch(html, maxResults = 8) {
  const results = [];
  const seen = new Set();
  const source = String(html ?? '');
  const re = /<a[^>]+href="(\/\/www\.bilibili\.com\/video\/(?:BV[0-9A-Za-z]+|av\d+)[^"]*)"[^>]*>\s*<h3[^>]*class="bili-video-card__info--tit"[^>]*title="([^"]*)"/g;
  let match;
  while ((match = re.exec(source)) !== null && results.length < maxResults) {
    const title = decodeEntities(match[2]).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (title.length < 4) continue;
    const url = normalizeSearchUrl(`https:${match[1]}`);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    results.push({ title, url });
  }
  return results;
}

/** B 站站内搜索（HTML SSR，无 JS；只收标题高度相关的条目，且最多 4 条）。 */
export async function bilibiliSearch(query, config = defaultConfig) {
  const maxResults = Math.min(4, config.maxResults || defaultConfig.maxResults);
  const url = new URL('https://search.bilibili.com/all');
  url.searchParams.set('keyword', query);
  const res = await safeFetch(url.toString(), 900000);
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`B 站搜索 HTTP ${res.statusCode}`);
  const tokens = queryTokens(query);
  return parseBilibiliSearch(res.body, maxResults * 5)
    .filter((item) => relevanceScore(tokens, item) >= BILIBILI_MIN_RELEVANCE)
    .slice(0, maxResults);
}

/** 映射 Tavily 结果：`{ title, url, content, score }` → `{ title, url, snippet }`。 */
export function parseTavilyResponse(payload, maxResults = 8) {
  const list = Array.isArray(payload?.results) ? payload.results : [];
  const results = [];
  const seen = new Set();
  for (const item of list) {
    if (results.length >= maxResults) break;
    const url = normalizeSearchUrl(item?.url);
    if (!url || seen.has(url)) continue;
    const title = decodeEntities(item?.title).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (title.length < 2) continue;
    // Tavily 的 content 本身就是正文摘要，比 Bing/360 的 description 长得多，直接当 snippet 用；
    // 顺手清掉正文里成串的 "| | | 导航/推荐" 噪声（实测游侠/百科类页面会带一长串）。
    const snippet = decodeEntities(item?.content)
      .replace(/(?:\s*\|\s*){2,}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 400);
    seen.add(url);
    results.push({ title, url, ...(snippet.length >= 20 ? { snippet } : {}) });
  }
  return results;
}

/**
 * Tavily 搜索。没配 key 时返回空数组而不是抛错：这是可选的付费源，
 * 新装的桥接没填 key 不该让每次搜索都多一条"引擎失败"的噪声。
 */
export async function tavilySearch(query, config = defaultConfig) {
  const { key } = resolveTavilyApiKey(config);
  if (!key) return [];
  const { url, addresses } = await validateSearchEndpoint(TAVILY_BASE_URL);
  const endpoint = new URL(`${url.toString().replace(/\/+$/, '')}/search`);
  const body = JSON.stringify({
    query,
    max_results: Math.min(config.maxResults || defaultConfig.maxResults, 20),
    search_depth: 'basic',
    include_answer: false,
    include_raw_content: false,
    include_images: false
  });
  const response = await postJson(endpoint, addresses, {
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'qq-bridge-web-search/0.2.0'
    },
    body,
    timeoutMs: config.timeoutMs || DEFAULT_TIMEOUT_MS
  });
  if (response.status < 200 || response.status >= 300) {
    // 只回显状态与简短原因；绝不影响 key。
    let detail = '';
    try {
      const parsed = JSON.parse(response.text);
      const message = typeof parsed?.detail === 'string' ? parsed.detail : parsed?.error?.message ?? parsed?.message;
      if (typeof message === 'string') detail = message.slice(0, 200);
    } catch {}
    throw new Error(`Tavily 搜索 HTTP ${response.status}${detail ? `：${detail}` : ''}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(response.text);
  } catch {
    throw new Error('Tavily 返回了无法解析的响应');
  }
  return parseTavilyResponse(parsed, config.maxResults || defaultConfig.maxResults);
}

/**
 * Tavily 的图片搜索：同一个 /search 接口，只是把 `include_images` 打开。
 *
 * 它返回的是「网页里出现的图片」，比 360/Bing 的图库更贴近"这条内容里的配图"，
 * 但数量少、且不保证是原图，所以只当第三路补充。没配 key 时同样返回空数组。
 */
export async function tavilyImageSearch(query, config = defaultConfig) {
  const { key } = resolveTavilyApiKey(config);
  if (!key) return [];
  const { url, addresses } = await validateSearchEndpoint(TAVILY_BASE_URL);
  const endpoint = new URL(`${url.toString().replace(/\/+$/, '')}/search`);
  const body = JSON.stringify({
    query,
    max_results: Math.min(config.maxResults || defaultConfig.maxResults, 20),
    search_depth: 'basic',
    include_answer: false,
    include_raw_content: false,
    include_images: true,
    include_image_descriptions: true
  });
  const response = await postJson(endpoint, addresses, {
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'qq-bridge-web-search/0.2.0'
    },
    body,
    timeoutMs: config.timeoutMs || DEFAULT_TIMEOUT_MS
  });
  if (response.status < 200 || response.status >= 300) {
    let detail = '';
    try {
      const parsed = JSON.parse(response.text);
      const message = typeof parsed?.detail === 'string' ? parsed.detail : parsed?.error?.message ?? parsed?.message;
      if (typeof message === 'string') detail = message.slice(0, 200);
    } catch {}
    throw new Error(`Tavily 图片搜索 HTTP ${response.status}${detail ? `：${detail}` : ''}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(response.text);
  } catch {
    throw new Error('Tavily 返回了无法解析的响应');
  }
  return Array.isArray(parsed?.images) ? parsed.images : [];
}

/**
 * 查询词切词：英文按单词（≥3 字符），中文按二元组。
 * 只用来给结果排序，不参与搜索本身。
 */
export function queryTokens(query) {
  const text = String(query ?? '').toLowerCase();
  const tokens = new Set();
  for (const word of text.match(/[a-z0-9][a-z0-9+._-]{2,}/g) ?? []) tokens.add(word);
  for (const run of text.match(/[\u4e00-\u9fff]+/g) ?? []) {
    for (let i = 0; i + 2 <= run.length; i += 1) tokens.add(run.slice(i, i + 2));
  }
  return [...tokens].slice(0, 30);
}

/** 结果与查询词的重合度（标题命中权重更高）。 */
export function relevanceScore(tokens, item) {
  if (!tokens.length) return 0;
  const title = String(item?.title ?? '').toLowerCase();
  const snippet = String(item?.snippet ?? '').toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (title.includes(token)) score += 2;
    else if (snippet.includes(token)) score += 1;
  }
  return score / tokens.length;
}

/**
 * 结果页里的"假结果"：图片/视频/聚合卡片的链接长得很像正常结果，但点进去没有正文，
 * 摘要位置塞的是页面内联 CSS（实测 360 的 `_360图片` 卡片就是这样）。
 * 这类条目必须挡在合并之前，否则它会因为标题里恰好包含完整查询词而排到第一位。
 */
export function isNoisyResult(item) {
  const url = String(item?.url ?? '');
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  if (['image.so.com', 'ai.so.com', 'image.baidu.com', 'pic.sogou.com', 'v.sogou.com'].includes(host)) return true;
  // 影视/短视频聚合的"搜索结果壳"（tv.360kan.com/s?q=…）：点进去是另一个搜索页，
  // 本身没有正文，却因为标题里塞了完整查询词而稳居第一，必须挡掉。
  if (host === 'tv.360kan.com' || host === 'news.so.com') return true;
  if (/[?&]src=imageonebox/i.test(url)) return true;
  const title = String(item?.title ?? '');
  if (/(_360|_搜狗|_百度)?图片$/.test(title) || /^(图片|视频)[\-—_]/.test(title)) return true;
  if (/(短视频大全|在线观看|视频大全)$/.test(title)) return true;
  // 任何站点上"又一个搜索/聚合页"的 URL：/s?q=… /search?q=… /so?…
  if (/^\/?(s|search|so)\?/i.test(new URL(url).pathname + new URL(url).search) && /[?&](q|query|word|keyword)=/i.test(url)) return true;
  const snippet = String(item?.snippet ?? '');
  if (snippet && /(margin|padding|font-size|display\s*:|background-image|#[a-z][\w-]*\s*\{|\.[\w-]+\s*\{)/i.test(snippet)) return true;
  return false;
}

/** 摘要里混进 CSS/脚本/标签时清理掉（后面的都不是人话）。 */
export function cleanSnippet(text, maxChars = 500) {
  const raw = String(text ?? '').replace(/<[^>]*>/g, ' ');
  const cut = raw.search(/[{}]/);
  const usable = cut > 0 ? raw.slice(0, cut) : raw;
  return usable.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

/**
 * 合并多个引擎的结果：按 URL / 标题去重，再按与查询词的相关度排序。
 *
 * 只做「加法」不做「裁剪」是这个函数的关键：引擎各自的召回率不一样，去掉某一路的
 * 结果会丢掉长尾；但直接拼接会让「黄仁勋穿 Dior」这种只沾一个词的新闻排在最前面，
 * 所以合并后按相关度重排，靠后的自然被 maxResults 截掉。
 */
export function mergeSearchResults(groups, query, maxResults = 8) {
  const tokens = queryTokens(query);
  const merged = [];
  const byUrl = new Map();
  const seenTitle = new Set();
  groups.flat().forEach((item, index) => {
    if (!item || !item.url) return;
    if (isNoisyResult(item)) return;
    const urlKey = matchUrlKey(item.url);
    const titleKey = matchTitleKey(item.title);
    const existing = urlKey ? byUrl.get(urlKey) : null;
    if (existing) {
      // 同一个页面被多个引擎召回：保留先到的（顺序即引擎优先级），但**把摘要补上**。
      // 否则会出现「DeepSeek 有这条但没摘要、Bing 有摘要」时，摘要被去重逻辑吃掉。
      const existingSnippet = String(existing.item.snippet ?? '').trim();
      const incomingSnippet = String(item.snippet ?? '').trim();
      if (existingSnippet.length < 20 && incomingSnippet.length >= 20) {
        existing.item = { ...existing.item, snippet: item.snippet };
        existing.score = relevanceScore(tokens, existing.item);
      }
      return;
    }
    if (titleKey && titleKey.length >= 8 && seenTitle.has(titleKey)) return;
    const entry = { item, index, score: relevanceScore(tokens, item) };
    if (urlKey) byUrl.set(urlKey, entry);
    if (titleKey && titleKey.length >= 8) seenTitle.add(titleKey);
    merged.push(entry);
  });
  merged.sort((a, b) => b.score - a.score || a.index - b.index);
  return merged.slice(0, maxResults).map((entry) => entry.item);
}

const cache = new Map(); // `${provider}|${query}` -> { at, value }
export function clearSearchCache() {
  cache.clear();
}

/** 只用来对撞两条结果的 URL：去掉协议/www/锚点/查询串/尾斜杠后比较。 */
function matchUrlKey(raw) {
  return String(raw ?? '')
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/[#?].*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/** 标题对撞用：去掉空白与标点，避免「Sauvage Extrait」和「sauvage-extrait」对不上。 */
function matchTitleKey(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
 * 把 `secondary` 的摘要补到 `primary` 的结果上（URL 精确匹配优先，其次标题包含）。
 * 不改变 `primary` 的顺序；`secondary` 里 primary 没有的条目追加在后面（不超过 maxResults）。
 * @returns {{results:object[], withSnippet:number}}
 */
export function mergeSearchSnippets(primary, secondary, maxResults = 8) {
  const usable = (list) => (Array.isArray(list) ? list.filter((item) => item && item.url) : []);
  const donors = usable(secondary);
  const used = new Set();
  const results = usable(primary).map((item) => {
    if (String(item?.snippet ?? '').trim().length >= 20) return item;
    const urlKey = matchUrlKey(item.url);
    const titleKey = matchTitleKey(item.title);
    let donorIndex = donors.findIndex((d, i) => !used.has(i) && urlKey && matchUrlKey(d.url) === urlKey);
    if (donorIndex < 0 && titleKey) {
      donorIndex = donors.findIndex((d, i) => {
        if (used.has(i)) return false;
        const t = matchTitleKey(d.title);
        return t.length >= 8 && (t.includes(titleKey) || titleKey.includes(t));
      });
    }
    if (donorIndex < 0) return item;
    const snippet = String(donors[donorIndex]?.snippet ?? '').trim();
    if (snippet.length < 20) return item;
    used.add(donorIndex);
    return { ...item, snippet };
  });
  for (let i = 0; i < donors.length && results.length < maxResults; i += 1) {
    if (used.has(i)) continue;
    const snippet = String(donors[i]?.snippet ?? '').trim();
    if (snippet.length < 20) continue;
    results.push({ ...donors[i], snippet });
    used.add(i);
  }
  const withSnippet = results.filter((r) => String(r?.snippet ?? '').trim().length >= 20).length;
  return { results, withSnippet };
}

/**
 * 统一入口：按配置选择 provider；`auto` 先试 DeepSeek（与 DSH 同源），失败回退 Bing。
 * @returns {{query:string, provider:'deepseek'|'bing', results:object[], fallbackFrom?:string, note?:string}}
 */
export async function webSearch(query, options = {}) {
  const q = String(query ?? '').trim();
  if (!q) throw new Error('查询词为空');
  const config = { ...loadSearchConfig(options.root ?? process.cwd()), ...(options.config ?? {}) };
  const wanted = options.provider ?? config.provider;
  const engines = Array.isArray(config.engines) && config.engines.length ? config.engines : DEFAULT_ENGINES.slice();
  const cacheKey = `${wanted}|${engines.join('+')}|${q}|${config.maxResults}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  const runners = {
    deepseek: async () => ({ provider: 'deepseek', results: await deepseekSearch(q, config) }),
    bing: async () => ({ provider: 'bing', results: await bingSearch(q, config) }),
    so360: async () => ({ provider: 'so360', results: await so360Search(q, config) }),
    bilibili: async () => ({ provider: 'bilibili', results: await bilibiliSearch(q, config) }),
    tavily: async () => ({ provider: 'tavily', results: await tavilySearch(q, config) })
  };
  const wantedEngines = wanted === 'auto' ? engines : [wanted];

  let value;
  if (wanted !== 'auto') {
    // 显式指定单一引擎时不做任何回退：调用方要的就是这一路，失败必须让它看见原因
    // （调度台/测试都靠这个判断"DeepSeek 到底行不行"）。
    value = { query: q, ...(await runners[wanted]()) };
  } else {
    // 并行跑所有引擎，谁先回来不重要：合并后按与查询词的相关度排序。
    // 单个引擎挂掉不影响整体（Bing 在部分网络下会超时、DeepSeek 可能没配额）。
    const settled = await Promise.allSettled(wantedEngines.map((name) => runners[name]()));
    const succeeded = [];
    const failed = [];
    settled.forEach((outcome, index) => {
      const name = wantedEngines[index];
      if (outcome.status === 'fulfilled' && Array.isArray(outcome.value?.results)) succeeded.push(outcome.value);
      else failed.push({ engine: name, error: outcome.status === 'rejected' ? outcome.reason : new Error('返回格式异常') });
    });
    if (!succeeded.length) {
      const reasons = failed.map((f) => `${f.engine}：${f.error?.message ?? f.error}`).join('；');
      throw new Error(`所有搜索引擎都失败（${reasons || '未知原因'}）`);
    }
    const merged = mergeSearchResults(succeeded.map((s) => s.results), q, config.maxResults);
    value = {
      query: q,
      provider: succeeded.length > 1 ? 'multi' : succeeded[0].provider,
      engines: succeeded.map((s) => s.provider),
      results: merged,
      ...(failed.length
        ? { note: `部分引擎不可用：${failed.map((f) => `${f.engine}（${f.error?.message ?? '失败'}）`).join('；')}` }
        : {})
    };
  }
  // 显式走 DeepSeek 时也可能只回标题（实测「Dior Sauvage Extrait 香调」8 条结果 0 条摘要）。
  // 模型拿着标题里的两三个词就把细节补齐——这才是群里"搜完还瞎说"的现场。
  // 这种情况下补一次 Bing：RSS/HTML 都带 description，能给出可引用的原文摘要。
  if (value.provider === 'deepseek' && Array.isArray(value.results) && value.results.length > 0) {
    const rich = value.results.filter((r) => String(r?.snippet ?? '').trim().length >= 20).length;
    if (rich === 0) {
      try {
        const bing = await runners.bing();
        const merged = mergeSearchSnippets(value.results, bing.results, config.maxResults);
        if (merged.withSnippet > 0) {
          value = {
            ...value,
            results: merged.results,
            snippetFrom: 'bing',
            note: [value.note, '标题来自 DeepSeek 索引，摘要取自 Bing 索引（原样摘录，不是全文）'].filter(Boolean).join('；')
          };
        }
      } catch {
        // 补摘要只是加分项：Bing 挂了就维持原样，后面的 note 会提醒模型「只有标题」。
      }
    }
  }
  // 空结果必须显式说明：以前直接返回 `results: []`，模型分不清「真没搜到」和
  // 「搜索接口静默失效」，会一直换关键词重试（issue #17）。现在给出可操作的下一步。
  // ⚠️ 这段必须在 `cache.set` **之前**：note 走的是「新建对象」而不是原地改，
  // 而缓存里存的是**引用**。反过来写（先缓存、后加 note）时，5 分钟内的重复查询会命中
  // 那个没有 note 的旧对象 —— 恰好是模型最容易开始重试的场景（同一句 query 连着问）。
  if (Array.isArray(value.results) && value.results.length === 0) {
    value = { ...value, note: [value.note, '没有搜到结果（可换个说法/加限定词；仍为空就不要再重复搜索）'].filter(Boolean).join('；') };
  }
  // 有结果、但摘要很少甚至没有时也要说破：群里"搜完还是瞎说"的典型翻车是从标题里的
  // 两三个词把细节补齐（实测：只拿到 "notes/family" 就编出了完整的前中后调）。
  if (Array.isArray(value.results) && value.results.length > 0) {
    const total = value.results.length;
    const withSnippet = value.results.filter((r) => String(r?.snippet ?? '').trim().length >= 20).length;
    if (withSnippet === 0) {
      value = { ...value, note: [value.note, '这些结果只有标题、没有摘要——标题不是内容，别据此补细节；要看内容就用 web_fetch 打开最相关的 1~2 个页面'].filter(Boolean).join('；') };
    } else if (withSnippet < total) {
      value = { ...value, note: [value.note, `只有 ${withSnippet}/${total} 条带摘要；摘要只是摘录，没摘到的部分等于没查到`].filter(Boolean).join('；') };
    }
  }
  cache.set(cacheKey, { at: Date.now(), value });
  if (cache.size > CACHE_MAX_ENTRIES) {
    for (const key of [...cache.keys()].slice(0, cache.size - CACHE_MAX_ENTRIES)) cache.delete(key);
  }
  return value;
}
