// 群聊规则怪谈端到端（夹具）：真实 handleIncoming + 真实 rule-rumor 模块，
// 验证开局、状态、违规记账、提前结算，以及命令不进入模型。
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

let messageId = 4000;
async function send(text) {
  messageId += 1;
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: messageId,
    message: [{ type: 'text', data: { text } }],
    raw_message: text,
  }, h.cfg);
}

try {
  await send('!怪谈');
  const start = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('群聊规则怪谈开始'));
  assert.ok(start, '应发出开局文案');
  assert.match(start.text, /本轮规则：/);
  assert.match(start.text, /持续：10 分钟/);
  assert.equal(h.calls.prompts.length, 0, '开局命令不应进入模型');

  const round = h.ruleRounds.get('group:456');
  assert.ok(round, '应有一轮进行中的规则怪谈');

  await send('!怪谈 状态');
  const status = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('规则怪谈进行中'));
  assert.ok(status, '应返回进行中状态');
  assert.match(status.text, /剩余：/);
  assert.equal(h.calls.prompts.length, 0, '状态命令不应进入模型');

  // 按当前抽到的规则，构造一条必定违规的普通消息。
  const violations = {
    'no-period': '你好。',
    'must-meow': '你好',
    'no-question': '你好？',
    'no-double': '你好',
    'min-length': '好',
    'must-emoji': '你好',
    'no-laugh': '哈哈',
    'must-exclaim': '你好',
    'no-at': '@某人 你好',
    'no-punctuation': '你好，',
  };
  const violationText = violations[round.rule.id];
  assert.ok(violationText, `未覆盖的规则：${round.rule.id}`);
  const repeat = round.rule.id === 'no-double' ? 2 : 1;
  for (let index = 0; index < repeat; index += 1) await send(violationText);

  await send('!怪谈 结束');
  const summary = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('规则怪谈 · 结算'));
  assert.ok(summary, '应发出结算战报');
  assert.match(summary.text, /本轮规则：/);
  assert.match(summary.text, /违规总数：1 次/);
  assert.match(summary.text, /tester/);
  assert.equal(h.ruleRounds.has('group:456'), false, '结算后应清掉本轮状态');

  const promptCountAfterStop = h.calls.prompts.length;
  await send('!怪谈 结束');
  const noRound = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('当前没有进行中的规则怪谈'));
  assert.ok(noRound, '重复结束应提示没有进行中的怪谈');
  assert.equal(h.calls.prompts.length, promptCountAfterStop, '结束命令不应进入模型');

  console.log('PASS 怪谈开局 → 状态 → 违规记账 → 结算');
} finally {
  await h.close();
}
