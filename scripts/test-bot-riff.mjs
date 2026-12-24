// 机器人结果「接梗」识别模块自检。只做纯文本/配置单测，不连接 QQ 或 DSH。
//
// 运行：node scripts/test-bot-riff.mjs
import assert from 'node:assert/strict';
import {
  BOT_RIFF_KINDS,
  botRiffKindLabel,
  classifyBotRiffResult,
  isBotRiffSender,
  normalizeBotRiffConfig,
} from '../src/bot-riff.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name} — ${error?.message ?? error}`);
  }
}

check('默认配置关闭且冷却 60s', () => {
  const cfg = normalizeBotRiffConfig(undefined);
  assert.equal(cfg.enabled, false);
  assert.deepEqual(cfg.botIds, []);
  assert.deepEqual(cfg.botNames, []);
  assert.equal(cfg.cooldownMs, 60000);
  assert.deepEqual(cfg.blockedPatterns, []);
});

check('归一化：去掉 @、只留数字 id、去重、冷却夹紧', () => {
  const cfg = normalizeBotRiffConfig({
    enabled: true,
    botIds: ['@758404916', 758404916, 'abc', ' 123 '],
    botNames: ['烬羽', ' 烬羽 ', '', '烬羽', 123],
    cooldownMs: 999999999,
    extraPatterns: ['禁用词汇为'],
    blockedPatterns: ['刷屏'],
  });
  assert.equal(cfg.enabled, true);
  assert.deepEqual(cfg.botIds, ['758404916', '123']);
  assert.deepEqual(cfg.botNames, ['烬羽', '123']);
  assert.equal(cfg.cooldownMs, 3600000);
  assert.deepEqual(cfg.extraPatterns, ['禁用词汇为']);
  assert.deepEqual(cfg.blockedPatterns, ['刷屏']);
});

check('未配置白名单时默认允许任何发送者（按场景识别，不绑定烬羽）', () => {
  const cfg = { enabled: true };
  assert.equal(isBotRiffSender(cfg, '随便一个机器人', 123456), true);
  assert.equal(isBotRiffSender(cfg, '路人', 222), true);
  assert.equal(isBotRiffSender(cfg, '', null), true);
});

check('配置白名单后按 QQ 号识别机器人', () => {
  const cfg = { botIds: ['758404916'], botNames: [], enabled: true };
  assert.equal(isBotRiffSender(cfg, '随便什么名片', 758404916), true);
  assert.equal(isBotRiffSender(cfg, '随便什么名片', '758404916'), true);
  assert.equal(isBotRiffSender(cfg, '路人', 222), false);
});

check('配置白名单后按群名片/昵称识别机器人', () => {
  const cfg = { botIds: [], botNames: ['烬羽'], enabled: true };
  assert.equal(isBotRiffSender(cfg, '烬羽', 758404916), true);
  assert.equal(isBotRiffSender(cfg, ' 烬羽 ', 758404916), true);
  assert.equal(isBotRiffSender(cfg, '烬羽的跟班', 758404916), false);
});

check('识别决斗结果，不把发起/等待当结果', () => {
  const result = '⚔️ 决斗开始!\n⚡ @A VS @B\n🔫 @B 率先拔枪扣动了扳机!\n🪵 @A 中弹倒地了!\n🏆 胜利者: @B\n🪵 失败者: @A (禁言 1 分钟)';
  assert.equal(classifyBotRiffResult(result), 'duel');
  assert.equal(classifyBotRiffResult('⚔️ @A 发起了决斗!\n⏳ 等待应战者... (5 分钟)\n💬 输入 !决斗 接受挑战'), null);
  assert.equal(classifyBotRiffResult('决斗平局！'), 'duel');
});

check('识别骰子投票结果，不把候选列表当结果', () => {
  assert.equal(classifyBotRiffResult('🎲 幸运骰子投票结果\nA 掷出了 6\nB 掷出了 3\n🏆 A 以 6 票胜出！'), 'dice');
  assert.equal(classifyBotRiffResult('🎲 幸运骰子投票\n[1] A\n[2] B\n输入 !投 编号'), null);
});

check('识别通用游戏结算结果', () => {
  assert.equal(classifyBotRiffResult('本局结果：A 获胜'), 'game');
  assert.equal(classifyBotRiffResult('🎮 游戏结算\n胜者：B'), 'game');
});

check('婚恋/配对类敏感结果一律不触发，自定义规则也不行', () => {
  assert.equal(classifyBotRiffResult('💍 恭喜 @A 娶到了 @B！'), null);
  assert.equal(classifyBotRiffResult('💍 @A 嫁给了 @B！'), null);
  assert.equal(classifyBotRiffResult('💍 结婚了！胜利者: @A'), null);
  assert.equal(classifyBotRiffResult('💍 恭喜 @A 娶到了 @B！', ['娶到了']), null);
  assert.equal(classifyBotRiffResult('本局结果：处cp成功'), null);
});

check('空消息/无关消息/状态查询不触发', () => {
  assert.equal(classifyBotRiffResult(''), null);
  assert.equal(classifyBotRiffResult('今天群里好安静'), null);
  assert.equal(classifyBotRiffResult('服务器状态查询 在线 12:00'), null);
});

check('自定义正则追加识别，坏正则忽略', () => {
  assert.equal(classifyBotRiffResult('🔥 本轮禁用词汇为「但是」', ['禁用词汇为']), 'custom');
  assert.equal(classifyBotRiffResult('🔥 本轮禁用词汇为「但是」', ['[bad', '禁用词汇为']), 'custom');
  assert.equal(classifyBotRiffResult('普通消息', ['[bad']), null);
  assert.equal(classifyBotRiffResult('🔥 本轮禁用词汇为「但是」', ['禁用词汇为'], ['禁用词汇']), null);
});

check('结果类型中文标签', () => {
  assert.equal(BOT_RIFF_KINDS.duel, '决斗');
  assert.equal(botRiffKindLabel('duel'), '决斗');
  assert.equal(botRiffKindLabel('dice'), '幸运骰子投票');
  assert.equal(botRiffKindLabel('game'), '游戏结算');
  assert.equal(BOT_RIFF_KINDS.marry, undefined);
  assert.equal(botRiffKindLabel('marry'), '互动游戏');
  assert.equal(botRiffKindLabel('custom'), '互动游戏');
  assert.equal(botRiffKindLabel('nope'), '互动游戏');
});

console.log(`\n机器人结果接梗自检：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
