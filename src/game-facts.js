// 全群共享的游戏折扣/发售/活动事实库（统一口径）。
//
// 为什么要有这个库：
//   · 各群会话互相独立，同一个冬促在不同群可能被说成不同日期；
//   · 模型凭搜索摘要容易把「某游戏在 PS/Epic 打折」泛化成「Steam 冬促开始」；
//   · 群里分享的折扣信息至少要能追到来源（优先小黑盒、游民星空、3DM），且一旦核实，
//     所有群都应使用同一份日期/平台/价格口径。
//
// 本模块只做纯数据与渲染：读/写 JSON、时间解析（默认北京时间）、按游戏/活动去重、
// 关键词检索、生成注入提示词的口径块。HTTP 路由和 MCP 工具在 bridge.js /
// mcp-snowluma-safe.js 里接入。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const GAME_FACTS_MAX_ENTRIES = 300;
export const PREFERRED_GAME_SOURCES = Object.freeze(['小黑盒', '游民星空', '3DM']);

// 预热种子：已联网核实过的两条当前活动口径（2026-12-20 核实）。
// 仅当 state/game-facts.json 尚不存在时启用，首次启动会落盘成正常数据文件。
export const SEED_GAME_FACTS = Object.freeze([
  {
    game: 'Steam',
    event: '2026 冬季特卖（冬促）',
    platform: 'Steam 全站',
    region: '全球',
    startAt: '2026-12-18 02:00',
    endAt: '2027-01-05 02:00',
    discount: '全站季节性大促（各游戏折扣以商店页为准）',
    statement: 'Steam 2026 冬季特卖（冬促）于北京时间 2026-12-18 02:00 开启，2027-01-05 02:00 结束，共 18 天；不是 12 月 21 日零点开始。21 号开始的是《黑神话：悟空》在 PS/微软商店/Epic 的冬季特卖，别把两者说成同一件事。',
    aliases: ['Steam 冬促', '冬促', 'Steam 冬季特卖', 'Steam Winter Sale', 'Steam冬季特卖'],
    sources: [
      'https://www.gamersky.com/news/202612/2272993.shtml',
      'https://www.3dmgame.com/news/202612/3963199.html',
      'https://www.xiaoheihe.cn/app/bbs/link/199892268',
    ],
  },
  {
    game: '黑神话：悟空',
    event: '2026 冬季特卖',
    platform: 'Steam、WeGame',
    region: '国区',
    startAt: '2026-12-18 02:00',
    endAt: '2027-01-05 02:00',
    discount: '全平台数字版七折：标准版 187.6 元、豪华版 229.6 元',
    statement: '《黑神话：悟空》冬季特卖全平台数字版七折（标准版折后 187.6 元、豪华版 229.6 元）；Steam 与 WeGame 档期为北京时间 2026-12-18 02:00 至 2027-01-05 02:00。',
    aliases: ['黑神话', '悟空', '黑神话悟空', 'Black Myth Wukong'],
    sources: [
      'https://www.gamersky.com/news/202612/2273229.shtml',
      'https://www.xiaoheihe.cn/app/bbs/link/199903227',
    ],
  },
  {
    game: '黑神话：悟空',
    event: '2026 冬季特卖',
    platform: 'PlayStation Store、微软商店、Epic',
    region: '国区',
    startAt: '2026-12-21 00:00',
    endAt: '2027-01-07 24:00',
    discount: '全平台数字版七折：标准版 187.6 元、豪华版 229.6 元',
    statement: '《黑神话：悟空》冬季特卖全平台数字版七折（标准版折后 187.6 元、豪华版 229.6 元）；PlayStation Store、微软商店、Epic 档期为北京时间 2026-12-21 00:00 至 2027-01-07 24:00（即 1 月 8 日 00:00）。',
    aliases: ['黑神话', '悟空', '黑神话悟空', 'PlayStation', 'Epic', '微软商店'],
    sources: [
      'https://www.gamersky.com/news/202612/2273229.shtml',
      'https://www.gamersky.com/news/202612/2267897.shtml',
      'https://www.xiaoheihe.cn/app/bbs/link/199903227',
    ],
  },
]);

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function nowIso() {
  return new Date().toISOString();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function cleanText(value, max = 400) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/\[CQ:/gi, '[CQ：')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isValidDateParts(y, mo, d) {
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return false;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * 解析时间输入，返回 UTC ISO 字符串；无法识别时返回 ''。
 * 没有显式时区的一律按北京时间（Asia/Shanghai, UTC+8）解释。
 * 支持：
 *   2026-12-18 02:00 / 2026-12-18 02:00:00 / 2026-12-18 / 2026年12月18日 02:00
 *   2026-12-18T02:00:00+08:00 / 2026-12-18T02:00:00Z
 *   2027-01-07 24:00（按次日 00:00 处理，新闻里常见「到 1 月 7 日 24 时」）
 */
export function parseBeijingTime(input) {
  if (input === null || input === undefined) return '';
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? '' : input.toISOString();
  if (typeof input === 'number') return Number.isFinite(input) ? new Date(input).toISOString() : '';
  let s = String(input).trim();
  if (!s) return '';
  s = s.replace(/[年月]/g, '-').replace(/日/g, ' ').replace(/\s+/g, ' ').trim();
  let nextDay = false;
  s = s.replace(
    /(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})([ T])(\d{1,2}):(\d{2})(?::(\d{2}))?/,
    (m, date, sep, h, mi, se) => {
      if (Number(h) === 24 && Number(mi) === 0 && Number(se || 0) === 0) {
        nextDay = true;
        return `${date}${sep}00:${mi}${se ? `:${se}` : ''}`;
      }
      return m;
    }
  );
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  if (hasTz) {
    let ms = Date.parse(s);
    if (Number.isNaN(ms)) return '';
    if (nextDay) ms += DAY_MS;
    return new Date(ms).toISOString();
  }
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?)?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = Number(m[4] ?? 0);
    const mi = Number(m[5] ?? 0);
    const se = Number(m[6] ?? 0);
    if (!isValidDateParts(y, mo, d) || h > 23 || mi > 59 || se > 59) return '';
    let ms = Date.UTC(y, mo - 1, d, h, mi, se) - BEIJING_OFFSET_MS;
    if (nextDay) ms += DAY_MS;
    return new Date(ms).toISOString();
  }
  let ms = Date.parse(`${s.replace(' ', 'T')}+08:00`);
  if (Number.isNaN(ms)) return '';
  if (nextDay) ms += DAY_MS;
  return new Date(ms).toISOString();
}

