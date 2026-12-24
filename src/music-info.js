// 网易云音乐分享卡片 → 曲目信息 + 歌词节选
//
// 为什么要有这一层：QQ 分享的网易云卡片段里只有歌名/歌手/跳转链接，没有音频；
// 而模型是纯文本的 —— 歌它「听」不了。能给它的是「这首歌在唱什么」：曲目元信息
// 加一小段歌词（有译文再给两行译文），这样它聊歌时至少有据可依，
// 而不是点开链接看见一个空壳、然后说「没声」。
//
// 数据来源只有网易云自己的公开接口（https://music.163.com/api/...）：
// 不填 key、不要登录、不经过任何第三方解析服务。
// 卡片里的 jumpUrl 是**用户可控 URL**，所以从不直接抓取 ——
// 只从里面取一个数字 song id，真正请求的 URL 由本模块拼出来。

const API_ORIGIN = 'https://music.163.com';
const SONG_HOSTS = new Set(['music.163.com', 'y.music.163.com', 'm.music.163.com']);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 4000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 200;
const MAX_BODY_CHARS = 200000;
const MAX_SONG_IDS = 2;
const MAX_WALK_DEPTH = 6;
const LYRIC_LINE_LIMIT = 4;
const TRANSLATION_LINE_LIMIT = 2;
const MAX_LINE_CHARS = 60;
const MAX_HINT_CHARS = 260;

// 歌词文件头部的制作人员行（「作词 : 某某」这类），对聊歌没用，还占位置。
const CREDIT_RE = /^(作词|作曲|编曲|制作人|监制|出品|发行|录音|混音|母带|和声|吉他|贝斯|鼓|键盘|弦乐|词|曲|lyrics?|composer|lyricist|arranger|producer)\s*[:：]/i;
const TIMESTAMP_RE = /\[[^\]]{0,12}\]/g;
const NOISE_RE = /^(纯音乐.*|请欣赏.*|instrumental)$/i;
// 全是感叹词的歌词行（"Yeah" / "Oh" 这类），留着也说明不了这首歌在唱什么。
const INTERJECTION_RE = /^(yeah|yeah yeah|oh|ooh|ah|aha|hey|ho|la+|na+|uh|hmm|woo|whoa|woah)$/i;

const cache = new Map();

function normalizeTimeout(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(ms)));
}

function pushSongId(list, id) {
  if (!id || list.includes(id) || list.length >= MAX_SONG_IDS) return;
  list.push(id);
}

/** 从网易云分享链接里取歌 id；非网易云 / 非 http(s) / id 不像数字都返回 null。 */
export function neteaseSongIdFromUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!SONG_HOSTS.has(url.hostname.toLowerCase())) return null;
  const queryId = url.searchParams.get('id');
  if (/^\d{1,12}$/.test(String(queryId ?? ''))) return String(queryId);
  // 老式 hash 路由：https://music.163.com/#/song?id=42
  if (url.hash.includes('?')) {
    const hashed = new URLSearchParams(url.hash.slice(url.hash.indexOf('?') + 1)).get('id');
    if (/^\d{1,12}$/.test(String(hashed ?? ''))) return String(hashed);
  }
  // https://music.163.com/song/42
  const matched = url.pathname.match(/\/song\/(\d{1,12})(?:\/|$)/);
  return matched ? matched[1] : null;
}

