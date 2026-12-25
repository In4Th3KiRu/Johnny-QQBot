// qq_send_music（AI 主动发网易云音乐卡片）回归（2026-12-03）。
//
// 覆盖：
//   1. resolveMusicCardV2 —— songId 直通 / 歌名+歌手选最匹配 / 没匹配上带候选 / 搜不到报错；
//   2. POST /api/socialV2/send-music —— dryRun 不发、真发写 recentMessages、422 带候选、
//      开关（tools.sendMusic / socialV2.music.enabled）、令牌、白名单、限频；
//   3. 工具面 —— qq_get_prompt 的 enabledTools 报 qq_send_music（关掉时不报）；
//   4. 源码级约定 —— MCP 工具注册有开关、预设第 19 条、README/RULES/config.example 同步。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'group:456';
let failures = 0;
let tests = 0;
async function test(name, run) {
  tests++;
  try { await run(); console.log('PASS', name); }
  catch (error) { failures++; console.error('FAIL', name, '—', error?.stack ?? error); }
}

const SONGS = [
  { id: 111, name: 'Inner City Life (Radio Edit)', artists: [{ name: 'Goldie' }], album: { name: 'A' }, duration: 220000 },
  { id: 222, name: 'Inner City Life', artists: [{ name: 'Goldie' }], album: { name: 'Timeless' }, duration: 420000 },
  { id: 333, name: 'Brown Paper Bag', artists: [{ name: 'Roni Size' }, { name: 'Reprazent' }], album: { name: 'New Forms' }, duration: 420000 }
];

function jsonResponse(data) {
  // requestJson 读 res.text()（顺手挡超大响应）：只给 json() 会被判成空响应。
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
}

const VALID_CARD_JSON = JSON.stringify({
  app: 'com.tencent.tuwen.lua',
  view: 'news',
  meta: { news: { tag: '网易云音乐', title: 'Inner City Life' } },
});

function searchFetch(songs = SONGS, signResponse = () => ({ ok: true, status: 200, text: async () => VALID_CARD_JSON })) {
  return async (url) => {
    const target = String(url);
    if (target.includes('/api/search/get?')) return jsonResponse({ result: { songs } });
    if (target.includes('music_card/card')) return signResponse();
    throw new Error(`unexpected fetch: ${target}`);
  };
}

async function withBridge(run, { config = {}, globals = {} } = {}) {
  const h = await bridgeHarness({
    config: { socialV2: { sticker: { enabled: false }, proactive: { enabled: false }, ...config } },
    globals: { fetch: searchFetch(), ...globals }
  });
  h.setMode('reserved2');
  const st = h.getSocialV2State(KEY);
  const server = h.startConsoleServer();
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  const request = (route, {
    method = 'GET', body = null, token = st.agentToken, consoleToken = 'fixture-console-token', key = KEY, query = ''
  } = {}) => new Promise((resolve, reject) => {
    const payload = body === null ? '' : JSON.stringify(body);
    const headers = {};
    if (consoleToken) headers['x-console-token'] = consoleToken;
    if (token) headers['x-agent-token'] = token;
    if (payload) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(payload); }
    const req = http.request({
      hostname: '127.0.0.1', port: server.address().port,
      path: `${route.startsWith('/') ? route : `/api/socialV2/${route}`}?key=${encodeURIComponent(key)}${query}`,
      method, headers
    }, (res) => {
      let data = ''; res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(data) }); } catch (e) { reject(new Error(`非 JSON 响应：${data.slice(0, 200)}`)); } });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  try { await run({ h, st, request }); }
  finally { await new Promise((resolve) => server.close(resolve)); await h.close(); }
}

const musicSent = (h) => h.calls.sent.filter((item) => item.text && typeof item.text === 'object' && (item.text.type === 'json' || item.text.type === 'music'));

// ── 1. 解析层 ──────────────────────────────────────────────────────────────
await test('resolveMusicCardV2：songId 直通，不联网', async () => {
  const h = await bridgeHarness({ globals: { fetch: async () => { throw new Error('不该联网'); } } });
  try {
    const out = await h.resolveMusicCardV2({ songId: '486069555' });
    assert.equal(out.song.id, '486069555');
    assert.equal(out.score, null);
    await assert.rejects(() => h.resolveMusicCardV2({ songId: 'abc' }), /数字 id/);
  } finally { await h.close(); }
});

await test('resolveMusicCardV2：歌名+歌手挑中原版，而不是电台剪辑版', async () => {
  const h = await bridgeHarness({ globals: { fetch: searchFetch() } });
  try {
    const out = await h.resolveMusicCardV2({ song: 'Inner City Life', artist: 'Goldie' });
    assert.equal(String(out.song.id), '222', `应当选整名命中的原版，实际 ${out.song.name}`);
    assert.ok(out.score > 0);
    assert.equal(out.candidates.length, 3);
  } finally { await h.close(); }
});

