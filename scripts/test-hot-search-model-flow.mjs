// 本群热搜端到端（夹具）：真实 handleIncoming + 模拟模型回合，验证模型校审后发的榜单。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';
import { createTurnCollector } from '../src/dsh-client.js';

function answerNextPrompt(h, text) {
  const original = h.api.sessions.prompt;
  h.api.sessions.prompt = async (params) => {
    const result = await original(params);
    const sessionId = params.sessionId;
    const started = Date.now();
    const timer = setInterval(() => {
      const waiters = h.learnerWaiters.get(sessionId);
      if (!waiters?.length) {
        if (Date.now() - started > 3000) {
          clearInterval(timer);
          console.error('热搜命令未在 3s 内注册 learner waiter');
          process.exitCode = 1;
        }
        return;
      }
      clearInterval(timer);
      const waiter = waiters.shift();
      clearTimeout(waiter.timer);
      if (waiters.length === 0) h.learnerWaiters.delete(sessionId);
      const collector = createTurnCollector();
      collector.push({ type: 'step/start', data: { turn: 'hot-search-turn-1' } });
      collector.push({
        type: 'assistant/message',
        data: { turn: 'hot-search-turn-1', message: { content: [{ type: 'text', text }] } },
      });
      const ended = collector.push({
        type: 'turn/end',
        data: { turn: 'hot-search-turn-1', reason: { kind: 'completed' } },
      });
      waiter.resolve(ended.text);
    }, 20);
    return result;
  };
}

const h = await bridgeHarness({
  config: { hotSearch: { enabled: true, model: true, timeoutMs: 5000, agentPreset: 'qq-chat-v2' } },
});
const basePrompt = h.api.sessions.prompt;
const now = Date.now();
const msg = (userId, text, time = now - 3600000) => ({
  userId: String(userId), sender: `用户${userId}`, text, time,
});

h.socialV2.conversations.set('group:456', {
  recentMessages: [
    msg(111, '真正的斯宾赛早死了'),
    msg(222, '斯宾赛到底是谁'),
    msg(333, '这种脏东西别发'),
    msg(444, '这种脏东西'),
    msg(555, '一直射是什么意思'),
    msg(666, '一直射太怪了'),
  ],
  unread: [],
  lastUnreadSeq: 6,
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
let messageId = 8200;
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
  answerNextPrompt(h, '{"items":["斯宾赛","这种脏","原文没有的词"]}');
  await send('!热搜');
  const list = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('本群热搜'));
  assert.ok(list, '应发出本群热搜');
  assert.match(list.text, /#斯宾赛#/);
  assert.doesNotMatch(list.text, /这种脏|一直射|原文没有的词/);
  assert.equal(h.calls.prompts.length, 1, '生成榜单前应调用一次模型校审');
  assert.match(h.calls.prompts[0].content?.[0]?.text ?? '', /群聊消息/);
  assert.match(h.calls.prompts[0].content?.[0]?.text ?? '', /斯宾赛/);

  h.api.sessions.prompt = basePrompt;
  answerNextPrompt(h, '这不是 JSON');
  await send('!热搜');
  const fallback = h.calls.sent.filter((item) => typeof item.text === 'string' && item.text.includes('本群热搜')).at(-1);
  assert.ok(fallback, '模型输出坏了也要发出本地榜单');
  assert.match(fallback.text, /#斯宾赛#/);
  assert.equal(h.calls.prompts.length, 2);

  console.log('PASS !热搜 → 模型校审（过滤垃圾、合并完整词）→ 发榜；坏输出回退本地');
} finally {
  await h.close();
}