function walkForSongIds(value, list, depth = 0) {
  if (value == null || depth > MAX_WALK_DEPTH) return;
  if (typeof value === 'string') {
    if (value.length > 8 && value.includes('music.163.com')) pushSongId(list, neteaseSongIdFromUrl(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkForSongIds(item, list, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    // meta.music.id 这种纯数字 song id（没有链接时也能认）
    if (key === 'music' && item && typeof item === 'object' && /^\d{6,12}$/.test(String(item.id ?? ''))) {
      pushSongId(list, String(item.id));
    }
    walkForSongIds(item, list, depth + 1);
  }
}

function cardPayloadObjects(seg) {
  if (!seg || typeof seg !== 'object') return [];
  const data = seg.data ?? {};
  if (seg.type === 'json') {
    let payload = data.data ?? data;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        return [];
      }
    }
    return payload && typeof payload === 'object' ? [payload] : [];
  }
  if (seg.type === 'xml') {
    const raw = String(data.data ?? data.xml ?? '');
    return raw ? [{ __xml: raw }] : [];
  }
  return [];
}

/** 一条消息的所有段里出现的网易云歌 id（去重，最多两个）。 */
export function extractNeteaseSongIds(segments) {
  const ids = [];
  for (const seg of Array.isArray(segments) ? segments : []) {
    for (const payload of cardPayloadObjects(seg)) {
      if (typeof payload.__xml === 'string') {
        for (const url of payload.__xml.match(/https?:\/\/[^\s"'<>]+/g) ?? []) pushSongId(ids, neteaseSongIdFromUrl(url));
        continue;
      }
      walkForSongIds(payload, ids);
    }
  }
  return ids;
}

function dedupeKey(line) {
  return line
    .replace(/^(yeah|oh|ooh|ah|aha|hey|woah|whoa|uh|hmm)\s+/i, '') // 句首语气词不算新句子
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
}

function parseLyricLines(raw, limit) {
  const text = typeof raw === 'string' ? raw : '';
  if (!text) return [];
  const lines = [];
  const seen = new Set();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(TIMESTAMP_RE, ' ').replace(/\s+/g, ' ').trim();
    if (line.length < 3 || line.length > MAX_LINE_CHARS) continue;
    if (CREDIT_RE.test(line) || NOISE_RE.test(line) || INTERJECTION_RE.test(line)) continue;
    const key = dedupeKey(line);
    if (!key || seen.has(key)) continue; // 副歌反复（含「Yeah we lost everything」这种换气重唱），别给重复内容
    seen.add(key);
    lines.push(line);
    if (lines.length >= limit) break;
  }
  return lines;
}

function formatDuration(ms) {
  const total = Math.round(Number(ms) / 1000);
  if (!Number.isFinite(total) || total <= 0) return '';
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

async function requestJson(url, { fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('音乐接口超时')), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${API_ORIGIN}/` },
      signal: controller.signal,
    });
    if (!res || res.ok === false) return null;
    if (Number(res.status) >= 400) return null;
    const body = typeof res.text === 'function' ? await res.text() : '';
    if (typeof body !== 'string' || !body || body.length > MAX_BODY_CHARS) return null;
    try {
      return JSON.parse(body);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 取一首歌的元信息与歌词节选。
 * 拿不到曲目名就返回 null —— 宁可什么都不给模型，也不给它编一半的假信息。
 */
export async function fetchSongInfo(songId, options = {}) {
  const id = String(songId ?? '').trim();
  if (!/^\d{1,12}$/.test(id)) return null;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') return null;
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const [detail, lyric] = await Promise.all([
    requestJson(`${API_ORIGIN}/api/song/detail?ids=%5B${id}%5D`, { fetchImpl, timeoutMs }),
    requestJson(`${API_ORIGIN}/api/song/lyric?id=${id}&lv=-1&tv=-1&kv=-1`, { fetchImpl, timeoutMs }),
  ]);
  const songs = Array.isArray(detail?.songs) ? detail.songs : [];
  const song = songs.find((item) => String(item?.id) === id) ?? songs[0];
  const name = String(song?.name ?? '').trim();
  if (!name) return null;
  const artists = (Array.isArray(song?.artists) ? song.artists : [])
    .map((item) => String(item?.name ?? '').trim())
    .filter(Boolean);
  const lyrics = parseLyricLines(lyric?.lrc?.lyric, LYRIC_LINE_LIMIT);
  const translation = parseLyricLines(lyric?.tlyric?.lyric, TRANSLATION_LINE_LIMIT);
  const lyricStatus = lyric == null ? 'missing' : (lyric?.nolyric === true || lyrics.length === 0 ? 'empty' : 'ok');
  return {
    id,
    name,
    artists,
    album: String(song?.album?.name ?? '').trim(),
    durationText: formatDuration(song?.duration),
    lyrics,
    translation,
    lyricStatus,
  };
}

/** 曲目信息 → 一行给模型看的提示（含歌词节选）。 */
export function formatSongHint(info) {
  if (!info || typeof info !== 'object') return '';
  const name = String(info.name ?? '').trim();
  if (!name) return '';
  const bits = [name];
  const artists = Array.isArray(info.artists) ? info.artists.filter(Boolean) : [];
  if (artists.length) bits.push(artists.join('/'));
  const album = String(info.album ?? '').trim();
  if (album && album !== name) bits.push(`专辑《${album}》`);
  if (info.durationText) bits.push(String(info.durationText));
  let hint = `〔曲目〕${bits.join(' · ')}`;
  if (Array.isArray(info.lyrics) && info.lyrics.length) {
    hint += ` · 歌词节选：${info.lyrics.join(' / ')}`;
    if (Array.isArray(info.translation) && info.translation.length) hint += `（译：${info.translation.join(' / ')}）`;
  } else if (info.lyricStatus === 'empty') {
    hint += ' · 纯音乐，没有歌词';
  }
  if (hint.length > MAX_HINT_CHARS) hint = `${hint.slice(0, MAX_HINT_CHARS - 1)}…`;
  return hint;
}

function readCache(id) {
  const hit = cache.get(id);
  if (!hit) return undefined;
  if (hit.expiresAt > Date.now()) return hit.value;
  cache.delete(id);
  return undefined;
}

function writeCache(id, value, ttl) {
  cache.set(id, { value, expiresAt: Date.now() + ttl });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** 测试与运维用：清掉曲目缓存。 */
export function resetMusicCache() {
  cache.clear();
}

/**
 * 一条消息段 → 曲目提示行（没有网易云歌卡就返回空串）。
 * 永远不抛错：卡片再好也只是锦上添花，不能让一条消息投递失败。
 */
export async function musicHintForSegments(segments, options = {}) {
  let ids = [];
  try {
    ids = extractNeteaseSongIds(segments);
  } catch {
    return '';
  }
  if (!ids.length) return '';
  const hints = [];
  for (const id of ids) {
    let info = readCache(id);
    if (info === undefined) {
      try {
        info = await fetchSongInfo(id, options);
      } catch {
        info = null;
      }
      writeCache(id, info, info ? CACHE_TTL_MS : FAILURE_TTL_MS);
    }
    const hint = info ? formatSongHint(info) : '';
    if (hint) hints.push(hint);
  }
  return hints.join('\n');
}
