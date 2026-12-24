// 网易云「点歌」模块自检：搜索解析、热评选择、列表/热评文案、候选 TTL。
//
// 全部用 mock fetch，不发真实网络请求；真实接口只在手工联调时验证。
//
// 运行：node scripts/test-song-request.mjs
import assert from 'node:assert/strict';
import {
  SONG_REQUEST_TTL_MS,
  SongRequestStore,
  fetchHotComment,
  formatHotComment,
  formatSongList,
  parseSongCommand,
  parseSongPick,
  resetSongCaches,
  searchNeteaseSongs,
} from '../src/song-request.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name} — ${error?.message ?? error}`);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name} — ${error?.message ?? error}`);
  }
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  };
}

function makeFetch(route) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    return route(String(url), calls.length);
  };
  impl.calls = calls;
  return impl;
}

// ── 命令解析 ────────────────────────────────────────────────────────────────
check('!点歌 带空格关键词', () => {
  assert.deepEqual(parseSongCommand('!点歌 Tired'), { kind: 'search', query: 'Tired' });
});

check('全角！与多空格', () => {
  assert.deepEqual(parseSongCommand('！点歌   周杰伦 晴天'), { kind: 'search', query: '周杰伦 晴天' });
});

check('!点歌 无关键词返回空 query', () => {
  assert.deepEqual(parseSongCommand('!点歌'), { kind: 'search', query: '' });
});

check('不带感叹号不识别', () => {
  assert.equal(parseSongCommand('点歌 Tired'), null);
  assert.equal(parseSongCommand('我想点歌 Tired'), null);
});

check('!点歌机 不被当成命令', () => {
  assert.equal(parseSongCommand('!点歌机'), null);
});

check('数字回复只接受 0–99', () => {
  assert.equal(parseSongPick('0'), 0);
  assert.equal(parseSongPick('1'), 1);
  assert.equal(parseSongPick('12'), 12);
  assert.equal(parseSongPick(' 3 '), 3);
  assert.equal(parseSongPick('123'), null);
  assert.equal(parseSongPick('1.0'), null);
  assert.equal(parseSongPick('-1'), null);
  assert.equal(parseSongPick('一'), null);
});

// ── 搜索 ────────────────────────────────────────────────────────────────────
const SEARCH_PAYLOAD = {
  result: {
    songs: [
      {
        id: 486069555,
        name: 'Tired (Kovan & Alex Skrindo Remix)',
        artists: [{ name: 'Alan Walker' }, { name: 'Gavin James' }, { name: 'KOVAN' }, { name: 'Alex Skrindo' }],
        album: { name: 'Tired (Remixes)' },
        duration: 190160,
      },
      {
        id: 486069555,
        name: 'Tired (duplicate id)',
        artists: [{ name: 'Duplicate' }],
      },
      {
        id: 2,
        name: '晴天',
        ar: [{ name: '周杰伦' }],
        al: { name: '叶惠美' },
        dt: 269000,
      },
      { id: '', name: 'no id' },
      { id: 3, name: '   ' },
    ],
  },
};

await checkAsync('搜索解析并按 id 去重', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse(SEARCH_PAYLOAD));
  const songs = await searchNeteaseSongs('Tired Kovan', { fetchImpl });
  assert.equal(songs.length, 2);
  assert.equal(songs[0].id, '486069555');
  assert.equal(songs[0].artists.length, 4);
  assert.equal(songs[1].name, '晴天');
  assert.deepEqual(songs[1].artists, ['周杰伦']);
  assert.equal(songs[1].album, '叶惠美');
  assert.equal(songs[1].durationMs, 269000);
  assert.equal(fetchImpl.calls.length, 1);
  assert.ok(fetchImpl.calls[0].includes('type=1'));
  assert.ok(fetchImpl.calls[0].includes('s=Tired%20Kovan'));
  assert.ok(fetchImpl.calls[0].includes('limit=6'));
});

await checkAsync('主接口 result 被加密时回退 cloudsearch', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch((url) => (
    url.includes('/api/search/get?')
      ? jsonResponse({ result: 'ENCRYPTED_PAYLOAD_NOT_AN_OBJECT' })
      : jsonResponse(SEARCH_PAYLOAD)
  ));
  const songs = await searchNeteaseSongs('Enchanted Owl City', { fetchImpl });
  assert.equal(songs.length, 2);
  assert.equal(songs[0].name, 'Tired (Kovan & Alex Skrindo Remix)');
  assert.equal(fetchImpl.calls.length, 2);
  assert.ok(fetchImpl.calls[0].includes('/api/search/get?'));
  assert.ok(fetchImpl.calls[1].includes('/api/cloudsearch/pc?'));
});

