// 战术补充卡（src/role-supplement.js）的离线单测。
// 覆盖三件事：检测的阈值分级与"只对针对自己的话生效"、人工开关的优先级、
// 注入文本的形态与截断；顺带保证 roles/supplements/ 下的真卡能被读出来。
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  DEFAULT_MAX_INJECT_CHARS,
  composeSupplementBlock,
  loadSupplementCards,
  resolveSupplement,
  scoreMessage,
  scoreMessages
} from '../src/role-supplement.js';

const NOW = 1_793_600_000_000;
const MIN = 60 * 1000;

const msg = (text, { minutesAgo = 1, sender = 'TestTroll', ...rest } = {}) => ({
  text,
  sender,
  time: NOW - minutesAgo * MIN,
  ...rest
});

test('冲着自己来的脏话加权，骂群友的不加权', () => {
  const towardMe = scoreMessage(msg('强尼你就是个傻逼'));
  const towardOther = scoreMessage(msg('你就是个傻逼', { sender: '路人' }));
  assert.equal(towardMe.directed, true);
  assert.equal(towardOther.directed, false);
  assert.ok(towardMe.points > towardOther.points);
});

test('引用自己（quoteTargetIsSelf）也算冲着自己来', () => {
  const scored = scoreMessage({ text: '这傻逼ai', quoteTargetIsSelf: true, time: NOW });
  assert.equal(scored.directed, true);
  assert.ok(scored.points >= 6);
});

test('平静的群聊判 off，单句轻度挑衅不够热', () => {
  const calm = scoreMessages([msg('今天吃什么'), msg('随便，你定', { sender: '路人' })], { now: NOW });
  assert.equal(calm.tier, 'off');
  const mild = scoreMessages([msg('强尼你滚')], { now: NOW });
  assert.equal(mild.tier, 'off');
});

test('冲自己来的连喷判 hot，攻击者归到分最高的人', () => {
  const messages = [
    msg('强尼你就是没钱的穷鬼，社会的蛀虫', { minutesAgo: 6 }),
    msg('这傻逼ai被我骂的不敢回我了', { minutesAgo: 4 }),
    msg('强尼，pussy！', { minutesAgo: 2 }),
    msg('别理他', { minutesAgo: 1, sender: '路人' })
  ];
  const result = scoreMessages(messages, { now: NOW });
  assert.equal(result.tier, 'hot');
  assert.equal(result.aggressor, 'TestTroll');
  assert.ok(result.directed >= 3);
  assert.ok(result.hits.some((hit) => hit.word === '傻逼'));
});

test('群友互骂（没人冲着自己）不触发，哪怕分很高', () => {
  const messages = [
    msg('你就是个傻逼垃圾废物', { sender: 'A' }),
    msg('闭嘴吧穷鬼蛀虫', { minutesAgo: 2, sender: 'B' })
  ];
  const result = scoreMessages(messages, { now: NOW });
  assert.equal(result.directed, 0);
  assert.equal(result.tier, 'off');
});

test('窗口外的旧账不算，机器人自己说的话也不算', () => {
  const messages = [
    msg('傻逼一个', { minutesAgo: 40 }),
    msg('你是傻逼', { minutesAgo: 1, isSelf: true })
  ];
  const result = scoreMessages(messages, { now: NOW });
  assert.equal(result.counted, 0);
  assert.equal(result.tier, 'off');
});

test('人工开关优先于自动判定', () => {
  const calm = [msg('今天天气不错')];
  const angry = [msg('傻逼ai，滚'), msg('pussy', { minutesAgo: 2 })];
  assert.equal(resolveSupplement({ messages: calm, cards: [], now: NOW }).tier, 'off');
  assert.equal(resolveSupplement({ messages: calm, cards: [], forced: 'on', now: NOW }).tier, 'hot');
  assert.equal(resolveSupplement({ messages: angry, cards: [], forced: 'off', now: NOW }).tier, 'off');
  assert.equal(resolveSupplement({ messages: angry, cards: [], now: NOW }).tier, 'hot');
});

test('关闭开关后，连人工强制也不再挂卡', () => {
  const angry = [msg('傻逼ai，滚')];
  const off = resolveSupplement({ messages: angry, cards: [], cfg: { enabled: false }, forced: 'on', now: NOW });
  assert.equal(off.tier, 'off');
  assert.equal(off.text, '');
  const autoOff = resolveSupplement({ messages: angry, cards: [], cfg: { autoActivate: false }, now: NOW });
  assert.equal(autoOff.tier, 'off');
});

test('hot 文本带触发理由和结束标记，warm 只有三行提醒', () => {
  const result = scoreMessages([msg('傻逼ai，滚'), msg('pussy', { minutesAgo: 2 })], { now: NOW });
  const hot = composeSupplementBlock({ tier: 'hot', result, cards: [{ name: '对线', text: '正文' }], now: NOW });
  assert.match(hot, /【战术补充卡｜已激活（hot）】/);
  assert.match(hot, /触发：TestTroll/);
  assert.match(hot, /《对线》/);
  assert.match(hot, /【补充卡结束】$/);

  const warm = composeSupplementBlock({ tier: 'warm', result, cards: [{ name: '对线', text: '正文' }], now: NOW });
  assert.match(warm, /【战术提示｜有人在拱火】/);
  assert.doesNotMatch(warm, /《对线》/);
  assert.equal(composeSupplementBlock({ tier: 'off', result, cards: [], now: NOW }), '');
});

test('停火够久就把卡收回去：hot 降 warm，再久直接 off', () => {
  const burst = (minutesAgo) => [
    msg('强尼你这傻逼', { minutesAgo: minutesAgo + 2 }),
    msg('pussy！强尼', { minutesAgo })
  ];
  // 刚骂完：hot
  assert.equal(scoreMessages(burst(1), { now: NOW }).tier, 'hot');
  // 骂完 7 分钟没人再提：降到 warm（还在 15 分钟累计窗口里）
  assert.equal(scoreMessages(burst(7), { now: NOW }).tier, 'warm');
  // 骂完 13 分钟：连 warm 也收回
  assert.equal(scoreMessages(burst(13), { now: NOW }).tier, 'off');
  // 冷却可以调：把 hotIdleMs 放宽后，7 分钟前的那波仍然算 hot
  assert.equal(scoreMessages(burst(7), { now: NOW, hotIdleMs: 10 * MIN }).tier, 'hot');
});

test('注入文本按 maxInjectChars 截断，不会顶穿人格卡预算', () => {
  const result = scoreMessages([msg('傻逼ai')], { now: NOW });
  const text = composeSupplementBlock({
    tier: 'hot',
    result,
    cards: [{ name: '对线', text: '句子。'.repeat(2000) }],
    maxChars: 300,
    now: NOW
  });
  assert.ok(text.length <= 300, `实际 ${text.length}`);
  assert.match(text, /补充卡已截断/);
  assert.ok(DEFAULT_MAX_INJECT_CHARS >= 1000);
});

test('真实补充卡存在且不含一代指令（避免被行级过滤吃掉）', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'roles', 'supplements');
  const cards = loadSupplementCards(dir, 'v2');
  assert.ok(cards.length >= 1, 'roles/supplements/ 下至少要有一张卡');
  const duel = cards.find((card) => card.name === '对线');
  assert.ok(duel, '缺少《对线》补充卡');
  assert.ok(duel.chars > 600, `《对线》太短：${duel.chars}`);
  assert.doesNotMatch(duel.text, /\[SILENT\]|空格分隔|按空格/);
});
