// 群聊规则怪谈模块自检：命令解析、每条规则的判定、连发/过期、战报文案。
//
// 运行：node scripts/test-rule-rumor.mjs
import assert from 'node:assert/strict';
import {
  RULES,
  RULE_COMMAND_HELP,
  checkRuleMessage,
  createRuleRound,
  formatRuleStart,
  formatRuleStatus,
  parseRuleRumorCommand,
  pickRule,
  summarizeRuleRound,
} from '../src/rule-rumor.js';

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

function rule(id) {
  const found = RULES.find((item) => item.id === id);
  assert.ok(found, `规则 ${id} 应存在`);
  return found;
}

function roundFor(id, options = {}) {
  return createRuleRound({
    key: 'group:456',
    startedBy: '123',
    startedByName: '小明',
    rule: rule(id),
    now: 1_000,
    durationMs: 60_000,
    ...options,
  });
}

/** 固定用 2 秒后的时间检查，避免用例依赖真实时钟而撞上过期。 */
function checkMsg(r, args = {}) {
  return checkRuleMessage(r, { now: 2_000, ...args });
}

// ── 命令解析 ────────────────────────────────────────────────────────────────
check('!怪谈 开始', () => {
  assert.deepEqual(parseRuleRumorCommand('!怪谈'), { action: 'start' });
  assert.deepEqual(parseRuleRumorCommand('！怪谈 开始'), { action: 'start' });
});

check('!怪谈 状态', () => {
  assert.deepEqual(parseRuleRumorCommand('!怪谈 状态'), { action: 'status' });
  assert.deepEqual(parseRuleRumorCommand('！怪谈 进度'), { action: 'status' });
});

check('!怪谈 结束', () => {
  assert.deepEqual(parseRuleRumorCommand('!怪谈 结束'), { action: 'stop' });
  assert.deepEqual(parseRuleRumorCommand('！怪谈 收场'), { action: 'stop' });
});

check('未知参数回帮助', () => {
  assert.deepEqual(parseRuleRumorCommand('!怪谈 随便'), { action: 'help' });
});

check('其他命令不误判', () => {
  assert.equal(parseRuleRumorCommand('!怪谈机 你好'), null);
  assert.equal(parseRuleRumorCommand('!运势'), null);
  assert.equal(parseRuleRumorCommand('怪谈'), null);
});

// ── 抽规则 ──────────────────────────────────────────────────────────────────
check('pickRule 按随机数取规则', () => {
  assert.equal(pickRule(() => 0).id, RULES[0].id);
  assert.equal(pickRule(() => 0.999).id, RULES[RULES.length - 1].id);
});

// ── 单条规则判定 ────────────────────────────────────────────────────────────
check('不能发句号', () => {
  assert.equal(rule('no-period').test('你好。'), true);
  assert.equal(rule('no-period').test('你好'), false);
});

check('必须带喵', () => {
  assert.equal(rule('must-meow').test('你好'), true);
  assert.equal(rule('must-meow').test('你好喵'), false);
});

check('不能发问号', () => {
  assert.equal(rule('no-question').test('你好？'), true);
  assert.equal(rule('no-question').test('你好?'), true);
  assert.equal(rule('no-question').test('你好'), false);
});

check('不能连续发两条', () => {
  const r = roundFor('no-double');
  assert.equal(checkMsg(r, { userId: '1', text: '第一条', displayName: '甲' }).violation, false);
  assert.equal(checkMsg(r, { userId: '1', text: '第二条', displayName: '甲' }).violation, true);
  assert.equal(checkMsg(r, { userId: '2', text: '插一句', displayName: '乙' }).violation, false);
  assert.equal(checkMsg(r, { userId: '1', text: '再说一句', displayName: '甲' }).violation, false);
});

check('至少五个字', () => {
  assert.equal(rule('min-length').test('好'), true);
  assert.equal(rule('min-length').test('你 好 呀'), true);
  assert.equal(rule('min-length').test('你好呀朋友'), false);
});

check('必须带 emoji', () => {
  assert.equal(rule('must-emoji').test('你好'), true);
  assert.equal(rule('must-emoji').test('你好😀'), false);
  assert.equal(rule('must-emoji').test('你好[表情]'), false);
});

check('不能哈哈', () => {
  assert.equal(rule('no-laugh').test('哈哈'), true);
  assert.equal(rule('no-laugh').test('草'), true);
  assert.equal(rule('no-laugh').test('你好'), false);
});

