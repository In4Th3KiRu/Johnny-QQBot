import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';
import { createTurnCollector } from '../src/dsh-client.js';

function modelJson(overrides = {}) {
  return JSON.stringify({
    scene: '辱骂 / 挑衅',
    polite: '你可以不同意我的打法，但没必要用这种话。',
    sharp: '嘴这么脏，是刚在游戏里输急了吗？',
    slacker: '行行行，你最厉害，我先去上个班冷静一下。',
    ...overrides,
  });
}

function answerNextPrompt(h, text) {
  const original = h.api.sessions.prompt;
  h.api.sessions.prompt = async (params) => {
    const result = await original(params);
    const sessionId = params.sessionId;
    const started = Date.now();
    const timer = setInterval(() => {
      const waiters = h.learnerWaiters.get(sessionId);
      if (!waiters?.length) {
        if (Date.now() - started > 2000) {
          clearInterval(timer);
          console.error('嘴替命令未在 2s 内注册 learner waiter');
          process.exitCode = 1;
        }
        return;
      }
      clearInterval(timer);
      const waiter = waiters.shift();
      clearTimeout(waiter.timer);
      if (waiters.length === 0) h.learnerWaiters.delete(sessionId);
      const collector = createTurnCollector();
      collector.push({ type: 'step/start', data: { turn: 'quip-turn-1' } });
      collector.push({
        type: 'assistant/message',
        data: { turn: 'quip-turn-1', message: { content: [{ type: 'text', text }] } },
      });
      const ended = collector.push({
        type: 'turn/end',
        data: { turn: 'quip-turn-1', reason: { kind: 'completed' } },
      });
      waiter.resolve(ended.text);
    }, 20);
    return result;
  };
}

const h = await bridgeHarness({ config: { quip: { enabled: true, model: true, timeoutMs: 5000, agentPreset: 'qq-chat-v2' } } });
const basePrompt = h.api.sessions.prompt;
try {
  answerNextPrompt(h, modelJson());
  const handled = await h.handleQuipCommand('private:123', '!嘴替 曹尼玛你打游戏这么几把菜，赶紧找个班上吧');
  assert.equal(handled, true);
  const sent = h.calls.sent.at(-1)?.text ?? '';
  assert.match(sent, /AI 按语境生成/);
  assert.match(sent, /辱骂 \/ 挑衅/);
  assert.match(sent, /你可以不同意我的打法/);
  assert.doesNotMatch(sent, /催婚/);
  assert.doesNotMatch(sent, /对象在路上了/);
  assert.equal(h.calls.prompts.length, 1);
  assert.match(h.calls.prompts[0].content?.[0]?.text ?? '', /曹尼玛你打游戏/);

  h.api.sessions.prompt = basePrompt;
  answerNextPrompt(h, '这不是 JSON');
  const fallbackHandled = await h.handleQuipCommand('private:123', '!嘴替 你就是个脑残');
  assert.equal(fallbackHandled, true);
  const fallback = h.calls.sent.at(-1)?.text ?? '';
  assert.match(fallback, /模型这次没接上/);
  assert.match(fallback, /体面版/);
} finally {
  await h.close();
}

console.log('PASS 嘴替模型链路：模型生成三档 → 格式化发送；解析失败回退本地模板');
