// 网易云歌卡「曲目 + 歌词」自检脚本
//
// 这块要钉住三件事：
//   1) 只从卡片里取数字 song id，请求 URL 由本模块拼 —— 用户可控的 jumpUrl 从不直接抓；
//   2) 拿不到就什么都不给（不留半句假信息），也不许让一条消息的投递失败；
//   3) 输出单行、限长，进模型上下文之前就已经是「可读的一句」。
//
// 歌词载荷取自 2026-11-14 真实接口返回（id 1810257000，Never Fade Away），
// 时间戳/制作人员行/感叹词行原样保留，用来验证过滤。
//
// 运行：node scripts/test-music-info.mjs
import {
  extractNeteaseSongIds,
  fetchSongInfo,
  formatSongHint,
  musicHintForSegments,
  neteaseSongIdFromUrl,
  resetMusicCache,
} from '../src/music-info.js';

let passed = 0;
let failed = 0;

function check(name, cond, extra = '') {
  if (cond) {
    passed += 1;
    console.log(`✅ ${name}${extra ? ' — ' + extra : ''}`);
  } else {
    failed += 1;
    console.error(`❌ ${name}${extra ? ' — ' + extra : ''}`);
  }
}

// ── 示例载荷：网易云歌卡（已脱敏）─────────────────
const CARD_163 = {
  app: 'com.tencent.tuwen.lua',
  view: 'news',
  prompt: '[分享]Never Fade Away (永不消逝)',
  meta: {
    news: {
      app_type: 1,
      appid: 100495085,
      tag: '网易云音乐',
      title: 'Never Fade Away (永不消逝)',
      desc: 'SAMURAI/Refused',
      jumpUrl: 'https://y.music.163.com/m/song?id=1810257000&uct2=U2FsdGVkX1%2FvQ4bYz9k1hUx0m8jYQ0m1R2sT6uW3pA8%3D&fx-wechatnew=t1&fx-wxqd=c&fx-wordtest=&fx-listentest=t2&dlt=0846&app_version=9.6.06&sc=wm&tn=',
      preview: 'https://p1.music.126.net/fixture/preview.jpg',
    },
  },
};

const BILI_CARD = {
  app: 'com.tencent.miniapp_01',
  prompt: '[QQ小程序]《生化危机7/不是英雄》废案版本全流程（中文）',
  meta: {
    detail_1: {
      title: '哔哩哔哩',
      desc: '《生化危机7/不是英雄》废案版本全流程（中文）',
      url: 'm.q.qq.com/a/s/243f29a6fixture',
      qqdocurl: 'https://b23.tv/jpJZknV?share_medium=android&share_source=qq',
    },
  },
};

const seg = (payload) => [{ type: 'json', data: { data: typeof payload === 'string' ? payload : JSON.stringify(payload) } }];

const DETAIL_JSON = JSON.stringify({
  songs: [{
    name: 'Never Fade Away',
    id: 1810257000,
    artists: [{ name: 'SAMURAI' }, { name: 'Refused' }],
    album: { name: 'Never Fade Away' },
    duration: 190160,
    fee: 1,
  }],
});

// 真实接口返回的骨架：制作人员行、时间戳、感叹词、副歌重复都在。
const LYRIC_JSON = JSON.stringify({
  sgc: false,
  lrc: {
    version: 7,
    lyric: [
      '[00:00.00] 作词 : David Sanström/Dennis Lyxzén',
      '[00:01.00] 作曲 : David Sanström/Kristofer Steen',
      '[00:02.41] We lost everything',
      '[00:05.42] We had to pay the price',
      '[00:08.79] Yeah',
      '[00:12.11] I saw in you what life was missing',
      '[00:30.15] You lit a flame that consumed my hate',
      '[00:33.47] I\'m not one for reminiscing but',
      '',
    ].join('\n'),
  },
  tlyric: {
    lyric: ['[00:02.41]我们失去了一切', '[00:05.42]我们付出了代价', '[00:12.11]看见你后我便知道了这个世界缺少了些什么'].join('\n'),
  },
});

function fakeResponse(kind) {
  if (kind === 'throw') throw new Error('网络挂了');
  if (kind === 'abort') return new Promise((_, reject) => setTimeout(() => reject(new Error('aborted')), 5));
  return {
    ok: kind !== 'http500',
    status: kind === 'http500' ? 500 : 200,
    text: async () => kind,
  };
}

function makeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const kind = routes(url);
    return fakeResponse(kind);
  };
  impl.calls = calls;
  return impl;
}

const okRoutes = (url) => (url.includes('/api/song/detail') ? DETAIL_JSON : LYRIC_JSON);

// ── 1. song id 提取 ──────────────────────────────────────────────────────────
check('真实卡片 jumpUrl 取到 song id', neteaseSongIdFromUrl(CARD_163.meta.news.jumpUrl) === '1810257000');
check('短链形式 y.music.163.com/m/song?id=42', neteaseSongIdFromUrl('https://y.music.163.com/m/song?id=42') === '42');
check('hash 路由 #/song?id=42', neteaseSongIdFromUrl('https://music.163.com/#/song?id=42') === '42');
check('路径形式 /song/42', neteaseSongIdFromUrl('https://music.163.com/song/42') === '42');
check('非网易云域名不认', neteaseSongIdFromUrl('https://evil.example.com/song?id=42') === null);
check('javascript: 伪协议不认', neteaseSongIdFromUrl('javascript:alert(1)') === null);
check('id 不是数字时不认', neteaseSongIdFromUrl('https://y.music.163.com/m/song?id=abc') === null);
check('空值返回 null', neteaseSongIdFromUrl('') === null && neteaseSongIdFromUrl(null) === null);

check('真实歌卡段 → [1810257000]', JSON.stringify(extractNeteaseSongIds(seg(CARD_163))) === '["1810257000"]');
check('B 站小程序卡 → 空', extractNeteaseSongIds(seg(BILI_CARD)).length === 0);
check('畸形 JSON → 空', extractNeteaseSongIds(seg('{bad json')).length === 0);
check('纯文字段 → 空', extractNeteaseSongIds([{ type: 'text', data: { text: '这首歌不错 https://example.com' } }]).length === 0);
check(
  'xml 卡里的链接也能取到',
  extractNeteaseSongIds([{ type: 'xml', data: { data: '<msg><url>https://music.163.com/song?id=99</url></msg>' } }])[0] === '99',
);
check(
  '同一条里多个歌卡最多取两个且去重',
  extractNeteaseSongIds([
    { type: 'json', data: { data: JSON.stringify(CARD_163) } },
    { type: 'json', data: { data: JSON.stringify(CARD_163) } },
    { type: 'json', data: { data: JSON.stringify({ meta: { music: { id: 123456, jumpUrl: 'https://y.music.163.com/m/song?id=123456' } } }) } },
    { type: 'json', data: { data: JSON.stringify({ meta: { music: { id: 777777 } } }) } },
  ]).length === 2,
);

// ── 2. 曲目信息与歌词过滤 ────────────────────────────────────────────────────
resetMusicCache();
const info = await fetchSongInfo('1810257000', { fetchImpl: makeFetch(okRoutes) });
check('取到曲目名', info?.name === 'Never Fade Away');
check('歌手按顺序拼接', JSON.stringify(info?.artists) === '["SAMURAI","Refused"]');
check('专辑名', info?.album === 'Never Fade Away');
check('时长格式化为 3:10', info?.durationText === '3:10');
check('歌词保留 4 行', info?.lyrics.length === 4, JSON.stringify(info?.lyrics));
check('制作人员行被过滤', !info?.lyrics.some((line) => /作词|作曲/.test(line)));
check('感叹词行被过滤', !info?.lyrics.includes('Yeah'));
check('译文取 2 行', JSON.stringify(info?.translation) === '["我们失去了一切","我们付出了代价"]');
check('歌词状态为 ok', info?.lyricStatus === 'ok');

// 真实歌词里副歌会「Yeah we lost everything」这样换口气重唱一遍，不能当成新句子占满 4 行
resetMusicCache();
const revoiceInfo = await fetchSongInfo('1810257000', {
  fetchImpl: makeFetch((url) => (url.includes('/api/song/detail')
    ? DETAIL_JSON
    : JSON.stringify({
      nolyric: false,
      lrc: { lyric: ['[00:02.41] We lost everything', '[00:05.42] We had to pay the price', '[00:08.79] Yeah we lost everything', '[00:10.90] We had to pay the price', '[00:12.11] I saw in you what life was missing'].join('\n') },
      tlyric: { lyric: '' },
    }))),
});
check(
  '换气重唱的副歌不重复占行',
  JSON.stringify(revoiceInfo?.lyrics) === '["We lost everything","We had to pay the price","I saw in you what life was missing"]',
  JSON.stringify(revoiceInfo?.lyrics),
);