check('感叹号结尾', () => {
  assert.equal(rule('must-exclaim').test('你好'), true);
  assert.equal(rule('must-exclaim').test('你好！'), false);
  assert.equal(rule('must-exclaim').test('你好!'), false);
});

check('不能艾特人', () => {
  assert.equal(rule('no-at').test('@小明 你好'), true);
  assert.equal(rule('no-at').test('小明你好'), false);
});

check('不能带标点', () => {
  assert.equal(rule('no-punctuation').test('你好，'), true);
  assert.equal(rule('no-punctuation').test('你好'), false);
});

// ── 统计与过期 ──────────────────────────────────────────────────────────────
check('命令不参与统计', () => {
  const r = roundFor('no-period');
  const result = checkMsg(r, { userId: '1', text: '!点歌 晴天' });
  assert.equal(result.skipped, true);
  assert.equal(r.messages, 0);
  assert.equal(r.stats.size, 0);
});

check('空消息不参与统计', () => {
  const r = roundFor('no-period');
  const result = checkMsg(r, { userId: '1', text: '   ' });
  assert.equal(result.skipped, true);
  assert.equal(r.messages, 0);
});

check('到点返回 expired', () => {
  const r = roundFor('no-period');
  const result = checkMsg(r, { userId: '1', text: '你好。', now: r.endsAt });
  assert.equal(result.expired, true);
  assert.equal(r.messages, 0);
});

check('统计每位参与者的消息与违规', () => {
  const r = roundFor('no-period');
  checkMsg(r, { userId: '1', text: '你好。', displayName: '小明' });
  checkMsg(r, { userId: '1', text: '在吗', displayName: '小明' });
  checkMsg(r, { userId: '2', text: '你好', displayName: '小红' });
  assert.equal(r.messages, 3);
  assert.equal(r.stats.get('1').messages, 2);
  assert.equal(r.stats.get('1').violations, 1);
  assert.equal(r.stats.get('2').violations, 0);
});

// ── 战报 ────────────────────────────────────────────────────────────────────
check('战报包含规则、参与人数、违规最多和零违规', () => {
  const r = roundFor('no-period');
  checkMsg(r, { userId: '1', text: '你好。', displayName: '小明' });
  checkMsg(r, { userId: '2', text: '你好', displayName: '小红' });
  const text = summarizeRuleRound(r);
  assert.ok(text.includes('规则怪谈 · 结算'));
  assert.ok(text.includes('不能发句号'));
  assert.ok(text.includes('参与：2 人'));
  assert.ok(text.includes('违规总数：1 次'));
  assert.ok(text.includes('小明（1 次）'));
  assert.ok(text.includes('冠军：小明'));
  assert.ok(text.includes('零违规：小红'));
});

check('无人违规时战报不硬造冠军', () => {
  const r = roundFor('no-period');
  checkMsg(r, { userId: '1', text: '你好', displayName: '小明' });
  const text = summarizeRuleRound(r);
  assert.ok(text.includes('全员零违规'));
  assert.ok(!text.includes('冠军：'));
});

check('没人说话也能结算', () => {
  const text = summarizeRuleRound(roundFor('no-period'));
  assert.ok(text.includes('这轮没人说话'));
});

check('开局文案含规则与时长', () => {
  const text = formatRuleStart(roundFor('no-period', { durationMs: 10 * 60 * 1000 }));
  assert.ok(text.includes('群聊规则怪谈开始'));
  assert.ok(text.includes('不能发句号'));
  assert.ok(text.includes('持续：10 分钟'));
  assert.ok(text.includes('!怪谈 结束'));
});

check('状态文案含剩余时间和当前违规', () => {
  const r = roundFor('no-period', { now: 1_000, durationMs: 60_000 });
  checkMsg(r, { userId: '1', text: '你好。', displayName: '小明', now: 11_000 });
  const text = formatRuleStatus(r, 31_000);
  assert.ok(text.includes('规则怪谈进行中'));
  assert.ok(text.includes('剩余：0 分 30 秒'));
  assert.ok(text.includes('当前违规：小明（1 次）'));
});

check('帮助文案含三个命令', () => {
  assert.ok(RULE_COMMAND_HELP.includes('!怪谈 ——'));
  assert.ok(RULE_COMMAND_HELP.includes('!怪谈 状态'));
  assert.ok(RULE_COMMAND_HELP.includes('!怪谈 结束'));
});

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
