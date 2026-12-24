// 机器人结果接梗端到端（夹具）：真实 handleIncoming + 真实 bridge 逻辑。
// 只在本地 VM 夹具里跑，不连接 SnowLuma / QQ，也不会往任何群或私聊发测试消息。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const BOT_ID = 758404916;
const DUEL_RESULT = [
  '⚔️ 决斗开始!',
  '⚡ @In4Th3KiRu VS @鳄鱼山先生',
  '🔫 @鳄鱼山先生 率先拔枪扣动了扳机!',
  '🪵 @In4Th3KiRu 中弹倒地了!',
  '',
  '🏆 胜利者: @鳄鱼山先生',
  '🪵 失败者: @In4Th3KiRu (禁言 1 分钟)',
].join('\n');

let passed = 0;
let failed = 0;

async function runCase(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name} — ${error?.message ?? error}`);
  }
}

async function withBridge(fn, botRiff = {}) {
  const h = await bridgeHarness({
    config: {
      socialV2: {
        enabled: true,
        proactive: { enabled: false },
        sticker: { enabled: false },
        botRiff: {
          enabled: true,
          botIds: [],
          botNames: [],
          cooldownMs: 60000,
          extraPatterns: [],
          blockedPatterns: [],
          ...botRiff,
        },
      },
    },
  });
  h.setMode('reserved2');
  const key = 'group:456';
  const st = h.getSocialV2State(key);
  st.bootstrapSent = true;
  let messageId = 5000;
  async function send({ userId, sender, text }) {
    messageId += 1;
    await h.handleIncoming('group', 456, {
      post_type: 'message',
      message_type: 'group',
      group_id: 456,
      user_id: userId,
      self_id: 999,
      sender: { user_id: userId, nickname: sender, card: sender },
      message_id: messageId,
      message: [{ type: 'text', data: { text } }],
      raw_message: text,
    }, h.cfg);
  }
  try {
    await fn({ h, key, st, send });
  } finally {
    await h.close();
  }
}

await runCase('群内出现决斗结果 → 产生 botResult 唤醒并交给 AI 自己判断是否接梗', () => withBridge(async ({ h, key, st, send }) => {
  await send({ userId: BOT_ID, sender: '烬羽', text: DUEL_RESULT });
  assert.match(String(st.pendingWakeReason || ''), /^botResult:duel@seq\d+$/);
  assert.ok(st.lastBotRiffWakeAt > 0, '应记录接梗唤醒时间');
  const prompt = h.buildWakePromptV2(key, st.pendingWakeReason);
  assert.match(prompt, /【场景接梗唤醒】/);
  assert.match(prompt, /先自己判断/);
  assert.match(prompt, /「烬羽」/);
  assert.match(prompt, /决斗/);
  assert.match(prompt, /胜利者/);
  assert.match(prompt, /不要 @ 机器人/);
  assert.match(prompt, /婚恋/);
  assert.doesNotMatch(prompt, /结婚对象/);
}));

await runCase('冷却内连续结果不重复唤醒', () => withBridge(async ({ st, send }) => {
  await send({ userId: BOT_ID, sender: '烬羽', text: DUEL_RESULT });
  const firstAt = st.lastBotRiffWakeAt;
  assert.ok(firstAt > 0);
  await send({
    userId: BOT_ID,
    sender: '烬羽',
    text: '🎲 幸运骰子投票结果\nA 掷出了 6\nB 掷出了 3\n🏆 A 以 6 票胜出！',
  });
  assert.equal(st.lastBotRiffWakeAt, firstAt, '冷却内不应再次记录接梗唤醒');
  assert.match(String(st.pendingWakeReason || ''), /^botResult:duel@/, '原有待唤醒原因应保持');
}));

await runCase('机器人发起/等待消息不触发', () => withBridge(async ({ st, send }) => {
  await send({
    userId: BOT_ID,
    sender: '烬羽',
    text: '⚔️ @In4Th3KiRu 发起了决斗!\n⏳ 等待应战者... (5 分钟)\n💬 输入 !决斗 接受挑战',
  });
  assert.equal(st.pendingWakeReason || null, null);
  assert.equal(st.lastBotRiffWakeAt || 0, 0);
}));

await runCase('没有配置白名单时，其他机器人/普通群友的结果场景也会进入判断', () => withBridge(async ({ st, send }) => {
  await send({ userId: 222, sender: '路人', text: DUEL_RESULT });
  assert.match(String(st.pendingWakeReason || ''), /^botResult:duel@seq\d+$/);
}, {}));

await runCase('识别新的游戏结算场景，不依赖烬羽', () => withBridge(async ({ st, send }) => {
  await send({ userId: 888888, sender: '别的机器人', text: '本局结果：A 获胜' });
  assert.match(String(st.pendingWakeReason || ''), /^botResult:game@seq\d+$/);
}, {}));

await runCase('配置白名单后只识别指定机器人，普通群友不触发', () => withBridge(async ({ st, send }) => {
  await send({ userId: 222, sender: '路人', text: DUEL_RESULT });
  assert.equal(st.pendingWakeReason || null, null);
  assert.equal(st.lastBotRiffWakeAt || 0, 0);
  await send({ userId: BOT_ID, sender: '烬羽', text: DUEL_RESULT });
  assert.match(String(st.pendingWakeReason || ''), /^botResult:duel@seq\d+$/);
}, { botIds: [String(BOT_ID)], botNames: ['烬羽'] }));

await runCase('婚恋/配对类结果永远不触发（含自定义规则）', () => withBridge(async ({ st, send }) => {
  await send({ userId: BOT_ID, sender: '烬羽', text: '💍 恭喜 @A 娶到了 @B！' });
  await send({ userId: BOT_ID, sender: '烬羽', text: '💍 结婚了！胜利者: @A' });
  assert.equal(st.pendingWakeReason || null, null);
  assert.equal(st.lastBotRiffWakeAt || 0, 0);
}, { extraPatterns: ['娶到了', '结婚'] }));

await runCase('舞伴/CP 类内容也不触发', () => withBridge(async ({ st, send }) => {
  await send({ userId: 888888, sender: '某个机器人', text: '本局结果：处cp成功' });
  assert.equal(st.pendingWakeReason || null, null);
  assert.equal(st.lastBotRiffWakeAt || 0, 0);
}));

await runCase('只配置名字时按群名片识别，自定义正则也会触发', () => withBridge(async ({ st, send }) => {
  await send({ userId: 888888, sender: '烬羽', text: '🔥 本轮禁用词汇为「但是」' });
  assert.match(String(st.pendingWakeReason || ''), /^botResult:custom@seq\d+$/);
}, { botIds: [], botNames: ['烬羽'], extraPatterns: ['禁用词汇为'] }));

await runCase('关闭开关后不触发', () => withBridge(async ({ st, send }) => {
  await send({ userId: BOT_ID, sender: '烬羽', text: DUEL_RESULT });
  assert.equal(st.pendingWakeReason || null, null);
  assert.equal(st.lastBotRiffWakeAt || 0, 0);
}, { enabled: false }));

await runCase('管理员私聊可模拟机器人结果触发接梗，提示词标明私聊测试', () => withBridge(async ({ h, key }) => {
  const ownerKey = 'private:123';
  const ownerState = h.getSocialV2State(ownerKey);
  ownerState.bootstrapSent = true;
  await h.handleIncoming('private', 123, {
    post_type: 'message',
    message_type: 'private',
    user_id: 123,
    self_id: 999,
    sender: { user_id: 123, nickname: '烬羽', card: '烬羽' },
    message_id: 7001,
    message: [{ type: 'text', data: { text: DUEL_RESULT } }],
    raw_message: DUEL_RESULT,
  }, h.cfg);
  assert.match(String(ownerState.pendingWakeReason || ''), /^botResult:duel@seq\d+$/);
  const prompt = h.buildWakePromptV2(ownerKey, ownerState.pendingWakeReason);
  assert.match(prompt, /【场景接梗唤醒】/);
  assert.match(prompt, /私聊/);
  assert.match(prompt, /模拟测试/);
  assert.ok(key);
}));

await runCase('管理员私聊「接梗测试 …」可强制触发，方便测试任意文本；敏感内容仍不触发', () => withBridge(async ({ h }) => {
  const ownerKey = 'private:123';
  await h.handleIncoming('private', 123, {
    post_type: 'message',
    message_type: 'private',
    user_id: 123,
    self_id: 999,
    sender: { user_id: 123, nickname: '测试', card: '测试' },
    message_id: 7002,
    message: [{ type: 'text', data: { text: '接梗测试 1' } }],
    raw_message: '接梗测试 1',
  }, h.cfg);
  const ownerState = h.getSocialV2State(ownerKey);
  assert.match(String(ownerState.pendingWakeReason || ''), /^botResult:custom@seq\d+$/);
  // 冷却清零后测敏感词强制触发也无效
  ownerState.lastBotRiffWakeAt = 0;
  ownerState.pendingWakeReason = null;
  await h.handleIncoming('private', 123, {
    post_type: 'message',
    message_type: 'private',
    user_id: 123,
    self_id: 999,
    sender: { user_id: 123, nickname: '测试', card: '测试' },
    message_id: 7003,
    message: [{ type: 'text', data: { text: '接梗测试 娶群友' } }],
    raw_message: '接梗测试 娶群友',
  }, h.cfg);
  assert.equal(ownerState.pendingWakeReason || null, null);
}));

console.log(`\n机器人结果接梗流程：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
