// 今日运势 / 抽签模块自检：确定性、跨用户/跨日分散、文案与命令解析。
//
// 运行：node scripts/test-fortune.mjs
import assert from 'node:assert/strict';
import {
  buildFortune,
  formatFortune,
  formatStick,
  parseFortuneCommand,
  todayKey,
} from '../src/fortune.js';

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

// ── 命令解析 ────────────────────────────────────────────────────────────────
check('!运势 识别为完整运势', () => {
  assert.deepEqual(parseFortuneCommand('!运势'), { kind: 'fortune' });
});

check('全角！与今日运势', () => {
  assert.deepEqual(parseFortuneCommand('！今日运势'), { kind: 'fortune' });
});

check('!抽签 / !求签 识别为抽签', () => {
  assert.deepEqual(parseFortuneCommand('!抽签'), { kind: 'stick' });
  assert.deepEqual(parseFortuneCommand('！求签'), { kind: 'stick' });
});

check('带多余内容不识别', () => {
  assert.equal(parseFortuneCommand('!运势 明天'), null);
  assert.equal(parseFortuneCommand('!抽签 一次'), null);
});

check('不带感叹号不识别', () => {
  assert.equal(parseFortuneCommand('运势'), null);
  assert.equal(parseFortuneCommand('我想抽签'), null);
});

check('点歌等其他命令不误判', () => {
  assert.equal(parseFortuneCommand('!点歌 晴天'), null);
});

// ── 北京时间日期 ────────────────────────────────────────────────────────────
check('todayKey 按北京时间跨日', () => {
  assert.equal(todayKey(new Date('2026-12-02T15:59:59Z')), '2026-12-02');
  assert.equal(todayKey(new Date('2026-12-02T16:00:00Z')), '2026-12-03');
  assert.equal(todayKey(new Date('2026-12-02T23:30:00+08:00')), '2026-12-02');
});

// ── 确定性与分散性 ──────────────────────────────────────────────────────────
const fixed = { userId: '100000001', dateKey: '2026-12-03' };
const fortune = buildFortune(fixed);

check('同一人同一天结果完全一致', () => {
  assert.deepEqual(buildFortune(fixed), fortune);
});

check('不同用户结果不同', () => {
  const other = buildFortune({ ...fixed, userId: '100000002' });
  assert.notDeepEqual(other, fortune);
});

check('不同日期结果不同', () => {
  const nextDay = buildFortune({ ...fixed, dateKey: '2026-12-04' });
  assert.notDeepEqual(nextDay, fortune);
});

check('空 userId 也能稳定生成', () => {
  const anonymous = buildFortune({ dateKey: '2026-12-03' });
  assert.equal(anonymous.userId, 'anonymous');
  assert.deepEqual(buildFortune({ dateKey: '2026-12-03' }), anonymous);
});

// ── 字段范围 ────────────────────────────────────────────────────────────────
check('分数是 0-100 的整数', () => {
  assert.ok(Number.isInteger(fortune.score));
  assert.ok(fortune.score >= 0 && fortune.score <= 100);
});

check('宜忌各两条且不重复', () => {
  assert.equal(fortune.good.length, 2);
  assert.equal(fortune.bad.length, 2);
  assert.equal(new Set(fortune.good).size, 2);
  assert.equal(new Set(fortune.bad).size, 2);
});

check('幸运数字 1-9', () => {
  assert.ok(Number.isInteger(fortune.number));
  assert.ok(fortune.number >= 1 && fortune.number <= 9);
});

check('签等与运势等级一致', () => {
  const expected = {
    great: '上上签',
    good: '上签',
    small: '中签',
    flat: '中签',
    low: '下签',
  };
  assert.equal(fortune.stick.label, expected[fortune.level.key]);
});

// ── 文案 ────────────────────────────────────────────────────────────────────
check('运势文案包含等级、宜忌、幸运项与今日签', () => {
  const text = formatFortune(fortune);
  assert.ok(text.includes('今日运势'));
  assert.ok(text.includes(`你今天的运势：${fortune.level.label}`));
  assert.ok(text.includes('宜：'));
  assert.ok(text.includes('忌：'));
  assert.ok(text.includes('幸运色：'));
  assert.ok(text.includes('幸运数字：'));
  assert.ok(text.includes('幸运歌：'));
  assert.ok(text.includes(`今日签：${fortune.stick.label}`));
  assert.ok(text.includes('仅供娱乐'));
  assert.ok(!text.includes('undefined'));
});

check('抽签文案包含签等、签诗与解签', () => {
  const text = formatStick(fortune);
  assert.ok(text.includes('今日抽签'));
  assert.ok(text.includes(`你抽到：${fortune.stick.label}`));
  assert.ok(text.includes(fortune.stick.poem));
  assert.ok(text.includes('解签：'));
  assert.ok(text.includes('仅供娱乐'));
  assert.ok(!text.includes('undefined'));
});

check('两种文案都控制在一屏内', () => {
  assert.ok(formatFortune(fortune).length < 700);
  assert.ok(formatStick(fortune).length < 700);
});

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