await checkAsync('两个接口都返回加密数据时抛错，而不是伪装成没搜到', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({ result: 'ENCRYPTED_PAYLOAD_NOT_AN_OBJECT' }));
  await assert.rejects(() => searchNeteaseSongs('随便什么歌', { fetchImpl }), /格式异常/);
  assert.equal(fetchImpl.calls.length, 2);
});

await checkAsync('搜索结果命中缓存', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse(SEARCH_PAYLOAD));
  await searchNeteaseSongs('Tired Kovan', { fetchImpl });
  await searchNeteaseSongs('Tired Kovan', { fetchImpl });
  assert.equal(fetchImpl.calls.length, 1);
});

await checkAsync('空结果正常返回 []', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({ result: { songs: [] } }));
  assert.deepEqual(await searchNeteaseSongs('没有这首歌', { fetchImpl }), []);
});

await checkAsync('HTTP 500 抛错，由调用方提示失败', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({ error: true }, 500));
  await assert.rejects(() => searchNeteaseSongs('boom', { fetchImpl }), /HTTP 500/);
});

await checkAsync('非 JSON 响应抛错', async () => {
  resetSongCaches();
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => '<html>not json</html>' });
  await assert.rejects(() => searchNeteaseSongs('boom', { fetchImpl }), /非 JSON/);
});

// ── 热评 ────────────────────────────────────────────────────────────────────
await checkAsync('热评优先 hotComments，并从点赞前5随机抽', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({
    hotComments: [
      { content: '普通热评', likedCount: 5, user: { nickname: '甲' } },
      { content: '发呆这事，\n如果做得好，那就是深沉。', likedCount: 769, user: { nickname: '用户341053004' } },
      { content: '中等热评', likedCount: 100, user: { nickname: '丙' } },
    ],
    comments: [{ content: '最新评论', likedCount: 9999, user: { nickname: '乙' } }],
  }));
  const first = await fetchHotComment('486069555', { fetchImpl, random: () => 0 });
  assert.equal(first.content, '发呆这事， 如果做得好，那就是深沉。');
  assert.equal(first.nickname, '用户341053004');
  assert.equal(first.likedCount, 769);

  // 候选池已缓存，第二次不再请求接口，但可以抽到另一条。
  const last = await fetchHotComment('486069555', { fetchImpl, random: () => 0.99 });
  assert.equal(last.content, '普通热评');
  assert.equal(fetchImpl.calls.length, 1, '同一首歌只请求一次，随机发生在缓存池上');
});

await checkAsync('没有 hotComments 时从 comments 按点赞取池', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({
    hotComments: [],
    comments: [
      { content: '低赞', likedCount: 3, user: { nickname: 'A' } },
      { content: '高赞', likedCount: 88, user: { nickname: 'B' } },
    ],
  }));
  const comment = await fetchHotComment('42', { fetchImpl, random: () => 0 });
  assert.equal(comment.content, '高赞');
  assert.equal(comment.nickname, 'B');
  assert.equal(comment.likedCount, 88);
});

await checkAsync('没有评论返回 null 并缓存 null', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({ hotComments: [], comments: [] }));
  assert.equal(await fetchHotComment('42', { fetchImpl }), null);
  assert.equal(await fetchHotComment('42', { fetchImpl }), null);
  assert.equal(fetchImpl.calls.length, 1);
});

await checkAsync('非法 song id 不发请求', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({}));
  assert.equal(await fetchHotComment('abc', { fetchImpl }), null);
  assert.equal(await fetchHotComment('', { fetchImpl }), null);
  assert.equal(fetchImpl.calls.length, 0);
});

await checkAsync('热评接口失败返回 null 且不缓存失败', async () => {
  resetSongCaches();
  const fetchImpl = makeFetch(() => jsonResponse({ error: true }, 500));
  assert.equal(await fetchHotComment('42', { fetchImpl }), null);
  assert.equal(await fetchHotComment('42', { fetchImpl }), null);
  assert.equal(fetchImpl.calls.length, 2);
});