/** UTC 时间 → 北京时间文本（YYYY-MM-DD HH:mm）。 */
export function formatBeijingTime(value) {
  const ms = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + BEIJING_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

export function hostOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

const SOURCE_HOST_RULES = [
  { pattern: /(^|\.)xiaoheihe\.cn$/i, name: '小黑盒' },
  { pattern: /(^|\.)gamersky\.com$/i, name: '游民星空' },
  { pattern: /(^|\.)3dmgame\.com$/i, name: '3DM' },
  { pattern: /(^|\.)steampowered\.com$/i, name: 'Steam' },
  { pattern: /(^|\.)epicgames\.com$/i, name: 'Epic Games' },
  { pattern: /(^|\.)playstation\.com$/i, name: 'PlayStation' },
  { pattern: /(^|\.)xbox\.com$/i, name: 'Xbox' },
  { pattern: /(^|\.)weibo\.(com|cn)$/i, name: '微博' },
  { pattern: /(^|\.)bilibili\.com$/i, name: 'B站' },
];

export function sourceNameFromUrl(url) {
  const host = hostOf(url);
  if (!host) return '';
  const hit = SOURCE_HOST_RULES.find((rule) => rule.pattern.test(host));
  return hit ? hit.name : host.replace(/^www\./, '');
}

export function isPreferredGameSource(source, preferred = PREFERRED_GAME_SOURCES) {
  const names = (Array.isArray(preferred) ? preferred : PREFERRED_GAME_SOURCES)
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean);
  const name = String(source?.name ?? '').trim().toLowerCase();
  if (name && names.some((p) => name.includes(p) || p.includes(name))) return true;
  const host = hostOf(source?.url ?? source);
  if (!host) return false;
  const hostPatterns = [
    { p: '小黑盒', pattern: /(^|\.)xiaoheihe\.cn$/i },
    { p: '游民星空', pattern: /(^|\.)gamersky\.com$/i },
    { p: '3dm', pattern: /(^|\.)3dmgame\.com$/i },
  ];
  return hostPatterns.some(({ p, pattern }) => names.includes(p) && pattern.test(host));
}