const hint = formatSongHint(info);
check(
  '提示行是「曲目 + 歌手 + 时长 + 歌词节选 + 译文」一行',
  hint === '〔曲目〕Never Fade Away · SAMURAI/Refused · 3:10 · 歌词节选：We lost everything / We had to pay the price / I saw in you what life was missing / You lit a flame that consumed my hate（译：我们失去了一切 / 我们付出了代价）',
  hint,
);
check('提示行不带换行/控制符', !/[\u0000-\u001f\u007f]/.test(hint));
check('提示行不超过 260 字', hint.length <= 260, String(hint.length));

const tooLong = formatSongHint({
  name: '超长测试',
  artists: ['某某'],
  durationText: '9:99',
  lyrics: ['一'.repeat(60), '二'.repeat(60), '三'.repeat(60), '四'.repeat(60)],
  translation: ['译文'.repeat(20)],
  lyricStatus: 'ok',
});
check('歌词过长时整体截断且带省略号', tooLong.length <= 260 && tooLong.endsWith('…'), String(tooLong.length));

const instrumental = formatSongHint({ name: '无人声', artists: ['A'], lyricStatus: 'empty', lyrics: [], translation: [] });
check('纯音乐说明不含歌词节选', instrumental.includes('纯音乐') && !instrumental.includes('歌词节选'), instrumental);

// ── 3. 失败路径：宁可空着，也不给假信息 ──────────────────────────────────────
resetMusicCache();
const noDetail = await fetchSongInfo('1810257000', {
  fetchImpl: makeFetch((url) => (url.includes('/api/song/detail') ? '{"songs":[]}' : LYRIC_JSON)),
});
check('拿不到曲目名时返回 null（不编造）', noDetail === null);

resetMusicCache();
const http500 = await fetchSongInfo('1810257000', { fetchImpl: makeFetch(() => 'http500') });
check('接口 500 时返回 null', http500 === null);

resetMusicCache();
const networkDown = await fetchSongInfo('1810257000', { fetchImpl: makeFetch(() => 'throw') });
check('网络异常时返回 null 且不抛出', networkDown === null);

resetMusicCache();
const malformed = await fetchSongInfo('1810257000', { fetchImpl: makeFetch(() => '<html>not json</html>') });
check('返回非 JSON 时返回 null', malformed === null);

resetMusicCache();
const noLyric = await fetchSongInfo('1810257000', {
  fetchImpl: makeFetch((url) => (url.includes('/api/song/detail') ? DETAIL_JSON : 'http500')),
});
check('只有曲目没有歌词时仍可用', noLyric?.name === 'Never Fade Away' && noLyric?.lyricStatus === 'missing');
check('缺歌词时提示行不带「歌词节选」', !formatSongHint(noLyric).includes('歌词节选'), formatSongHint(noLyric));

check('非法 song id 直接不请求', (await fetchSongInfo('abc', { fetchImpl: makeFetch(() => DETAIL_JSON) })) === null);

// ── 4. 缓存与「不该请求就不请求」─────────────────────────────────────────────
resetMusicCache();
const cached = makeFetch(okRoutes);
const first = await musicHintForSegments(seg(CARD_163), { fetchImpl: cached });
const second = await musicHintForSegments(seg(CARD_163), { fetchImpl: cached });
check('歌卡段拿到提示行', first.startsWith('〔曲目〕Never Fade Away'), first);
check('同样两行', first === second);
check('第二次走缓存（只请求了 detail + lyric 各一次）', cached.calls.length === 2, String(cached.calls.length));

resetMusicCache();
const untouched = makeFetch(okRoutes);
check('非歌卡段不发起任何请求', (await musicHintForSegments(seg(BILI_CARD), { fetchImpl: untouched })) === '' && untouched.calls.length === 0);