await test('resolveMusicCardV2：没有够接近的结果时抛 NOT_MATCHED 并带候选', async () => {
  const h = await bridgeHarness({ globals: { fetch: searchFetch() } });
  try {
    await assert.rejects(
      () => h.resolveMusicCardV2({ song: '完全不相干的另一首歌' }),
      (error) => {
        assert.equal(error.code, 'NOT_MATCHED');
        assert.equal(error.candidates.length, 3);
        assert.match(error.message, /换更准的歌名/);
        return true;
      }
    );
  } finally { await h.close(); }
});

await test('resolveMusicCardV2：网易云一条都没搜到时直接报错', async () => {
  const h = await bridgeHarness({ globals: { fetch: searchFetch([]) } });
  try {
    await assert.rejects(() => h.resolveMusicCardV2({ song: '不存在的歌' }), /没搜到/);
  } finally { await h.close(); }
});

// ── 2. 端点行为 ────────────────────────────────────────────────────────────
await test('send-music dryRun：只搜索不发送、不占额度', async () => {
  await withBridge(async ({ h, st, request }) => {
    const out = await request('send-music', { method: 'POST', body: { key: KEY, song: 'Brown Paper Bag', artist: 'Roni Size', dryRun: true } });
    assert.equal(out.status, 200, JSON.stringify(out.data));
    assert.equal(out.data.dryRun, true);
    assert.equal(String(out.data.matched.id), '333');
    assert.equal(musicSent(h).length, 0, 'dryRun 不能真的发卡片');
    assert.equal(st.sendTimes.length, 0, 'dryRun 不能占发送额度');
  });
});

await test('send-music 真发：music 段 + recentMessages 记账', async () => {
  await withBridge(async ({ h, st, request }) => {
    const before = st.recentMessages.length;
    const out = await request('send-music', { method: 'POST', body: { key: KEY, song: 'Inner City Life', artist: 'Goldie' } });
    assert.equal(out.status, 200, JSON.stringify(out.data));
    assert.equal(out.data.sent, 1);
    const sent = musicSent(h);
    assert.equal(sent.length, 1, '应当发出一条卡片段');
    assert.equal(sent[0].text.type, 'json');
    assert.equal(JSON.parse(sent[0].text.data.data).app, 'com.tencent.tuwen.lua');
    const fallback = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('https://music.163.com/#/song?id=222'));
    assert.equal(fallback, undefined, '卡片正常发出时不应附文字版歌曲链接');
    const last = st.recentMessages.at(-1);
    assert.equal(st.recentMessages.length, before + 1);
    assert.match(last.text, /^\[音乐卡片\] Inner City Life/);
    assert.equal(last.isSelf, true);
    assert.equal(String(last.music.id), '222');
    assert.ok(last.messageId === null, '卡片拿不到 messageId，不能伪造一个');
    assert.ok(st.sendTimes.length >= 1);
    assert.ok(st.lastAiReplyAt > 0);
    assert.equal(st.wakeConfig.noActionCount, 0, '发过卡要清掉「无动作」计数，否则会被误判冷场');
  });
});

await test('send-music 签名失败：不发坏卡，直接发文字版标题和链接', async () => {
  await withBridge(async ({ h, request }) => {
    const out = await request('send-music', { method: 'POST', body: { key: KEY, song: 'Inner City Life', artist: 'Goldie' } });
    assert.equal(out.status, 500, JSON.stringify(out.data));
    assert.equal(musicSent(h).length, 0, '签名失败时不应发出坏卡');
    const fallback = h.calls.sent.find((item) => typeof item.text === 'string');
    assert.ok(fallback, '应直接发文字版');
    assert.equal(fallback.text, '🎵 《Inner City Life》 — Goldie\nhttps://music.163.com/#/song?id=222');
    assert.ok(!/无法发送|失败|原因/.test(fallback.text), '不应解释卡片发不出的原因');
  }, { globals: { fetch: searchFetch(SONGS, () => ({ ok: true, status: 200, text: async () => '' })) } });
});

await test('send-music 私聊 key 在白名单内也能发', async () => {
  await withBridge(async ({ h, request }) => {
    // 每个会话的 agent token 不一样：私聊要用私聊自己的令牌。
    const privateToken = h.getSocialV2State('private:123').agentToken;
    const out = await request('send-music', { method: 'POST', key: 'private:123', token: privateToken, body: { key: 'private:123', songId: '486069555' } });
    assert.equal(out.status, 200, JSON.stringify(out.data));
    const sent = musicSent(h);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, 'private');
  });
});

await test('send-music 匹配不上时 422，且 error 文本里带候选（MCP 只回传 body.error）', async () => {
  await withBridge(async ({ h, request }) => {
    const out = await request('send-music', { method: 'POST', body: { key: KEY, song: 'zzz 不知道什么歌 zzz' } });
    assert.equal(out.status, 422, JSON.stringify(out.data));
    assert.match(out.data.error, /没找到这首歌/);
    assert.match(out.data.error, /网易云前几条是/);
    assert.match(out.data.error, /Inner City Life/);
    assert.equal(out.data.candidates.length, 3);
    assert.equal(musicSent(h).length, 0);
  });
});

