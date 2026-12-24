// 今日运势 / 抽签端到端（夹具）：真实 handleIncoming 分支 + 真实 fortune 模块，
// 只把 QQ 发送换成夹具，验证命令被桥接消费、文案发出、同一天结果稳定。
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
    message_id: 2001,
    message: [{ type: 'text', data: { text: '!运势' } }],
    raw_message: '!运势',
  }, h.cfg);

  const fortune = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('今日运势'));
  assert.ok(fortune, '应发出今日运势');
  assert.match(fortune.text, /你今天的运势：/);
  assert.match(fortune.text, /宜：/);
  assert.match(fortune.text, /忌：/);
  assert.match(fortune.text, /今日签：/);
  assert.match(fortune.text, /仅供娱乐/);
  assert.equal(h.calls.prompts.length, 0, '运势命令不应进入模型');

  // 同一个人同一天再发一次，结果必须完全一致。
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 2002,
    message: [{ type: 'text', data: { text: '！今日运势' } }],
    raw_message: '！今日运势',
  }, h.cfg);
  const again = h.calls.sent.filter((item) => typeof item.text === 'string' && item.text.includes('今日运势')).at(-1);
  assert.equal(again.text, fortune.text, '同一天重复发送应得到同一份结果');

  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 2003,
    message: [{ type: 'text', data: { text: '!抽签' } }],
    raw_message: '!抽签',
  }, h.cfg);

  const stick = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('今日抽签'));
  assert.ok(stick, '应发出抽签结果');
  assert.match(stick.text, /你抽到：/);
  assert.match(stick.text, /解签：/);
  assert.match(stick.text, /仅供娱乐/);

  const label = /今日签：(.+)/.exec(fortune.text)?.[1]?.trim();
  assert.ok(label, '运势文案应带今日签');
  assert.ok(stick.text.includes(`你抽到：${label}`), '运势与抽签应共用同一签等');
  assert.equal(h.calls.prompts.length, 0, '抽签命令不应进入模型');

  console.log('PASS 运势 → 稳定复现 → 抽签共用签等');
} finally {
  await h.close();
}
