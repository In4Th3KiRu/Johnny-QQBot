// QQ 分享卡片（OneBot 的 json / xml 消息段）→ 一行可读文本。
//
// 背景：从别的 App「分享到 QQ」发来的不是文本，是一张卡片。OneBot 侧面看是
//   { type: 'json', data: { data: '<一串 JSON 字符串>' } }
// 桥接以前把它一律压成「[卡片消息]」，模型只拿到四个字，于是网易云歌卡、B 站视频卡、
// 小程序卡在它眼里全是「读不出来的方块」（2026-11-08 的会话里就记为已知短板）。
//
// 实测的两种真实载荷（2026-11-14，示例群消息，已脱敏）：
//   网易云音乐  app=com.tencent.tuwen.lua   meta.news{tag:"网易云音乐",
//               title:"Never Fade Away (永不消逝)", desc:"SAMURAI/Refused",
//               jumpUrl:"https://y.music.163.com/m/song?id=1810257000&uct2=…&fx-…"}
//   B 站分享    app=com.tencent.miniapp_01  meta.detail_1{title:"哔哩哔哩",
//               desc:"《生化危机7/不是英雄》废案版本全流程（中文）",
//               qqdocurl:"https://b23.tv/jpJZknV?share_medium=…&bbid=…"}
// 所以「解析卡片」不需要任何第三方接口：标题、作者、来源、链接全在段里的 JSON 里。
//
// 安全：卡片内容是对方（甚至是任意第三方 App）说了算的，会原样进提示词，因此
//   ① 压掉换行/控制字符 —— 否则一条卡片就能伪造出新的提示词段落；
//   ② 严格限长（默认 300 字符）—— 一张卡片不该比一整段聊天还贵；
//   ③ 只放行 http(s) 链接，且只留少量有意义的 query —— 卡片 JSON 里的
//      `config.token` 是分享凭据，没有任何理由进模型上下文；
//   ④ 解析不出来就退回原来的「[卡片消息]」，不喂半截垃圾。
//
// 纯函数，不读文件、不发网络请求：方便单测（scripts/test-card-text.mjs）。

import { truncateText } from './md-to-plain.js';

const DEFAULT_MAX_CHARS = 300;
// 单张卡片 JSON / XML 的上限：超过就当解析不了。防止有人把几 MB 的字符串当卡片发过来，
// 让 JSON.parse 在事件循环里反复跑。
const MAX_PAYLOAD_CHARS = 200000;
const MAX_FIELD_CHARS = 120;
const MAX_SOURCE_CHARS = 24;
// 链接上限：网易云那种带一堆埋点参数的 jumpUrl 能到 400+ 字符，砍不下来就整条丢掉。
const MAX_URL_CHARS = 120;

// URL 里值得留的 query 参数（短链/正文定位用）。其余 uct2 / fx-* / ts / share_medium /
// bbid / playerUIModeId 之类全是分享埋点。
const KEEP_QUERY_KEYS = new Set([
  'id', 'ids', 'songid', 'aid', 'bvid', 'cid', 'mid', 'p', 'v',
  'q', 'keyword', 'rid', 'vid', 'sid', 'tid', 'eid', 'page', 'albumid'
]);

// 已知 App 的友好名（卡片里没有 tag 时用）。认不出来就保留 app 的后半段。
const APP_LABELS = new Map([
  ['com.tencent.tuwen.lua', '图文'],
  ['com.tencent.miniapp_01', '小程序'],
  ['com.tencent.miniapp', '小程序'],
  ['com.tencent.structmsg', '分享'],
  ['com.tencent.music.lua', '音乐'],
  ['com.tencent.contact.lua', '名片'],
  ['com.tencent.qqconnect', 'QQ互联']
]);

const HTML_ENTITIES = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' ']
]);

function normalizeMax(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MAX_CHARS;
  return Math.min(1200, Math.max(60, Math.floor(n)));
}

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,8});/gi, (whole, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      // 代理区码点单独排除：fromCodePoint 会接受它，但那半个字符谁都用不了。
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
      try { return String.fromCodePoint(code); } catch { return whole; }
    }
    return HTML_ENTITIES.get(body.toLowerCase()) ?? whole;
  });
}