/**
 * 规范化来源列表：支持字符串 URL 或 { name, url, publishedAt }。
 * 只保留 http(s) URL，按 URL 去重，最多 8 条。
 */
export function normalizeSources(input, { preferred = PREFERRED_GAME_SOURCES } = {}) {
  const list = Array.isArray(input) ? input : (input ? [input] : []);
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    let url = '';
    let name = '';
    let publishedAt = '';
    if (typeof raw === 'string') {
      url = raw.trim();
    } else if (raw && typeof raw === 'object') {
      url = String(raw.url ?? raw.link ?? '').trim();
      name = cleanText(raw.name ?? raw.site ?? raw.source ?? '', 40);
      publishedAt = parseBeijingTime(raw.publishedAt ?? raw.published ?? raw.date);
    }
    if (!/^https?:\/\//i.test(url)) continue;
    url = url.replace(/\s+/g, '').slice(0, 500);
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (!name) name = sourceNameFromUrl(url);
    const item = { name: name || '来源', url };
    if (publishedAt) item.publishedAt = publishedAt;
    item.preferred = isPreferredGameSource(item, preferred);
    out.push(item);
    if (out.length >= 8) break;
  }
  return out;
}

export function normalizeGameFact(raw = {}, { preferred = PREFERRED_GAME_SOURCES } = {}) {
  const created = parseBeijingTime(raw.createdAt) || nowIso();
  const updated = parseBeijingTime(raw.updatedAt) || created;
  const verified = parseBeijingTime(raw.verifiedAt) || updated;
  const game = cleanText(raw.game ?? raw.name, 80);
  const event = cleanText(raw.event ?? raw.title ?? raw.topic, 80);
  const platform = cleanText(raw.platform ?? raw.platforms, 120);
  const region = cleanText(raw.region, 60);
  const discount = cleanText(raw.discount ?? raw.price, 300);
  const statement = cleanText(raw.statement ?? raw.detail ?? raw.summary, 700);
  const aliasInput = Array.isArray(raw.aliases)
    ? raw.aliases
    : String(raw.aliases ?? '').split(/[,，、;；]/);
  const aliases = [...new Set(aliasInput.map((v) => cleanText(v, 30)).filter(Boolean))].slice(0, 12);
  const sources = normalizeSources(raw.sources, { preferred });
  const startAt = parseBeijingTime(raw.startAt ?? raw.start);
  const endAt = parseBeijingTime(raw.endAt ?? raw.end);
  return {
    id: cleanText(raw.id, 60),
    game,
    event,
    platform,
    region,
    discount,
    statement,
    aliases,
    startAt,
    endAt,
    sources,
    verifiedAt: verified,
    createdAt: created,
    updatedAt: updated,
    revision: Math.max(1, Number(raw.revision) || 1),
  };
}

export function factDedupeKey(fact) {
  const norm = (v) => String(v ?? '').toLowerCase().replace(/[\s·・,，、/（）()【】[\]-]/g, '');
  return [norm(fact?.game), norm(fact?.event), norm(fact?.platform), norm(fact?.region)].join('|');
}

function factIdForKey(key) {
  return `gf_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10)}`;
}