await test('send-music 工具开关 / 功能开关都能关掉', async () => {
  await withBridge(async ({ request }) => {
    const out = await request('send-music', { method: 'POST', body: { key: KEY, songId: '1' } });
    assert.equal(out.status, 403);
    assert.match(out.data.error, /qq_send_music/);
  }, { config: { tools: { sendMusic: false } } });

  await withBridge(async ({ request }) => {
    const out = await request('send-music', { method: 'POST', body: { key: KEY, songId: '1' } });
    assert.equal(out.status, 403);
    assert.match(out.data.error, /音乐卡片功能已关闭/);
  }, { config: { music: { enabled: false } } });
});

await test('send-music 令牌：错的拒、reserved2 下没令牌也拒', async () => {
  await withBridge(async ({ request }) => {
    const bad = await request('send-music', { method: 'POST', token: 'deadbeef', body: { key: KEY, songId: '1' } });
    assert.equal(bad.status, 403, JSON.stringify(bad.data));
    const none = await request('send-music', { method: 'POST', token: '', body: { key: KEY, songId: '1' } });
    assert.equal(none.status, 403, 'reserved2 模式不允许无令牌发送');
  });
});

await test('send-music 白名单外的群被拒', async () => {
  await withBridge(async ({ st, request }) => {
    const out = await request('send-music', { method: 'POST', key: 'group:999999', token: st.agentToken, body: { key: 'group:999999', songId: '1' } });
    assert.equal(out.status, 403, JSON.stringify(out.data));
  });
});

await test('send-music 与文字共用限频：每分钟额度用完回 429', async () => {
  await withBridge(async ({ request }) => {
    const first = await request('send-music', { method: 'POST', body: { key: KEY, songId: '111' } });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const second = await request('send-music', { method: 'POST', body: { key: KEY, songId: '222' } });
    assert.equal(second.status, 429, JSON.stringify(second.data));
    assert.match(second.data.error, /频率超限/);
  }, { config: { send: { maxSendPerMinute: 1, maxSendPerHour: 100 } } });
});

// ── 3. 工具面 ──────────────────────────────────────────────────────────────
await test('qq_get_prompt 报 qq_send_music；关掉后不报（免得模型调必然 403 的工具）', async () => {
  await withBridge(async ({ request }) => {
    const out = await request('prompt');
    assert.equal(out.status, 200, JSON.stringify(out.data));
    assert.ok(out.data.enabledTools.includes('qq_send_music'), `enabledTools 缺 qq_send_music：${out.data.enabledTools.join(',')}`);
  });
  await withBridge(async ({ request }) => {
    const out = await request('prompt');
    assert.equal(out.status, 200);
    assert.ok(!out.data.enabledTools.includes('qq_send_music'), '关闭后不应再报工具名');
  }, { config: { music: { enabled: false } } });
});

// ── 4. 源码级约定 ──────────────────────────────────────────────────────────
await test('MCP 工具与开关、配置样例、预设、文档都已同步', async () => {
  const mcp = fs.readFileSync(path.join(ROOT, 'src/mcp-snowluma-safe.js'), 'utf8');
  const at = mcp.indexOf("'qq_send_music'");
  assert.ok(at > 0, 'MCP 侧必须有 qq_send_music');
  const guard = mcp.lastIndexOf("if (cfg.socialV2?.music?.enabled !== false && cfg.socialV2?.tools?.sendMusic !== false) {", at);
  assert.ok(guard > 0, 'qq_send_music 必须被音乐卡开关包住');
  assert.match(mcp.slice(at, at + 1200), /\/api\/socialV2\/send-music/);
  assert.match(mcp.slice(at, at + 1200), /dryRun/, '工具描述里要告诉模型先 dryRun');

  const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  assert.equal(example.socialV2.tools.sendMusic, true, 'config.example.json 要带 sendMusic 出厂值');

  const preset = fs.readFileSync(path.join(ROOT, 'dsh/agent-presets/qq-chat-v2/agent.cordis.yml'), 'utf8');
  assert.match(preset, /qq_send_music/, '仿真人设要教模型用 qq_send_music');
  assert.match(preset, /19\. 【分享音乐卡片】/);

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /qq_send_music/, 'README 要写入口');
  assert.match(readme, /socialV2\.tools\.sendMusic/);

  const rules = fs.readFileSync(path.join(ROOT, 'RULES.md'), 'utf8');
  assert.match(rules, /qq_send_music/, 'RULES 的发送白名单枚举要带上它');
  assert.match(rules, /音乐卡额外收紧/);

  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src/bridge.js'), 'utf8');
  assert.match(bridgeSrc, /sendMusic: 'qq_send_music'/, 'qq_get_prompt 的 toolMap 要登记');
  assert.match(bridgeSrc, /'sendMusic', 'sendVoice'/, '控制台 toolFlags 要登记，否则 console 关不掉');
});

console.log(`\n${failures ? 'FAILED' : 'ALL PASS'}  tests=${tests} failures=${failures}`);
if (failures) process.exit(1);