/** 单行化 + 去标签 + 限长。卡片里的字段是第三方可控文本，不能带换行进提示词。 */
function cleanText(value, max = MAX_FIELD_CHARS) {
  const raw = typeof value === 'string' ? value : value == null ? '' : String(value);
  const s = decodeEntities(raw)
    // CDATA 先去壳再删标签：否则 `<![CDATA[夜曲]]>` 会被整段当成一个标签吃掉，
    // xml 卡片就只剩副标题了（真机 xml 卡的 <title> 常带 CDATA）。
    .replace(/<!\[CDATA\[/g, '')
    .replace(/\]\]>/g, ' ')
    .replace(/<[^>]{0,200}>/g, ' ') // 富文本/xml 片段
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u200b\u200e\u200f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateText(s, max);
}

/** 只认 http(s)，只留少量有意义的 query；超长的降级成「域名+路径」。 */
function cleanUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 4000) return '';
  let url;
  try {
    url = new URL(decodeEntities(raw));
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  const kept = [];
  for (const [key, val] of url.searchParams) {
    if (kept.length >= 3) break;
    if (!KEEP_QUERY_KEYS.has(key.toLowerCase())) continue;
    if (!val || val.length > 200) continue;
    kept.push([key, val]);
  }
  const base = `${url.protocol}//${url.host}${url.pathname}`;
  const query = kept.length
    ? '?' + kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
    : '';
  const text = base + query;
  return text.length > MAX_URL_CHARS ? truncateText(base, MAX_URL_CHARS) : text;
}

/**
 * 取出卡片 JSON。段里的 `data.data` 是字符串；也有实现直接给对象。
 * 解析不了返回 null（调用方退回「[卡片消息]」）。
 */
function parseCardPayload(raw) {
  if (raw && typeof raw === 'object') {
    if (raw.data !== raw && (typeof raw.data === 'string' || (raw.data && typeof raw.data === 'object'))) {
      return parseCardPayload(raw.data);
    }
    if (raw.meta || raw.app || raw.prompt) return raw;
    return null;
  }
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > MAX_PAYLOAD_CHARS) return null;
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * meta 的键名不固定：news / music / detail_1 / 数字 appid …… 按已知键优先、
 * 其余按出现顺序兜底，挑信息量最大的那个对象。
 */
function pickCardMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const preferred = ['news', 'music', 'detail_1', 'detail', 'video', 'summary', 'contact'];
  const values = [];
  const seen = new Set();
  for (const key of preferred) {
    const v = meta[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && !seen.has(v)) { seen.add(v); values.push(v); }
  }
  for (const v of Object.values(meta)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && !seen.has(v)) { seen.add(v); values.push(v); }
  }
  let best = null;
  let bestScore = 0;
  for (const v of values) {
    const score = (v.title ? 2 : 0) + (v.desc ? 2 : 0)
      + (v.jumpUrl || v.jumpURL || v.url || v.qqdocurl || v.musicUrl ? 1 : 0);
    if (score > bestScore) { best = v; bestScore = score; }
  }
  return bestScore > 0 ? best : null;
}

/**
 * 取来源 / 正文 / 副标题 / 链接。
 *
 * 两种卡片的字段语义并不一致，这是实测出来的：
 *   - 图文/音乐卡（tuwen.lua、structmsg）：tag=来源（"网易云音乐"），title=正文标题，desc=副标题（作者/歌手）；
 *   - 小程序卡（miniapp_01）：title=应用名（"哔哩哔哩"），desc 才是正文标题，没有 tag。
 * 判据用 app 名（/miniapp/），而不是猜字段——比看有没有 qqdocurl 稳。
 */
/**
 * 取第一个「洗得干净」的候选链接。
 *
 * 不能简单地 `a ?? b`：小程序卡的 `url` 常是 `m.q.qq.com/a/s/…` 这种没有 scheme 的串，
 * 而真正能打开的是它旁边的 `qqdocurl`（https://b23.tv/…）。所以要按优先级试，
 * 谁先洗出合法 http(s) 就用谁。
 */
function firstCleanUrl(candidates) {
  for (const value of candidates) {
    const url = cleanUrl(value);
    if (url) return url;
  }
  return '';
}

