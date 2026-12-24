// 嘴替端到端（夹具）：真实 handleIncoming 分支 + 真实 quip 模块，
// 只把 QQ 发送换成夹具，验证命令被桥接消费、三个版本发出、不进入模型。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const h = await bridgeHarness();
const baseEvent = {
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  user_id: 123,
  self_id: 999,
  sender: { user_id: 123, nickname: 'tester' },
};

try {
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 3001,
    message: [{ type: 'text', data: { text: '!嘴替 老板让我周末加班' } }],
    raw_message: '!嘴替 老板让我周末加班',
  }, h.cfg);

  const quip = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('嘴替 · 职场'));
  assert.ok(quip, '应发出职场嘴替文案');
  assert.match(quip.text, /【体面版】/);
  assert.match(quip.text, /【阴阳版】/);
  assert.match(quip.text, /【摆烂版】/);
  assert.match(quip.text, /老板让我周末加班/);
  assert.equal(h.calls.prompts.length, 0, '嘴替命令不应进入模型');

  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 3002,
    message: [{ type: 'text', data: { text: '!嘴替' } }],
    raw_message: '!嘴替',
  }, h.cfg);

  const hint = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('嘴替用法'));
  assert.ok(hint, '无参数应返回用法');
  assert.match(hint.text, /体面 \/ 阴阳 \/ 摆烂/);
  assert.equal(h.calls.prompts.length, 0, '用法提示不应进入模型');

  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 3003,
    message: [{ type: 'text', data: { text: '！嘴替 朋友找我借钱' } }],
    raw_message: '！嘴替 朋友找我借钱',
  }, h.cfg);

  const money = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('嘴替 · 借钱'));
  assert.ok(money, '全角！也应识别');
  assert.match(money.text, /【体面版】/);
  assert.equal(h.calls.prompts.length, 0, '借钱嘴替不应进入模型');

  console.log('PASS 嘴替 → 三档文案 → 用法提示');
} finally {
  await h.close();
}
