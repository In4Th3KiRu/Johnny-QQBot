// 网易云「点歌」：搜索候选、取热评、格式化。
//
// 为什么单独成模块而不是继续塞进 bridge.js：
//   · 搜索/热评都是可单测的 HTTP 逻辑，bridge.js 已经 1.3 万行；
//   · 热评属于外部不可信文本，截断与单行化在这里收口，桥接只负责发送。
//
// 只访问网易云自己的公开接口，不登录、不带 key；song id 一律从本模块的
// 搜索结果里取，从不抓用户给的 URL。
import { truncateText } from './md-to-plain.js';

const API_ORIGIN = 'https://music.163.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 6000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 15000;
const MAX_BODY_CHARS = 500000;
const MAX_QUERY_CHARS = 80;
const MAX_SONG_NAME_CHARS = 60;
const MAX_ARTIST_CHARS = 70;
const MAX_COMMENT_CHARS = 160;
const SEARCH_LIMIT = 6;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const COMMENT_CACHE_TTL_MS = 30 * 60 * 1000;
const HOT_COMMENT_POOL_SIZE = 5;
const CACHE_MAX = 100;

/** 「回复数字选歌」的候选在内存里保留多久。桥接与列表文案共用这个值。 */
export const SONG_REQUEST_TTL_MS = 3 * 60 * 1000;

const searchCache = new Map(); // query -> { value, expiresAt }
const commentCache = new Map(); // songId -> { value: 候选数组|null, expiresAt }

function normalizeTimeout(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(ms)));
}

function normalizeQuery(value) {
  return truncateText(String(value ?? '').replace(/\s+/g, ' ').trim(), MAX_QUERY_CHARS);
}