function pickCardFields(meta, miniApp = false) {
  const tag = cleanText(meta.tag ?? meta.tagName, MAX_SOURCE_CHARS);
  const title = cleanText(meta.title, MAX_FIELD_CHARS);
  const desc = cleanText(meta.desc ?? meta.description ?? meta.summary, MAX_FIELD_CHARS);
  const url = firstCleanUrl([
    meta.jumpUrl, meta.jumpURL, meta.qqdocurl, meta.url, meta.musicUrl, meta.src
  ]);
  if (miniApp && !tag && title && desc) return { source: title, main: desc, sub: '', url };
  return {
    source: tag,
    main: title || desc,
    sub: title && desc ? desc : '',
    url
  };
}

function composeLine({ source, main, sub, url }, maxChars) {
  const head = source ? `[卡片:${source}]` : '[卡片]';
  const body = [main, sub ? `— ${sub}` : ''].filter(Boolean).join(' ');
  const line = body ? `${head} ${body}` : head;
  // 链接宁可不给，也不给半截：加上它会超预算就整条丢掉，只留标题和来源。
  if (url && `${line} | ${url}`.length <= maxChars) return `${line} | ${url}`;
  return truncateText(line, maxChars);
}

function appLabel(app) {
  const key = String(app ?? '').trim().toLowerCase();
  if (!key) return '';
  if (APP_LABELS.has(key)) return APP_LABELS.get(key);
  const stripped = key.replace(/^com\.tencent\./, '').replace(/\.lua$/, '');
  if (!stripped || stripped === key) return '';
  return truncateText(stripped, MAX_SOURCE_CHARS);
}

/**
 * json 段 → 一行文本。永远返回非空字符串（最差是旧的「[卡片消息]」）。
 * @param {string|object} raw 段的 data.data（JSON 字符串）或整个 data 对象
 * @param {{maxChars?: number}} [options]
 */
export function cardSegmentToText(raw, options = {}) {
  const maxChars = normalizeMax(options.maxChars);
  const payload = parseCardPayload(raw);
  if (!payload) return '[卡片消息]';

  const miniApp = /miniapp/i.test(String(payload.app ?? ''));
  const meta = pickCardMeta(payload.meta);
  if (meta) {
    const fields = pickCardFields(meta, miniApp);
    if (fields.main || fields.sub || fields.url) return composeLine(fields, maxChars);
  }

  // 兜底 1：几乎所有卡片都带一个通用 `prompt`（"[分享]歌名" / "[QQ小程序]标题"）。
  const prompt = cleanText(payload.prompt, 160);
  if (prompt) return truncateText(`[卡片] ${prompt}`, maxChars);
  // 兜底 2：至少说出是哪个 App 的卡片。
  const label = appLabel(payload.app);
  return label ? `[卡片:${label}]` : '[卡片消息]';
}

/**
 * xml 段 → 一行文本。部分 OneBot 实现（老版本/别的网关）把卡片发成 xml。
 * 只抓 title / summary|brief / source / url 四类，抓不到就「[卡片消息]」。
 */
export function xmlCardToText(raw, options = {}) {
  const maxChars = normalizeMax(options.maxChars);
  const s = String(raw ?? '').slice(0, MAX_PAYLOAD_CHARS);
  if (!s.trim()) return '[卡片消息]';
  const pick = (tag) => {
    const m = new RegExp(`<${tag}(?:\\s[^>]{0,200})?>([\\s\\S]{0,600}?)</${tag}>`, 'i').exec(s);
    return m ? m[1] : '';
  };
  const title = cleanText(pick('title'), MAX_FIELD_CHARS);
  const desc = cleanText(pick('summary') || pick('brief') || pick('description'), MAX_FIELD_CHARS);
  // 真机 xml 卡的来源常写成自闭合属性：`<source name="网易云音乐"/>`。
  const sourceAttr = /<source[^>]{0,300}\bname="([^"]{1,200})"/i.exec(s);
  const source = cleanText(
    pick('sourcename') || pick('source') || (sourceAttr ? sourceAttr[1] : ''),
    MAX_SOURCE_CHARS
  );
  const urlAttr = /<msg[^>]{0,400}\burl="([^"]{1,2000})"/i.exec(s);
  const url = cleanUrl(pick('url') || (urlAttr ? urlAttr[1] : ''));
  const line = composeLine({ source, main: title || desc, sub: title && desc ? desc : '', url }, maxChars);
  return line === '[卡片]' ? '[卡片消息]' : line;
}
