// 点歌端到端（夹具）：真实 handleIncoming 分支 + 真实 song-request 解析，
// 只把网易云 fetch 和 QQ 发送换成夹具，验证「列表 → 数字 → 卡片 + 热评」全链路。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

function jsonResponse(data) {
  // requestJson 读的是 res.text()（顺带挡住超大响应），夹具必须给 text()，只给 json() 会
  // 让搜索直接判成「空响应」，测试就退回真联网了。
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
}

function textResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

const VALID_CARD_JSON = JSON.stringify({
  app: 'com.tencent.tuwen.lua',
  view: 'news',
  meta: { news: { tag: '网易云音乐', title: 'Tired (Kovan & Alex Skrindo Remix)' } },
});

function makeFakeFetch(signHandler = () => textResponse(VALID_CARD_JSON)) {
  return async (url) => {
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
    if (target.includes('music_card/card')) {
      return signHandler(target);
    }
    throw new Error(`unexpected fetch: ${target}`);
  };
}

const fakeFetch = makeFakeFetch();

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

  const card = h.calls.sent.find((item) => item.text && (item.text.type === 'json' || item.text.type === 'music'));
  assert.ok(card, '选歌后应发出卡片');
  assert.equal(card.text.type, 'json');
  assert.equal(JSON.parse(card.text.data.data).app, 'com.tencent.tuwen.lua');
  assert.ok(list.messageId, '候选列表应带 message_id');
  assert.ok(h.calls.recalled.includes(list.messageId), '选歌后应撤回机器人自己发的候选列表');

  const comment = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('发呆这事'));
  assert.ok(comment, '卡片之后应发热评');
  assert.equal(comment.text, '“发呆这事，如果做得好，那就是深沉。”');
  assert.ok(!comment.text.includes('网易云热评'));

  const fallback = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('https://music.163.com/#/song?id=486069555'));
  assert.equal(fallback, undefined, '卡片正常发出时不应附文字版歌曲链接');
  const cardIndex = h.calls.sent.indexOf(card);
  const commentIndex = h.calls.sent.indexOf(comment);
  assert.ok(commentIndex > cardIndex, '热评应排在卡片之后');
  console.log('PASS 点歌列表 → 数字选歌 → 网易云卡片（不附文字链接）→ 热评');
} finally {
  await h.close();
}

// 签名返回空响应：不发坏卡、不解释原因，直接发文字版标题和歌曲链接。
for (const [label, signHandler] of [
  ['签名返回空响应', () => textResponse('')],
  ['签名返回 HTTP 500', () => textResponse('error', 500)],
  ['签名返回旧版 structmsg', () => textResponse(JSON.stringify({ app: 'com.tencent.structmsg', view: 'music' }))],
]) {
  const fh = await bridgeHarness({ globals: { fetch: makeFakeFetch(signHandler) } });
  try {
    await fh.handleIncoming('group', 456, {
      ...baseEvent,
      message_id: 1101,
      message: [{ type: 'text', data: { text: '!点歌 Tired Kovan Alex Skrindo' } }],
      raw_message: '!点歌 Tired Kovan Alex Skrindo',
    }, fh.cfg);
    fh.calls.sent.length = 0;

    await fh.handleIncoming('group', 456, {
      ...baseEvent,
      message_id: 1102,
      message: [{ type: 'text', data: { text: '1' } }],
      raw_message: '1',
    }, fh.cfg);

    const card = fh.calls.sent.find((item) => item.text && (item.text.type === 'json' || item.text.type === 'music'));
    assert.equal(card, undefined, `${label} 时不应发出坏卡片`);
    assert.equal(fh.calls.sent.length, 2, `${label} 时应只发文字版标题链接 + 热评`);
    assert.equal(fh.calls.sent[0].text, '🎵 《Tired (Kovan & Alex Skrindo Remix)》 — Alan Walker / Gavin James\nhttps://music.163.com/#/song?id=486069555');
    assert.ok(!/无法发送|失败|原因/.test(fh.calls.sent[0].text), '不应向群里解释卡片发不出的原因');
    assert.equal(fh.calls.sent[1].text, '“发呆这事，如果做得好，那就是深沉。”');
    console.log(`PASS ${label} → 直接发文字版标题和歌曲链接（不发坏卡、不解释原因）→ 热评`);
  } finally {
    await fh.close();
  }
}

// 签名成功但卡片发送本身失败：不解释原因，直接补发文字版标题和链接。
const sendFailHarness = await bridgeHarness({ globals: { fetch: fakeFetch } });
try {
  await sendFailHarness.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 1201,
    message: [{ type: 'text', data: { text: '!点歌 Tired Kovan Alex Skrindo' } }],
    raw_message: '!点歌 Tired Kovan Alex Skrindo',
  }, sendFailHarness.cfg);
  sendFailHarness.calls.sent.length = 0;
  const origSendGroup = sendFailHarness.bot.sendGroupMessage.bind(sendFailHarness.bot);
  sendFailHarness.bot.sendGroupMessage = async (groupId, msg) => {
    if (msg && msg.type === 'json') throw new Error('gateway rejected');
    return origSendGroup(groupId, msg);
  };

  await sendFailHarness.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 1202,
    message: [{ type: 'text', data: { text: '1' } }],
    raw_message: '1',
  }, sendFailHarness.cfg);

  assert.equal(sendFailHarness.calls.sent.length, 2, '卡片发送异常时应直接发文字版标题链接 + 热评');
  assert.equal(sendFailHarness.calls.sent[0].text, '🎵 《Tired (Kovan & Alex Skrindo Remix)》 — Alan Walker / Gavin James\nhttps://music.163.com/#/song?id=486069555');
  assert.ok(!/无法发送|失败|原因/.test(sendFailHarness.calls.sent[0].text), '不应向群里解释卡片发不出的原因');
  assert.equal(sendFailHarness.calls.sent[1].text, '“发呆这事，如果做得好，那就是深沉。”');
  console.log('PASS 卡片发送抛错 → 直接发文字版标题和歌曲链接（不解释原因）→ 热评');
} finally {
  await sendFailHarness.close();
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
  const card = restored.calls.sent.find((item) => item.text && (item.text.type === 'json' || item.text.type === 'music'));
  assert.ok(card, '重启后直接回 1 也应发出卡片');
  assert.equal(card.text.type, 'json');
  assert.ok(!restored.calls.sent.some((item) => typeof item.text === 'string' && item.text.includes('https://music.163.com/#/song?id=486069555')), '重启后卡片正常发出不应附文字链接');
  assert.ok(restored.calls.recalled.includes(-7777), '重启后也应撤回持久化的候选列表 message_id');
  console.log('PASS 重启后从 song-requests.json 恢复候选 → 回 1 仍能只发卡片');
} finally {
  await restored.close();
}