function readCache(map, key) {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache(map, key, value, ttlMs) {
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (map.size <= CACHE_MAX) return;
  // 先清过期项；仍超限就按插入顺序删最旧的。
  const now = Date.now();
  for (const [entryKey, entry] of map) {
    if (entry.expiresAt <= now) map.delete(entryKey);
  }
  while (map.size > CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** 测试用：清空搜索与热评缓存，避免用例之间互相污染。 */
export function resetSongCaches() {
  searchCache.clear();
  commentCache.clear();
}

/**
 * 识别 `!点歌 关键词` / `！点歌 关键词`。
 *
 * 只认带感叹号、且「点歌」后必须有空白或结束的写法：`!点歌机` 这种普通句子
 * 不会被误当成命令。空关键词返回 query=''，由调用方决定发用法提示。
 */
export function parseSongCommand(input) {
  const text = String(input ?? '').trim();
  const match = /^[!！]\s*点歌(?:\s+([\s\S]+))?$/.exec(text);
  if (!match) return null;
  return { kind: 'search', query: normalizeQuery(match[1] ?? '') };
}

/** 识别「回复数字选歌」的纯数字回复；只接受 0–99。 */
export function parseSongPick(input) {
  const text = String(input ?? '').trim();
  if (!/^\d{1,2}$/.test(text)) return null;
  return Number(text);
}

function normalizeSong(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? '').trim();
  if (!/^\d{1,15}$/.test(id)) return null;
  const name = String(raw.name ?? '').trim();
  if (!name) return null;
  const artistSource = Array.isArray(raw.artists)
    ? raw.artists
    : (Array.isArray(raw.ar) ? raw.ar : []);
  const artists = [...new Set(artistSource
    .map((artist) => String(artist?.name ?? artist ?? '').trim())
    .filter(Boolean))];
  const album = String(raw.album?.name ?? raw.al?.name ?? '').trim();
  return {
    id,
    name,
    artists,
    album,
    durationMs: Math.max(0, Number(raw.duration ?? raw.dt) || 0),
  };
}

async function requestJson(url, { fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('网易云接口超时')), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${API_ORIGIN}/` },
      signal: controller.signal,
    });
    if (!res || res.ok === false || Number(res.status) >= 400) {
      throw new Error(`网易云接口 HTTP ${res?.status ?? 'unknown'}`);
    }
    const body = typeof res.text === 'function' ? await res.text() : '';
    if (typeof body !== 'string' || !body) throw new Error('网易云接口返回空响应');
    if (body.length > MAX_BODY_CHARS) throw new Error('网易云接口响应过大');
    try {
      return JSON.parse(body);
    } catch {
      throw new Error('网易云接口返回非 JSON');
    }
  } finally {
    clearTimeout(timer);
  }
}

const SEARCH_ENDPOINTS = [
  (q, limit) => `${API_ORIGIN}/api/search/get?csrf_token=&s=${encodeURIComponent(q)}&type=1&offset=0&total=true&limit=${limit}`,
  (q, limit) => `${API_ORIGIN}/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&offset=0&limit=${limit}`,
];

/**
 * 取搜索结果原始数组。
 *
 * 2026-12-20：网易云 /api/search/get/web 的 result 变成了整段加密字符串（新反爬），
 * 旧代码把「解析不到 result.songs」当成空结果，于是所有点歌都回「没搜到」。
 * 这里改用老接口 search/get，返回体不是对象时再回退 cloudsearch；两个都不对就抛错，
 * 让调用方提示「搜索失败」，不能把接口异常伪装成「没搜到」。
 */
async function fetchSearchSongs(q, limit, { fetchImpl, timeoutMs }) {
  let lastError = null;
  for (const buildUrl of SEARCH_ENDPOINTS) {
    try {
      const data = await requestJson(buildUrl(q, limit), { fetchImpl, timeoutMs });
      const result = data?.result;
      if (result && typeof result === 'object' && !Array.isArray(result)) {
        return Array.isArray(result.songs) ? result.songs : [];
      }
      lastError = new Error('网易云搜索接口返回格式异常（可能已改为加密响应）');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('网易云搜索接口无响应');
}

/**
 * 搜索网易云歌曲。返回 [{ id, name, artists, album, durationMs }]，最多 limit 首。
 * 网络/接口失败会抛错，由调用方给用户一句「搜索失败」；空结果是正常返回值。
 */
export async function searchNeteaseSongs(query, options = {}) {
  const q = normalizeQuery(query);
  if (!q) return [];
  const limit = Math.min(10, Math.max(1, Number(options.limit) || SEARCH_LIMIT));
  const cacheKey = `${q.toLowerCase()}\u0000${limit}`;
  const cached = readCache(searchCache, cacheKey);
  if (cached !== undefined) return cached.slice();

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('当前环境没有 fetch');
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const rawSongs = await fetchSearchSongs(q, limit, { fetchImpl, timeoutMs });
  const songs = [];
  const seen = new Set();
  const seenTitles = new Set();
  for (const raw of rawSongs) {
    const song = normalizeSong(raw);
    if (!song || seen.has(song.id)) continue;
    // 同一首歌常以不同 id 重复出现（单曲版/专辑版），列表里只留第一条；
    // 歌名相同但歌手不同的翻唱仍然保留。
    const titleKey = `${song.name.toLowerCase()}\u0000${[...song.artists].sort().join('/').toLowerCase()}`;
    if (seenTitles.has(titleKey)) continue;
    seen.add(song.id);
    seenTitles.add(titleKey);
    songs.push(song);
    if (songs.length >= limit) break;
  }
  writeCache(searchCache, cacheKey, songs, SEARCH_CACHE_TTL_MS);
  return songs.slice();
}

/**
 * 把歌名/歌手归一成用于比较的串：小写、去掉括号里的 (Live)/(Remastered)/(feat. xx)、
 * 标点换成空格。搜索引擎给的歌名常带这些尾巴，模型给的可能没有，直接用原串比较会漏配。
 */
function matchKey(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[（(\[【][^）)\]】]*[）)\]】]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * 从搜索结果里挑最像用户要的那一首。
 *
 * 模型分享歌时给的多半是「歌名 + 歌手」甚至一整句（"Inner City Life Goldie"），
 * 所以匹配分三层：整串等于歌名 > 歌名是 query 的前缀/子串 > 歌名词被 query 覆盖的比例；
 * 再叠加歌手命中。搜索排序只作为低权重的次级信号（扣 index*2），不能压过歌名匹配。
 *
 * @param {string} query 歌名（可含歌手词）
 * @param {Array} songs searchNeteaseSongs 的返回值
 * @param {{artist?: string}} [options] 模型单独给的歌手
 * @returns {{song: object, score: number, index: number}|null}
 */
export function pickSongMatch(query, songs, options = {}) {
  const list = Array.isArray(songs) ? songs : [];
  if (!list.length) return null;
  const qKey = matchKey(query);
  const artistHint = matchKey(options.artist);
  const qTokens = new Set(qKey.split(' ').filter(Boolean));
  let best = null;
  list.forEach((song, index) => {
    const titleKey = matchKey(song?.name);
    if (!titleKey) return;
    const titleTokens = titleKey.split(' ').filter(Boolean);
    let score = 0;
    if (qKey && titleKey === qKey) score += 100;
    else if (qKey && titleKey.startsWith(qKey)) score += 60;
    else if (qKey && (qKey.includes(titleKey) || titleKey.includes(qKey))) score += 40;
    else if (titleTokens.length) {
      const covered = titleTokens.filter((token) => qTokens.has(token)).length;
      score += Math.round((covered / titleTokens.length) * 30);
    }
    const artists = (Array.isArray(song?.artists) ? song.artists : []).map(matchKey).filter(Boolean);
    // matchKey 会把括号尾注（(Radio Edit)/(Live)）和歌手词一起抹掉，于是「原版」和
    // 「电台剪辑版」归一后同名，谁排在前面就发谁。这里再补一档**原始**完全相等，
    // 让模型明确写下的那个歌名优先于同名的改编版本。
    const rawTitle = String(song?.name ?? '').trim().toLowerCase();
    if (qKey && rawTitle && rawTitle === String(query ?? '').trim().toLowerCase()) score += 20;
    if (artistHint) {
      if (artists.some((artist) => artist === artistHint || artist.includes(artistHint) || artistHint.includes(artist))) score += 30;
    } else if (artists.some((artist) => qKey.includes(artist))) {
      // 没单独给歌手时，歌手名整串出现在 query 里（"... goldie" / "... roni size"）也算命中。
      // 多词歌手（Roni Size）按词比会永远不中，所以这里比整串。
      score += 15;
    }
    score -= index * 2;
    if (!best || score > best.score) best = { song, score, index };
  });
  return best;
}

function cleanComment(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 取一首歌的网易云热评候选池。优先 hotComments；没有热评时退回 comments。
 * 取点赞前 5 条缓存；每次调用再随机抽一条，所以同一首歌重复点也会换评论。
 * 拿不到就返回 null，绝不编一句「热评」。
 */
export async function fetchHotComment(songId, options = {}) {
  const id = String(songId ?? '').trim();
  if (!/^\d{1,15}$/.test(id)) return null;
  const cached = readCache(commentCache, id);
  if (cached !== undefined) return pickHotComment(cached, options.random);

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') return null;
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  let data;
  try {
    data = await requestJson(`${API_ORIGIN}/api/v1/resource/comments/R_SO_4_${id}?limit=20&offset=0`, { fetchImpl, timeoutMs });
  } catch {
    return null;
  }

  const hot = Array.isArray(data?.hotComments) ? data.hotComments : [];
  const all = hot.length > 0
    ? hot
    : (Array.isArray(data?.comments) ? data.comments : []);
  const candidates = all
    .filter((comment) => cleanComment(comment?.content))
    .sort((a, b) => (Number(b?.likedCount) || 0) - (Number(a?.likedCount) || 0))
    .slice(0, HOT_COMMENT_POOL_SIZE)
    .map((picked) => ({
      content: truncateText(cleanComment(picked.content), MAX_COMMENT_CHARS),
      nickname: truncateText(cleanComment(picked?.user?.nickname ?? picked?.nickname), 30) || '网易云用户',
      likedCount: Math.max(0, Number(picked?.likedCount) || 0),
    }));
  if (candidates.length === 0) {
    writeCache(commentCache, id, null, COMMENT_CACHE_TTL_MS);
    return null;
  }
  writeCache(commentCache, id, candidates, COMMENT_CACHE_TTL_MS);
  return pickHotComment(candidates, options.random);
}

/** 从点赞前 5 的热评里随机抽一条；random 可注入，方便测试。 */
function pickHotComment(pool, random) {
  if (!Array.isArray(pool) || pool.length === 0) return null;
  const value = typeof random === 'function' ? Number(random()) : Math.random();
  const safe = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  const index = Math.min(pool.length - 1, Math.floor(safe * pool.length));
  return { ...pool[index] };
}

/** 把搜索结果排成 QQ 里可直接读的编号列表；每行限长，避免被 splitForQQ 拦腰截断。 */
export function formatSongList(query, songs, options = {}) {
  const list = (Array.isArray(songs) ? songs : []).slice(0, SEARCH_LIMIT);
  const ttlMinutes = Math.max(1, Math.round((Number(options.ttlMs) || SONG_REQUEST_TTL_MS) / 60000));
  const lines = [`🎵 点歌：${normalizeQuery(query) || '（未填歌名）'}`];
  list.forEach((song, index) => {
    const name = truncateText(String(song?.name ?? '').trim(), MAX_SONG_NAME_CHARS) || '未知歌曲';
    const artists = Array.isArray(song?.artists) ? song.artists.filter(Boolean).join(' / ') : '';
    const artistText = artists ? ` — ${truncateText(artists, MAX_ARTIST_CHARS)}` : '';
    lines.push(`${index + 1}. ${name}${artistText}`);
  });
  lines.push(`回复数字选歌，0 取消（${ttlMinutes} 分钟内有效）`);
  return lines.join('\n');
}

/** 热评消息：只发评论正文，不带歌名标题、昵称或点赞数。 */
export function formatHotComment(song, comment) {
  const content = truncateText(cleanComment(comment?.content), MAX_COMMENT_CHARS);
  if (!content) return '';
  return `“${content}”`;
}

/**
 * 「回复数字选歌」的短期状态。按「会话 + 用户」隔离：A 群的 1 不会被
 * B 群的 1 抢走，别人也不能替点歌的人选歌。
 */
export class SongRequestStore {
  constructor({ ttlMs = SONG_REQUEST_TTL_MS, maxEntries = 200, now = () => Date.now() } = {}) {
    this.ttlMs = Math.max(1000, Number(ttlMs) || SONG_REQUEST_TTL_MS);
    this.maxEntries = Math.max(1, Number(maxEntries) || 200);
    this.now = typeof now === 'function' ? now : () => Date.now();
    this.map = new Map();
  }

  _key(key, userId) {
    return `${String(key)}\u0000${String(userId)}`;
  }

  set(key, userId, value) {
    const id = this._key(key, userId);
    // 先删后插：重复点歌时把它移到 LRU 末尾，而不是保留旧位置。
    this.map.delete(id);
    this.map.set(id, { value, expiresAt: this.now() + this.ttlMs });
    this.prune();
    return this;
  }

  get(key, userId) {
    const id = this._key(key, userId);
    const entry = this.map.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.map.delete(id);
      return null;
    }
    return entry.value;
  }

  delete(key, userId) {
    return this.map.delete(this._key(key, userId));
  }

  prune() {
    const now = this.now();
    for (const [id, entry] of this.map) {
      if (entry.expiresAt <= now) this.map.delete(id);
    }
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  /** 可序列化的当前候选；桥接重启前落盘用。 */
  entries() {
    this.prune();
    const now = this.now();
    const entries = [];
    for (const [id, entry] of this.map) {
      const sep = id.indexOf('\u0000');
      if (sep <= 0) continue;
      entries.push({
        key: id.slice(0, sep),
        userId: id.slice(sep + 1),
        value: entry.value,
        expiresAt: entry.expiresAt,
      });
    }
    return entries.filter((entry) => entry.expiresAt > now);
  }

  /** 从 entries() 的结果恢复；过期/结构不合法的条目直接丢弃。 */
  restore(entries) {
    const now = this.now();
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const key = String(entry.key ?? '');
        const userId = String(entry.userId ?? '');
        const value = entry.value;
        const expiresAt = Number(entry.expiresAt);
        if (!key || !userId || !value || !Number.isFinite(expiresAt) || expiresAt <= now) continue;
        if (!Array.isArray(value.songs) || value.songs.length === 0) continue;
        this.map.set(this._key(key, userId), {
          value,
          // 不信任磁盘上的超长 TTL：恢复后最多再活一个完整 TTL。
          expiresAt: Math.min(expiresAt, now + this.ttlMs),
        });
      }
    }
    this.prune();
    return this;
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }
}