resetMusicCache();
const failing = makeFetch(() => 'throw');
check('失败时返回空串而不是报错', (await musicHintForSegments(seg(CARD_163), { fetchImpl: failing })) === '');
await musicHintForSegments(seg(CARD_163), { fetchImpl: failing });
check('失败也会短暂缓存（不反复打接口）', failing.calls.length === 2, String(failing.calls.length));

// ── 5. 桥接入口：歌卡消息入库时带上 music 字段 ───────────────────────────────
const { bridgeHarness } = await import('./audit-bridge-harness.mjs');

const groupEvent = (id, message) => ({
  post_type: 'message', message_type: 'group', self_id: 10002, group_id: 456,
  user_id: 999, message_id: id,
  sender: { nickname: '小明', card: '小明' },
  raw_message: '',
  message,
});

const bridgeFetch = (routes, calls) => async (url, init = {}) => {
  const target = String(url);
  if (target.startsWith('https://music.163.com/')) {
    calls.push(target);
    return fakeResponse(routes(target));
  }
  // 其余（OneBot 网关）照旧走夹具的通用成功响应
  calls.push('gateway:' + target.split('/').pop());
  return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 9001 } }) };
};

resetMusicCache();
{
  const calls = [];
  const h = await bridgeHarness({ globals: { fetch: bridgeFetch(okRoutes, calls) } });
  try {
    h.setMode('reserved2');
    const KEY = 'group:456';
    const cardSeg = { type: 'json', data: { data: JSON.stringify(CARD_163) } };
    await h.handleIncoming('group', '456', groupEvent(9301, [cardSeg]), h.cfg);
    const stored = [...h.getSocialV2State(KEY).unread].find((m) => String(m.messageId) === '9301');
    check('消息照常入库', !!stored, JSON.stringify(stored?.text ?? null));
    check('入库消息带 music 字段', String(stored?.music ?? '').startsWith('〔曲目〕Never Fade Away'), String(stored?.music ?? ''));
    check('卡片正文仍然保留', String(stored?.text ?? '').includes('[卡片:网易云音乐]'), String(stored?.text ?? ''));
    check('music 不挤占 200 字正文预算', String(stored?.text ?? '').includes('y.music.163.com'), String(stored?.text ?? ''));
    check('确实请求了网易云接口', calls.some((url) => url.startsWith('https://music.163.com/api/song/detail')), JSON.stringify(calls.slice(0, 3)));
    const snapshot = h.buildWakeSnapshotV2(KEY);
    const snapshotMsg = (snapshot?.messages ?? []).find((m) => String(m.messageId) === '9301');
    check('唤醒快照里模型能看到 music 字段', String(snapshotMsg?.music ?? '').includes('歌词节选'), JSON.stringify(snapshotMsg?.music ?? null));
  } finally {
    await h.close();
  }
}

resetMusicCache();
{
  const calls = [];
  const h = await bridgeHarness({
    config: { socialV2: { music: { enrichLyrics: false } } },
    globals: { fetch: bridgeFetch(okRoutes, calls) },
  });
  try {
    h.setMode('reserved2');
    const KEY = 'group:456';
    await h.handleIncoming('group', '456', groupEvent(9302, [{ type: 'json', data: { data: JSON.stringify(CARD_163) } }]), h.cfg);
    const stored = [...h.getSocialV2State(KEY).unread].find((m) => String(m.messageId) === '9302');
    check('关闭开关后不带 music 字段', !!stored && stored.music === undefined);
    check('关闭开关后一个接口都不打', !calls.some((url) => url.startsWith('https://music.163.com/')), JSON.stringify(calls));
  } finally {
    await h.close();
  }
}

resetMusicCache();
{
  const calls = [];
  const h = await bridgeHarness({ globals: { fetch: bridgeFetch(() => 'throw', calls) } });
  try {
    h.setMode('reserved2');
    const KEY = 'group:456';
    await h.handleIncoming('group', '456', groupEvent(9303, [{ type: 'json', data: { data: JSON.stringify(CARD_163) } }]), h.cfg);
    const stored = [...h.getSocialV2State(KEY).unread].find((m) => String(m.messageId) === '9303');
    check('接口挂了消息照样入库', !!stored && String(stored.text).includes('[卡片:网易云音乐]'));
    check('接口挂了就不带 music 字段', !!stored && stored.music === undefined);
  } finally {
    await h.close();
  }
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exitCode = 1;
