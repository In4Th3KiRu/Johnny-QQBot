// 群友成分报告端到端（夹具）：真实 handleIncoming 分支 + 真实 ingredient 模块，
// 验证 `!成分`、`!成分 @某人` 读取 3 天历史 → 模型生成强尼口吻简报 → 发送；
// 过激输出回退本地模板；找不到目标/私聊不调用模型。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';
import { createTurnCollector } from '../src/dsh-client.js';

const now = Date.now();
const historyAt = (hoursAgo, minutes = 0) => Math.floor((now - hoursAgo * 3600000 - minutes * 60000) / 1000);
const historyMsg = (id, userId, sender, payload, time) => ({
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  message_id: id,
  user_id: userId,
  time,
  sender: { user_id: userId, nickname: sender },
  message: Array.isArray(payload) ? payload : [{ type: 'text', data: { text: payload } }],
});

const history = [
  historyMsg(9001, 111, '小明', '四天前应该被过滤', historyAt(96)),
  historyMsg(9002, 222, '小鱼', '小鱼昨天发的：打游戏吗', historyAt(48)),
  historyMsg(9003, 111, '小明', '今天加班到十一点', historyAt(24)),
  historyMsg(9004, 123, 'tester', '哈哈哈哈', historyAt(2)),
  historyMsg(9005, 111, '小明', [{ type: 'image', data: { file: 'x.jpg' } }], historyAt(1, 30)),
  historyMsg(9006, 222, '小鱼', '晚安', historyAt(0, 30)),
];

const h = await bridgeHarness({
  config: { ingredient: { enabled: true, model: true, timeoutMs: 5000, agentPreset: 'qq-chat-v2' } },
  history,
});

h.socialV2.conversations.set('group:456', {
  recentMessages: [
    { userId: '333', sender: '老王', text: '本地保留的消息', time: now - 15 * 60000 },
  ],
  unread: [],
  lastUnreadSeq: 1,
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

let messageId = 7000;
async function send(text, extraSegments = []) {
  messageId += 1;
  const segments = [{ type: 'text', data: { text } }, ...extraSegments];
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: messageId,
    message: segments,
    raw_message: segments.map((segment) => segment.type === 'text' ? segment.data.text : `[CQ:at,qq=${segment.data.qq}]`).join(''),
  }, h.cfg);
}

const responses = [
  '（吐烟圈）这三天群里一半都是夜猫子，小明加班到凌晨还硬撑，小鱼负责接梗和复读，继续折腾吧。',
  '（敲桌）小明三天里冒了两条，半夜还在顶着加班的话题不放，夜猫子的底色藏不住。',
  '他妈的傻逼一堆，这算什么成分',
];

const originalPrompt = h.api.sessions.prompt;
h.api.sessions.prompt = async (params) => {
  const result = await originalPrompt(params);
  const sessionId = params.sessionId;
  const started = Date.now();
  const timer = setInterval(() => {
    const waiters = h.learnerWaiters.get(sessionId);
    if (!waiters?.length) {
      if (Date.now() - started > 2000) {
        clearInterval(timer);
        console.error('成分命令未在 2s 内注册 learner waiter');
        process.exitCode = 1;
      }
      return;
    }
    clearInterval(timer);
    const waiter = waiters.shift();
    clearTimeout(waiter.timer);
    if (waiters.length === 0) h.learnerWaiters.delete(sessionId);
    const collector = createTurnCollector();
    collector.push({ type: 'step/start', data: { turn: 'ingredient-turn-1' } });
    collector.push({
      type: 'assistant/message',
      data: { turn: 'ingredient-turn-1', message: { content: [{ type: 'text', text: responses.shift() ?? '（空）' }] } },
    });
    const ended = collector.push({
      type: 'turn/end',
      data: { turn: 'ingredient-turn-1', reason: { kind: 'completed' } },
    });
    waiter.resolve(ended.text);
  }, 20);
  return result;
};

try {
  await send('!成分');
  const group = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('🧪 群成分报告'));
  assert.ok(group, '应发出全群成分报告');
  assert.match(group.text, /样本：最近 3 天 6 条 · 4 位群友/);
  assert.match(group.text, /（吐烟圈）这三天群里一半都是夜猫子/);
  assert.doesNotMatch(group.text, /话痨指数|群内排名/);
  assert.equal(h.calls.prompts.length, 1, '!成分 应调用一次模型');
  assert.equal(h.calls.created[0]?.agentPreset, 'qq-chat-v2');
  const groupPrompt = h.calls.prompts[0].content?.[0]?.text ?? '';
  assert.match(groupPrompt, /强尼/);
  assert.match(groupPrompt, /不超过 300 字/);
  assert.match(groupPrompt, /兴趣爱好|兴趣话题/);
  assert.match(groupPrompt, /最近 3 天/);
  assert.match(groupPrompt, /今天加班到十一点/);
  assert.match(groupPrompt, /兴趣话题.*工作\/加班/);
  assert.doesNotMatch(groupPrompt, /四天前应该被过滤/, '超过 3 天的历史消息不应进入 prompt');
  const historyCall = h.calls.http.find((item) => String(item.url).endsWith('/get_group_msg_history'));
  assert.ok(historyCall, '应通过 OneBot 拉取群历史');
  assert.equal(historyCall.body.group_id, 456);

  await send('!成分 ', [{ type: 'at', data: { qq: '111', name: '小明' } }]);
  const member = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('小明 的群成分'));
  assert.ok(member, '应发出 @小明 的个人成分');
  assert.match(member.text, /样本：最近 3 天 2 条/);
  assert.match(member.text, /（敲桌）小明三天里冒了两条/);
  assert.equal(h.calls.prompts.length, 2, '!成分 @某人 应调用一次模型');
  const memberPrompt = h.calls.prompts[1].content?.[0]?.text ?? '';
  assert.match(memberPrompt, /分析对象：群友「小明」/);
  assert.match(memberPrompt, /今天加班到十一点/);
  assert.doesNotMatch(memberPrompt, /小鱼昨天发的/, '个人抽样不应混入其他群友的发言');

  await send('!成分 不存在的人');
  const missing = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('没找到「不存在的人」最近 3 天的发言'));
  assert.ok(missing, '找不到目标应给出提示');
  assert.equal(h.calls.prompts.length, 2, '找不到目标不应进入模型');

  await send('!成分');
  const fallback = h.calls.sent.at(-1)?.text ?? '';
  assert.match(fallback, /模型这次没接上，先用本地模板兜底/);
  assert.doesNotMatch(fallback, /傻逼|他妈/);
  assert.match(fallback, /（吐个烟圈）|夜之城/);
  assert.equal(h.calls.prompts.length, 3);

  await h.handleIncoming('private', 123, {
    ...baseEvent,
    message_type: 'private',
    message_id: 7009,
    group_id: undefined,
    message: [{ type: 'text', data: { text: '!成分' } }],
    raw_message: '!成分',
  }, h.cfg);
  const privateHint = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('在群里看更准'));
  assert.ok(privateHint, '私聊应提示去群里用');
  assert.equal(h.calls.prompts.length, 3, '私聊提示不应进入模型');

  console.log('PASS !成分 → 3 天历史 + 模型简报；!成分 @某人 → 个人简报；过激输出回退本地模板');
} finally {
  h.api.sessions.prompt = originalPrompt;
  await h.close();
}
