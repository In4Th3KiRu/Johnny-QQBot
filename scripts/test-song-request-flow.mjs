// 点歌端到端（夹具）：真实 handleIncoming 分支 + 真实 song-request 解析，
// 只把网易云 fetch 和 QQ 发送换成夹具，验证「列表 → 数字 → 卡片 + 热评」全链路。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

function jsonResponse(data) {
  // requestJson 读的是 res.text()（顺带挡住超大响应），夹具必须给 text()，只给 json() 会
  // 让搜索直接判成「空响应」，测试就退回真联网了。
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
}

const fakeFetch = async (url) => {
  const target = String(url);
  if (target.includes('/api/search/get?')) {
    return jsonResponse({
      result: {
        songs: [
          {
            id: 486069555,
            name: 'Tired (Kovan & Alex Skrindo Remix)',
            artists: [{ name: 'Alan Walker' }, { name: 'Gavin James' }],
            album: { name: 'Tired (Remixes)' },
            duration: 219000,
          },
        ],
      },
    });
  }
  if (target.includes('/api/v1/resource/comments/')) {
    return jsonResponse({
      hotComments: [
        { content: '发呆这事，如果做得好，那就是深沉。', nickname: '用户341053004', likedCount: 769 },
      ],
    });
  }
  throw new Error(`unexpected fetch: ${target}`);
};

const h = await bridgeHarness({ globals: { fetch: fakeFetch } });
const baseEvent = {
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  user_id: 123,
  self_id: 999,
  sender: { user_id: 123, nickname: 'tester' },
};
try {
  // 真实 SnowLuma 返回的 message_id 是有符号 int32，群消息常为负数；这里故意用负数。
  h.calls.nextMessageId = -2000;
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 1001,
    message: [{ type: 'text', data: { text: '!点歌 Tired Kovan Alex Skrindo' } }],
    raw_message: '!点歌 Tired Kovan Alex Skrindo',
  }, h.cfg);

  const list = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('1. Tired'));
  assert.ok(list, '应发出带编号的候选列表');
  assert.match(list.text, /回复数字选歌/);

  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 1002,
    message: [{ type: 'text', data: { text: '1' } }],
    raw_message: '1',
  }, h.cfg);

  const card = h.calls.sent.find((item) => item.text && item.text.type === 'music');
  assert.ok(card, '选歌后应发出 music 卡片');
  assert.equal(card.text.data.type, '163');
  assert.equal(card.text.data.id, '486069555');
  assert.ok(list.messageId, '候选列表应带 message_id');
  assert.ok(h.calls.recalled.includes(list.messageId), '选歌后应撤回机器人自己发的候选列表');

  const comment = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('发呆这事'));
  assert.ok(comment, '卡片之后应发热评');
  assert.equal(comment.text, '“发呆这事，如果做得好，那就是深沉。”');
  assert.ok(!comment.text.includes('网易云热评'));

  const fallback = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('https://music.163.com/#/song?id=486069555'));
  assert.ok(fallback, '卡片后应无条件补发一条文字兜底（歌名 + 歌手 + 链接）');
  assert.equal(fallback.text, '🎵 《Tired (Kovan & Alex Skrindo Remix)》 — Alan Walker / Gavin James\nhttps://music.163.com/#/song?id=486069555');
  const cardIndex = h.calls.sent.indexOf(card);
  const fallbackIndex = h.calls.sent.indexOf(fallback);
  const commentIndex = h.calls.sent.indexOf(comment);
  assert.ok(fallbackIndex > cardIndex, '文字兜底应排在卡片之后');
  assert.ok(commentIndex > fallbackIndex, '热评应排在卡片和文字兜底之后');
  console.log('PASS 点歌列表 → 数字选歌 → 网易云卡片 → 文字兜底 → 热评');
} finally {
  await h.close();
}

// 重启恢复：候选落盘后，新进程没收到过 !点歌，也要能直接回 1 选歌。
const restored = await bridgeHarness({
  globals: { fetch: fakeFetch },
  files: {
    'state/song-requests.json': {
      version: 1,
      entries: [{
        key: 'group:456',
        userId: '123',
        value: {
          query: 'Tired',
          songs: [{
            id: '486069555',
            name: 'Tired (Kovan & Alex Skrindo Remix)',
            artists: ['Alan Walker', 'Gavin James'],
            album: 'Tired (Remixes)',
            durationMs: 219000,
          }],
          listMessageIds: [-7777],
        },
        expiresAt: Date.now() + 60000,
      }],
    },
  },
});
try {
  await restored.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 2001,
    message: [{ type: 'text', data: { text: '1' } }],
    raw_message: '1',
  }, restored.cfg);
  const card = restored.calls.sent.find((item) => item.text && item.text.type === 'music');
  assert.ok(card, '重启后直接回 1 也应发出 music 卡片');
  assert.equal(card.text.data.id, '486069555');
  assert.ok(restored.calls.sent.some((item) => typeof item.text === 'string' && item.text.includes('https://music.163.com/#/song?id=486069555')), '重启后发卡片也要补文字兜底');
  assert.ok(restored.calls.recalled.includes(-7777), '重启后也应撤回持久化的候选列表 message_id');
  console.log('PASS 重启后从 song-requests.json 恢复候选 → 回 1 仍能发卡片 + 文字兜底');
} finally {
  await restored.close();
}