// ── 文案 ────────────────────────────────────────────────────────────────────
check('列表带编号、歌手与有效期', () => {
  const text = formatSongList('Tired', [
    { name: 'Tired (Kovan & Alex Skrindo Remix)', artists: ['Alan Walker', 'Gavin James'] },
  ]);
  assert.ok(text.startsWith('🎵 点歌：Tired'));
  assert.ok(text.includes('1. Tired (Kovan & Alex Skrindo Remix) — Alan Walker / Gavin James'));
  assert.ok(text.includes('回复数字选歌，0 取消（3 分钟内有效）'));
});

check('超长歌名/歌手不会把列表行撑爆', () => {
  const text = formatSongList('x', [{
    name: '歌'.repeat(200),
    artists: ['歌手'.repeat(100)],
  }]);
  for (const line of text.split('\n')) {
    assert.ok(line.length <= 145, `line too long: ${line.length}`);
  }
});

check('热评文案只保留正文，不带标题和署名', () => {
  const text = formatHotComment(
    { name: 'Tired (Kovan & Alex Skrindo Remix)' },
    { content: '发呆这事，如果做得好，那就是深沉。', nickname: '用户341053004', likedCount: 769 },
  );
  assert.equal(text, '“发呆这事，如果做得好，那就是深沉。”');
  assert.ok(!text.includes('网易云热评'));
  assert.ok(!text.includes('用户341053004'));
  assert.ok(!text.includes('769'));
});

check('空热评返回空串，不生成假消息', () => {
  assert.equal(formatHotComment({ name: 'x' }, { content: '   ' }), '');
  assert.equal(formatHotComment({ name: 'x' }, null), '');
});

// ── 候选状态 ────────────────────────────────────────────────────────────────
check('候选状态按会话 + 用户隔离', () => {
  const store = new SongRequestStore({ ttlMs: 1000, now: () => 1000 });
  store.set('group:1', 'u1', { songs: [{ id: '1' }] });
  assert.deepEqual(store.get('group:1', 'u1'), { songs: [{ id: '1' }] });
  assert.equal(store.get('group:1', 'u2'), null);
  assert.equal(store.get('group:2', 'u1'), null);
  assert.equal(store.delete('group:1', 'u1'), true);
  assert.equal(store.get('group:1', 'u1'), null);
});

check('候选状态过期后清掉', () => {
  let now = 1000;
  const store = new SongRequestStore({ ttlMs: 1000, now: () => now });
  store.set('group:1', 'u1', { songs: [] });
  now += 999;
  assert.deepEqual(store.get('group:1', 'u1'), { songs: [] });
  now += 1;
  assert.equal(store.get('group:1', 'u1'), null);
  assert.equal(store.size, 0);
});

check('候选状态超过上限淘汰最旧', () => {
  let now = 1000;
  const store = new SongRequestStore({ ttlMs: 10000, maxEntries: 2, now: () => now });
  store.set('group:1', 'u1', { songs: [1] });
  now += 1;
  store.set('group:1', 'u2', { songs: [2] });
  now += 1;
  store.set('group:1', 'u3', { songs: [3] });
  assert.equal(store.get('group:1', 'u1'), null);
  assert.deepEqual(store.get('group:1', 'u2'), { songs: [2] });
  assert.deepEqual(store.get('group:1', 'u3'), { songs: [3] });
});

check('候选状态可落盘并恢复，过期项丢弃', () => {
  let now = 1000;
  const source = new SongRequestStore({ ttlMs: 1000, now: () => now });
  source.set('group:1', 'u1', { query: 'x', songs: [{ id: '1' }] });
  const entries = source.entries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, 'group:1');
  assert.equal(entries[0].userId, 'u1');

  const restored = new SongRequestStore({ ttlMs: 1000, now: () => now });
  restored.restore([
    ...entries,
    { key: 'group:1', userId: 'u2', value: { songs: [{ id: '2' }] }, expiresAt: 999 },
    { key: 'group:1', userId: 'u3', value: { songs: [] }, expiresAt: 5000 },
  ]);
  assert.deepEqual(restored.get('group:1', 'u1'), { query: 'x', songs: [{ id: '1' }] });
  assert.equal(restored.get('group:1', 'u2'), null);
  assert.equal(restored.get('group:1', 'u3'), null);
});

check('TTL 常量与文案一致（默认 3 分钟）', () => {
  assert.equal(SONG_REQUEST_TTL_MS, 180000);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
