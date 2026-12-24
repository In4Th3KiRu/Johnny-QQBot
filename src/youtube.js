// YouTube 视频链接的只读解析：标题、频道、简介、字幕文本。
//
// 为什么单独做：YouTube 页面是 JS 应用，普通 web_fetch 把 HTML 抽成正文后只剩导航/空壳，
// 而 web_visit 无头浏览器在无代理的抓取链里也打不开。这里直接读视频页里的
// ytInitialPlayerResponse（标题/简介/字幕轨），再取 captionTracks 的字幕正文；
// 拿不到视频页时退回 oEmbed 至少给出标题和频道。
// 限制：只返回页面里的文字，不返回画面内容；字幕拿不到就明说没有。
import { safeFetch } from './safe-fetch.js';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** 识别 YouTube 视频链接；返回 videoId 与规范 URL，不是视频链接则返回 null。 */
export function parseYouTubeTarget(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl ?? ''));
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const isYouTuBe = host === 'youtu.be' || host === 'www.youtu.be';
  const isYouTube = host === 'youtube.com' || host.endsWith('.youtube.com')
    || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
  if (!isYouTuBe && !isYouTube) return null;

  let id = '';
  if (isYouTuBe) {
    id = url.pathname.split('/').filter(Boolean)[0] || '';
  } else if (url.pathname === '/watch' || url.pathname === '/watch/') {
    id = url.searchParams.get('v') || '';
  } else {
    const parts = url.pathname.split('/').filter(Boolean);
    if (['shorts', 'live', 'embed', 'v'].includes(parts[0])) id = parts[1] || '';
  }
  if (!VIDEO_ID_RE.test(id)) return null;
  return { videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` };
}

function pickText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value.simpleText === 'string') return value.simpleText;
  if (Array.isArray(value.runs)) return value.runs.map((run) => String(run?.text ?? '')).join('');
  return '';
}

function extractBalancedJson(text, start) {
  if (start < 0 || text[start] !== '{') return null;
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
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractPlayerResponse(html) {
  const match = /ytInitialPlayerResponse\s*=\s*\{/.exec(html);
  if (!match) return null;
  return extractBalancedJson(html, match.index + match[0].length - 1);
}

function pickCaptionTrack(tracks) {
  const usable = (Array.isArray(tracks) ? tracks : []).filter((track) => track && typeof track.baseUrl === 'string');
  if (!usable.length) return null;
  const score = (track) => {
    const lang = String(track.languageCode || '').toLowerCase();
    const kind = String(track.kind || '').toLowerCase();
    let value = 10;
    if (lang.startsWith('zh')) value += 100;
    else if (lang.startsWith('en')) value += 60;
    if (kind !== 'asr') value += 30; // 人工字幕优先于自动生成
    return value;
  };
  return [...usable].sort((a, b) => score(b) - score(a))[0];
}

function transcriptFromJson3(text) {
  let json;
  try {
    json = JSON.parse(String(text ?? ''));
  } catch {
    return '';
  }
  const events = Array.isArray(json?.events) ? json.events : [];
  const lines = [];
  for (const event of events) {
    const segs = Array.isArray(event?.segs) ? event.segs : [];
    const line = segs.map((seg) => String(seg?.utf8 ?? '')).join('').replace(/\s+/g, ' ').trim();
    if (line && lines[lines.length - 1] !== line) lines.push(line);
  }
  return lines.join('\n');
}

function transcriptFromVtt(text) {
  const lines = [];
  const raw = String(text ?? '');
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('WEBVTT') || line.startsWith('NOTE') || line.includes('-->') || /^\d+$/.test(line)) continue;
    const clean = line
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ').trim();
    if (clean && lines[lines.length - 1] !== clean) lines.push(clean);
  }
  return lines.join('\n');
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.trunc(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * 抓取并解析一个 YouTube 视频页。
 * @param {string} rawUrl
 * @param {{fetchImpl?:Function}} [options]
 * @returns {Promise<{url:string,statusCode:number,title?:string,author?:string,kind:string,text:string,truncated?:boolean}>}
 */
export async function fetchYouTubeTarget(rawUrl, { fetchImpl = safeFetch } = {}) {
  const target = parseYouTubeTarget(rawUrl);
  if (!target) return null;
  const { canonicalUrl } = target;
  const watchUrl = `${canonicalUrl}&hl=zh-CN&gl=US&bpctr=9999999999&has_verified=1`;

  let res = null;
  let pageError = null;
  try {
    // 视频页通常 1MB 以上，ytInitialPlayerResponse 往往在 800KB 之后，必须给足上限。
    res = await fetchImpl(watchUrl, 2000000);
    if (!res || (res.statusCode !== undefined && res.statusCode !== 200)) {
      pageError = new Error(`YouTube 视频页返回 HTTP ${res?.statusCode ?? '未知'}`);
      res = null;
    }
  } catch (error) {
    pageError = error;
  }

  const html = res ? String(res.body ?? '') : '';
  const player = html ? extractPlayerResponse(html) : null;
  const details = player?.videoDetails || {};
  const micro = player?.microformat?.playerMicroformatRenderer || player?.playerMicroformatRenderer || {};
  const playability = player?.playabilityStatus || {};

  let title = String(details.title || '') || pickText(micro.title) || '';
  let author = String(details.author || '') || String(micro.ownerChannelName || '');
  const description = String(details.shortDescription || '');
  const lengthSeconds = Number(details.lengthSeconds || micro.lengthSeconds || 0) || 0;
  const publishDate = String(micro.publishDate || micro.uploadDate || '');
  const viewCount = String(details.viewCount || micro.viewCount || '');

  let transcript = '';
  let captionLabel = '';
  const track = pickCaptionTrack(player?.captions?.playerCaptionsTracklistRenderer?.captionTracks);
  if (track) {
    try {
      const base = `${track.baseUrl}${track.baseUrl.includes('?') ? '&' : '?'}fmt=json3`;
      const captionRes = await fetchImpl(base, 200000);
      if (captionRes && (captionRes.statusCode === undefined || captionRes.statusCode === 200)) {
        const body = String(captionRes.body ?? '');
        transcript = transcriptFromJson3(body) || transcriptFromVtt(body);
        if (transcript) {
          const language = pickText(track.name) || String(track.languageCode || '');
          captionLabel = `${language}${String(track.kind || '') === 'asr' ? '（自动生成）' : ''}`;
        }
      }
    } catch {
      transcript = '';
    }
  }

  // 视频页拿不到（被拦/风控/登录墙）时退回 oEmbed，至少能给出标题和频道。
  if (!title && !description) {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
      const oembed = await fetchImpl(oembedUrl, 20000);
      if (oembed && (oembed.statusCode === undefined || oembed.statusCode === 200)) {
        const info = JSON.parse(String(oembed.body ?? ''));
        title = String(info.title || '');
        author = author || String(info.author_name || '');
      }
    } catch {
      // 下面统一报错
    }
  }

  if (!title && !description) {
    const reason = pageError?.message || '没有解析到视频信息';
    throw new Error(`YouTube 视频信息没拿到：${reason}（这不是视频内容，不能凭标题/印象补；可稍后重试或让群友贴简介/歌词）`);
  }

  const lines = [];
  lines.push(`YouTube 视频：${title || '（无标题）'}`);
  if (author) lines.push(`频道：${author}`);
  if (lengthSeconds) lines.push(`时长：${formatDuration(lengthSeconds)}`);
  if (publishDate) lines.push(`发布日期：${publishDate.slice(0, 10)}`);
  if (viewCount) lines.push(`观看数：${viewCount}`);
  lines.push('（这是从视频页读到的标题、简介和字幕文字，不是画面内容；看不到视频画面。）');
  lines.push('');
  lines.push('【简介】');
  lines.push(description.trim() || '（简介为空）');
  lines.push('');
  lines.push('【字幕】');
  if (transcript) {
    if (captionLabel) lines.push(`语言：${captionLabel}`);
    lines.push(transcript);
  } else {
    lines.push('（没有拿到字幕；可能视频没有字幕、字幕被关闭，或页面需要登录验证。）');
  }
  if (playability.reason) lines.push(`（页面提示：${String(playability.reason)}）`);

  return {
    url: canonicalUrl,
    statusCode: res?.statusCode ?? 200,
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    kind: 'youtube-video',
    text: lines.join('\n'),
    truncated: Boolean(res?.truncated),
  };
}
