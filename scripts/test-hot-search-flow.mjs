// 本群热搜端到端（夹具）：真实 handleIncoming，验证手动榜单与开关命令都不进模型。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const h = await bridgeHarness();
// 夹具的 prompt 桩不会产生 turn/end，这里关闭模型校审，专门验证本地榜单与开关命令。
h.cfg.hotSearch = { ...(h.cfg.hotSearch ?? {}), model: false };
const now = Date.now();
const msg = (userId, text, time = now - 3600000) => ({
  userId: String(userId), sender: `用户${userId}`, text, time,
});

h.socialV2.conversations.set('group:456', {
  recentMessages: [
    msg(111, '今天吃火锅了吗'),
    msg(222, '火锅真的好吃'),
    msg(333, '火锅'),
    msg(111, '明天继续吃火锅'),
  ],
  unread: [],
  lastUnreadSeq: 4,
  lastIncomingAt: now,
});

const baseEvent = {
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  user_id: 123,
  self_id: 999,
  sender: { user_id: 123, nickname: 'tester' },
};

let messageId = 8100;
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
  await send('!热搜');
  const list = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('本群热搜'));
  assert.ok(list, '应发出本群热搜');
  assert.match(list.text, /#.*火锅.*#/);
  assert.match(list.text, /每天 22:00 自动发/);
  assert.equal(h.calls.prompts.length, 0, '!热搜 不应进入模型');

  await send('!热搜 关');
  assert.equal(h.hotSearchDisabled.has('group:456'), true);
  assert.ok(h.calls.sent.some((item) => String(item.text).includes('已关闭本群热搜自动推送')));

  await send('!热搜 状态');
  assert.ok(h.calls.sent.some((item) => String(item.text).includes('本群热搜自动推送：已关闭')));

  await send('!热搜 开');
  assert.equal(h.hotSearchDisabled.has('group:456'), false);
  assert.ok(h.calls.sent.some((item) => String(item.text).includes('已开启本群热搜')));

  await send('!热搜');
  assert.ok(h.calls.sent.filter((item) => String(item.text).includes('本群热搜')).length >= 2);
  assert.equal(h.calls.prompts.length, 0, '开关命令也不应进入模型');

  console.log('PASS !热搜 → 榜单；!热搜 关/开/状态 → 本地开关；prompts=0');
} finally {
  await h.close();
}
