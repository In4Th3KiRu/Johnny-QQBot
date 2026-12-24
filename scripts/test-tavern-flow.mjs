// 群聊酒馆端到端（夹具）：真实 handleIncoming，验证开局、选择、状态、结束都不进模型。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const h = await bridgeHarness();
h.socialV2.conversations.set('group:456', {
  recentMessages: [],
  unread: [],
  lastUnreadSeq: 0,
  lastIncomingAt: Date.now(),
});

const baseEvent = {
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  user_id: 123,
  self_id: 999,
  sender: { user_id: 123, nickname: 'tester' },
};

let messageId = 8200;
async function send(text) {
  messageId += 1;
  const segments = [{ type: 'text', data: { text } }];
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: messageId,
    message: segments,
    raw_message: text,
  }, h.cfg);
}

try {
  await send('!酒馆 赛博');
  const intro = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('赛博酒馆开门了'));
  assert.ok(intro, '应发出酒馆开场');
  assert.match(intro.text, /第1幕/);
  const session = h.taverns.get('group:456');
  assert.ok(session, '应记住当前这局');
  assert.equal(session.theme.id, 'cyber');
  assert.equal(h.calls.prompts.length, 0, '!酒馆 不应进入模型');

  await send('!选 1');
  const next = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('你选择：'));
  assert.ok(next, '应发出选择结果');
  assert.match(next.text, /第2幕/);
  assert.equal(session.turn, 2);
  assert.equal(h.calls.prompts.length, 0, '!选 1 不应进入模型');

  await send('!酒馆 状态');
  const status = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('第 2/6 幕'));
  assert.ok(status, '应发局面板');
  assert.match(status.text, /勇气/);

  await send('!酒馆 结束');
  const close = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('你起身离开'));
  assert.ok(close, '应发出打烊文案');
  assert.equal(h.taverns.has('group:456'), false);
  assert.equal(h.calls.prompts.length, 0, '!酒馆 结束 不应进入模型');

  await send('!选 2');
  assert.ok(h.calls.sent.some((item) => String(item.text).includes('当前没有进行中的酒馆')));

  console.log('PASS !酒馆 → 开局；!选 1 → 第2幕；状态 → 结束；prompts=0');
} finally {
  await h.close();
}