function validateFact(fact) {
  if (!fact.game) throw new Error('game 不能为空（游戏/平台/活动对象，例如 Steam、黑神话：悟空）');
  if (!fact.event) throw new Error('event 不能为空（活动/事件，例如 冬季特卖）');
  if (!fact.statement && !fact.discount) throw new Error('statement 或 discount 至少填一个，写清核实后的口径');
  if (!fact.sources.length) throw new Error('sources 至少需要一条 http(s) 来源 URL（先用 web_fetch/web_visit 读原文核实）');
  if (fact.startAt && fact.endAt && Date.parse(fact.endAt) <= Date.parse(fact.startAt)) {
    throw new Error('endAt 必须晚于 startAt');
  }
}

export function capGameFacts(entries, max = GAME_FACTS_MAX_ENTRIES) {
  const list = (Array.isArray(entries) ? entries : []).filter(Boolean);
  const limit = Math.max(1, Number(max) || GAME_FACTS_MAX_ENTRIES);
  if (list.length <= limit) return list;
  const now = Date.now();
  const rank = (f) => {
    const end = Date.parse(f.endAt);
    if (Number.isFinite(end) && end < now) return 0;
    const start = Date.parse(f.startAt);
    if (Number.isFinite(start) && start > now) return 2;
    return 1;
  };
  return list
    .slice()
    .sort((a, b) => (rank(b) - rank(a))
      || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    .slice(0, limit);
}

/**
 * 新增或更新一条共享事实。
 * 去重键：game + event + platform + region（规范化后）。
 * 同一活动的不同平台/地区分开存（例如黑神话 Steam/WeGame 与 PS/Epic 档期不同）。
 */
export function upsertGameFact(entries, input = {}, { now = new Date(), preferred = PREFERRED_GAME_SOURCES, max = GAME_FACTS_MAX_ENTRIES } = {}) {
  const raw = (input && typeof input === 'object') ? input : {};
  const stamp = now instanceof Date ? now.toISOString() : (parseBeijingTime(now) || nowIso());
  const draft = normalizeGameFact({
    ...raw,
    createdAt: raw.createdAt,
    updatedAt: stamp,
    verifiedAt: raw.verifiedAt || stamp,
  }, { preferred });
  if ((raw.startAt ?? raw.start) && !draft.startAt) {
    throw new Error('startAt 时间格式无法识别（可用：2026-12-18 02:00、2026-12-18T02:00:00+08:00 或 2026-12-18）');
  }
  if ((raw.endAt ?? raw.end) && !draft.endAt) {
    throw new Error('endAt 时间格式无法识别（可用：2027-01-05 02:00、2027-01-05T02:00:00+08:00 或 2027-01-05）');
  }
  const list = (Array.isArray(entries) ? entries : []).map((e) => normalizeGameFact(e, { preferred }));
  const key = factDedupeKey(draft);
  const index = list.findIndex((e) => factDedupeKey(e) === key || (draft.id && e.id === draft.id));
  if (index >= 0) {
    const prev = list[index];
    const merged = normalizeGameFact({
      ...prev,
      game: draft.game || prev.game,
      event: draft.event || prev.event,
      platform: draft.platform || prev.platform,
      region: draft.region || prev.region,
      discount: draft.discount || prev.discount,
      statement: draft.statement || prev.statement,
      startAt: draft.startAt || prev.startAt,
      endAt: draft.endAt || prev.endAt,
      aliases: [...(prev.aliases ?? []), ...(draft.aliases ?? [])].slice(0, 12),
      sources: [...(prev.sources ?? []), ...(draft.sources ?? [])],
      verifiedAt: raw.verifiedAt ? draft.verifiedAt : stamp,
      createdAt: prev.createdAt || stamp,
      updatedAt: stamp,
      revision: (Number(prev.revision) || 1) + 1,
      id: prev.id || factIdForKey(key),
    }, { preferred });
    validateFact(merged);
    list[index] = merged;
    return { entries: capGameFacts(list, max), fact: merged, created: false };
  }
  validateFact(draft);
  const created = normalizeGameFact({
    ...draft,
    id: factIdForKey(key),
    createdAt: stamp,
    updatedAt: stamp,
    revision: 1,
  }, { preferred });
  list.push(created);
  return { entries: capGameFacts(list, max), fact: created, created: true };
}

export function describeGameFactStatus(fact, now = Date.now()) {
  const start = Date.parse(fact?.startAt ?? '');
  const end = Date.parse(fact?.endAt ?? '');
  if (Number.isFinite(start) && now < start) return '未开始';
  if (Number.isFinite(end) && now > end) return '已结束';
  if (Number.isFinite(start) || Number.isFinite(end)) return '进行中';
  return '日期未确认';
}

export function publicGameFact(fact, { now = Date.now() } = {}) {
  const startText = formatBeijingTime(fact.startAt);
  const endText = formatBeijingTime(fact.endAt);
  return {
    id: fact.id,
    game: fact.game,
    event: fact.event,
    platform: fact.platform,
    region: fact.region,
    discount: fact.discount,
    statement: fact.statement,
    aliases: fact.aliases,
    startAt: fact.startAt,
    endAt: fact.endAt,
    startText,
    endText,
    timezone: 'Asia/Shanghai',
    status: describeGameFactStatus(fact, now),
    sources: fact.sources,
    verifiedAt: fact.verifiedAt,
    verifiedText: formatBeijingTime(fact.verifiedAt),
    updatedAt: fact.updatedAt,
    updatedText: formatBeijingTime(fact.updatedAt),
    revision: fact.revision,
  };
}

function statusRank(fact, now) {
  const start = Date.parse(fact?.startAt ?? '');
  const end = Date.parse(fact?.endAt ?? '');
  if (Number.isFinite(start) && now < start) return 1;
  if (Number.isFinite(end) && now > end) return 2;
  return 0;
}

function sortFactsForView(facts, now) {
  return facts.slice().sort((a, b) => {
    const ra = statusRank(a, now);
    const rb = statusRank(b, now);
    if (ra !== rb) return ra - rb;
    if (ra === 2) {
      return String(b.endAt ?? '').localeCompare(String(a.endAt ?? ''))
        || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
    }
    return String(a.startAt || '9999').localeCompare(String(b.startAt || '9999'))
      || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
  });
}

/**
 * 关键词检索：先过滤（默认保留未结束 + 最近 14 天内结束的，便于纠正刚过期的说法）再截断。
 * 多个词按空格/逗号拆开，要求全部命中（或者整串命中）。
 */
export function searchGameFacts(entries, { q = '', now = Date.now(), max = 12, includeEndedDays = 14 } = {}) {
  const needle = String(q ?? '').trim().toLowerCase();
  const tokens = needle.split(/[\s,，、/]+/).filter(Boolean);
  const cutoff = now - Math.max(0, Number(includeEndedDays) || 0) * DAY_MS;
  const list = (Array.isArray(entries) ? entries : [])
    .filter((f) => {
      const end = Date.parse(f?.endAt ?? '');
      return !Number.isFinite(end) || end >= cutoff;
    })
    .filter((f) => {
      if (!needle) return true;
      const hay = [
        f.game, f.event, f.platform, f.region, f.discount, f.statement,
        ...(f.aliases ?? []),
        ...(f.sources ?? []).map((s) => `${s.name} ${s.url}`),
      ].join(' ').toLowerCase();
      return hay.includes(needle) || tokens.every((tok) => hay.includes(tok));
    });
  return sortFactsForView(list, now).slice(0, Math.max(1, Math.min(30, Number(max) || 12)));
}

function formatFactLine(fact) {
  const parts = [];
  if (fact.platform) parts.push(`平台：${fact.platform}`);
  if (fact.region) parts.push(`地区：${fact.region}`);
  const s = formatBeijingTime(fact.startAt);
  const e = formatBeijingTime(fact.endAt);
  if (s || e) parts.push(`时间：${s || '—'} 至 ${e || '—'}（北京时间）`);
  if (fact.discount) parts.push(`折扣/价格：${fact.discount}`);
  if (fact.statement) parts.push(`口径：${fact.statement}`);
  const srcs = (fact.sources ?? []).slice(0, 2)
    .map((x) => (x.url ? `${x.name} ${x.url}` : x.name))
    .join('；');
  if (srcs) parts.push(`来源：${srcs}${(fact.sources ?? []).length > 2 ? ` 等${fact.sources.length}个来源` : ''}`);
  if (fact.verifiedAt) parts.push(`核实：${formatBeijingTime(fact.verifiedAt)}`);
  const title = fact.event ? `${fact.game} · ${fact.event}` : fact.game;
  return `- ${title}｜${parts.join('｜')}`;
}

export const GAME_FACTS_USAGE_RULE = '【用法】分享或回答游戏折扣/发售/活动前先 qq_game_fact_query 查这里；库里没有就先 web_fetch/web_visit 读原文核实（优先小黑盒、游民星空、3DM），再用 qq_game_fact_save 写入共享库后再发；查不到就别说具体日期，别凭印象编。';

/**
 * 生成注入每条提示词的「全群统一口径」块。
 * 只注入未结束（或没有结束时间）的条目，进行中优先、即将开始其次；最多 max 条。
 */
export function buildGameFactsContext(entries, max = 6, { now = Date.now() } = {}) {
  const limit = Math.max(1, Math.min(20, Number(max) || 6));
  const usable = (Array.isArray(entries) ? entries : [])
    .filter((f) => {
      const end = Date.parse(f?.endAt ?? '');
      return !Number.isFinite(end) || end >= now;
    });
  const picked = sortFactsForView(usable, now).slice(0, limit);
  const lines = picked.map(formatFactLine);
  return [
    '【全群统一游戏资讯口径（共享事实库，已核实）】',
    '以下是所有 QQ 群共用的游戏折扣/发售/活动口径。涉及同一活动时，日期、平台、价格、说法必须与这里一致，不得改口或自行推算；与本会话记忆或以前说法冲突时以这里为准，必要时主动纠正。',
    ...(lines.length ? lines : ['- （暂无已核实条目）']),
    GAME_FACTS_USAGE_RULE,
  ].join('\n');
}

/**
 * 读取事实库。文件不存在返回 []；读失败/JSON 损坏则另存原文并抛错，
 * 让上层暂停写入，避免用空数组覆盖磁盘数据。
 */
export function loadGameFacts(file, { onCorrupt } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return SEED_GAME_FACTS.map((item) => normalizeGameFact(item));
    }
    throw new Error(`共享游戏资讯库读取失败（${error?.code || 'unknown'}）：${error?.message ?? error}`);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!text.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const quarantine = `${file}.corrupt-${Date.now()}`;
    try { fs.writeFileSync(quarantine, text, { encoding: 'utf8', mode: 0o600 }); } catch {}
    const message = `共享游戏资讯库 JSON 解析失败，原文已另存为 ${quarantine}：${error?.message ?? error}`;
    onCorrupt?.(message);
    throw new Error(message);
  }
  const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.facts) ? parsed.facts : null);
  if (!rawList) {
    const quarantine = `${file}.corrupt-${Date.now()}`;
    try { fs.writeFileSync(quarantine, text, { encoding: 'utf8', mode: 0o600 }); } catch {}
    const message = `共享游戏资讯库顶层结构不对，原文已另存为 ${quarantine}`;
    onCorrupt?.(message);
    throw new Error(message);
  }
  return rawList
    .map((item) => normalizeGameFact(item))
    .filter((f) => f.game && f.event);
}

export function saveGameFacts(file, entries, { max = GAME_FACTS_MAX_ENTRIES } = {}) {
  const facts = capGameFacts(
    (Array.isArray(entries) ? entries : []).map((e) => normalizeGameFact(e)).filter((f) => f.game && f.event),
    max
  );
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: nowIso(), facts }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    let lastError;
    for (let i = 0; i < 4; i += 1) {
      try {
        fs.renameSync(tmp, file);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) break;
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1)); } catch {}
      }
    }
    if (lastError) throw lastError;
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch {}
    throw error;
  }
  return { facts };
}
