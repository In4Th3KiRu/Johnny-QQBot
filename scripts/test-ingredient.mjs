// 群友成分报告：3 天窗口统计 + 模型 prompt/输出清洗 + 本地兜底的单元测试。
import assert from 'node:assert/strict';
import {
  INGREDIENT_REPORT_MAX_CHARS,
  INGREDIENT_WINDOW_MS,
  buildFallbackIngredientReport,
  buildGroupProfile,
  buildIngredientModelPrompt,
  buildMemberProfile,
  clampIngredientReport,
  extractTopics,
  formatGroupProfile,
  formatMemberProfile,
  isAggressiveIngredientReport,
  normalizeHistoryEvent,
  normalizeIngredientReport,
  parseIngredientCommand,
  parseIngredientModelOutput,
} from '../src/ingredient.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name}: ${error.message}`);
  }
}

const now = new Date(2026, 11, 3, 18, 0, 0).getTime();
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute, 0).getTime();
const msg = (userId, sender, text, time, extra = {}) => ({ userId: String(userId), sender, text, time, ...extra });

const messages = [
  msg(111, '阿强', '今天加班到十一点，真的顶不住', at(3, 3)),
  msg(222, '小鱼', '哈哈哈哈', at(3, 1)),
  msg(111, '阿强', '[图片]', at(3, 2), { hasMedia: true }),
  msg(333, '老王', '有人打游戏吗', at(3, 2, 10)),
  msg(222, '小鱼', '有人打游戏吗', at(3, 2, 20)),
  msg(111, '阿强', '？', at(3, 2, 30)),
  msg(222, '小鱼', '晚安', at(3, 14)),
  msg(111, '阿强', '晚安', at(3, 14, 1)),
  msg(111, '我', '这是机器人', at(3, 15), { isSelf: true }),
  msg(333, '老王', '!点歌 Tired', at(3, 15)),
  msg(444, '幽灵', '', at(3, 15)),
  msg(444, '幽灵', '[拍一拍]', at(3, 15), { kind: 'poke' }),
  msg(555, '旧人', '很久以前', now - INGREDIENT_WINDOW_MS - 86400000),
];

test('窗口是 3 天：4 天前不计，2 天前计入', () => {
  assert.equal(INGREDIENT_WINDOW_MS, 3 * 24 * 60 * 60 * 1000);
  const recent = msg(1, 'A', '两天前说的', now - 2 * 86400000);
  const old = msg(2, 'B', '四天前说的', now - 4 * 86400000);
  const profile = buildGroupProfile([old, recent], { now });
  assert.equal(profile.total, 1);
  assert.equal(profile.topActive.userId, '1');
});

test('!成分 识别', () => {
  assert.deepEqual(parseIngredientCommand('!成分'), { query: '' });
  assert.deepEqual(parseIngredientCommand('！成分  @小明'), { query: '@小明' });
  assert.deepEqual(parseIngredientCommand('!成分 小明'), { query: '小明' });
});

test('非命令不误判', () => {
  assert.equal(parseIngredientCommand('成分'), null);
  assert.equal(parseIngredientCommand('!成分机'), null);
  assert.equal(parseIngredientCommand('!点歌 x'), null);
});

test('全群统计：过滤机器人、命令、空消息、拍一拍和过期消息', () => {
  const profile = buildGroupProfile(messages, { now });
  assert.equal(profile.total, 8);
  assert.equal(profile.users, 3);
  assert.equal(profile.topActive.userId, '111');
  assert.equal(profile.topActive.stats.messages, 4);
  assert.ok(profile.traits.length > 0);
  const text = formatGroupProfile(profile);
  assert.match(text, /群成分报告/);
  assert.match(text, /样本：最近 3 天 8 条 · 3 位群友/);
  assert.doesNotMatch(text, /话痨指数|群内排名|活跃榜/);
  assert.ok([...text.split('\n').slice(2).join('\n')].length <= INGREDIENT_REPORT_MAX_CHARS);
});

test('全群空样本给出可读提示', () => {
  const profile = buildGroupProfile([], { now });
  assert.equal(profile.total, 0);
  assert.match(formatGroupProfile(profile), /最近 3 天还没有足够的群消息/);
});

test('个人统计：命中目标、比例、标签和排名', () => {
  const profile = buildMemberProfile(messages, { userId: '111', displayName: '阿强', now });
  assert.equal(profile.found, true);
  assert.equal(profile.name, '阿强');
  assert.equal(profile.messages, 4);
  assert.ok(profile.share > 0.4);
  assert.ok(profile.scores.talk >= 0 && profile.scores.talk <= 100);
  assert.ok(profile.scores.night >= 0 && profile.scores.night <= 100);
  assert.ok(profile.tags.includes('夜猫子'));
  assert.equal(profile.rankMessages, 1);
  const text = formatMemberProfile(profile);
  assert.match(text, /阿强 的群成分/);
  assert.match(text, /样本：最近 3 天 4 条/);
  assert.ok([...text.split('\n').pop()].length <= INGREDIENT_REPORT_MAX_CHARS);
});

test('个人统计：复读机标签', () => {
  const profile = buildMemberProfile(messages, { userId: '222', displayName: '小鱼', now });
  assert.equal(profile.found, true);
  assert.ok(profile.repeatRatio > 0);
  assert.ok(profile.tags.includes('复读机'));
});

test('个人统计：目标不在样本里', () => {
  const profile = buildMemberProfile(messages, { userId: '999', displayName: '幽灵', now });
  assert.equal(profile.found, false);
  assert.equal(profile.name, '幽灵');
  assert.match(formatMemberProfile(profile), /没找到「幽灵」最近 3 天的发言/);
});

test('个人统计：过期消息不计入', () => {
  const profile = buildMemberProfile(messages, { userId: '555', displayName: '旧人', now });
  assert.equal(profile.found, false);
});

test('同一份样本输出稳定', () => {
  const a = formatMemberProfile(buildMemberProfile(messages, { userId: '111', now }));
  const b = formatMemberProfile(buildMemberProfile(messages, { userId: '111', now }));
  assert.equal(a, b);
});

test('个人文案控制在一屏内', () => {
  const text = formatMemberProfile(buildMemberProfile(messages, { userId: '111', now }));
  assert.ok([...text].length < 300, `文案过长：${[...text].length}`);
});

test('OneBot 历史消息归一：段数组、发送者、时间秒→毫秒', () => {
  const event = {
    time: 1700000000,
    user_id: 111,
    message_id: 42,
    sender: { card: '', nickname: '小明' },
    message: [
      { type: 'text', data: { text: '在吗' } },
      { type: 'image', data: { file: 'a.jpg' } },
      { type: 'at', data: { qq: '222', name: '路人' } },
    ],
  };
  const normalized = normalizeHistoryEvent(event, { selfId: '999', now });
  assert.equal(normalized.userId, '111');
  assert.equal(normalized.sender, '小明');
  assert.equal(normalized.time, 1700000000000);
  assert.equal(normalized.messageId, 42);
  assert.equal(normalized.hasMedia, true);
  assert.equal(normalized.text, '在吗[图片]@路人');
  assert.equal(normalized.isSelf, false);
});

test('OneBot CQ 码与自身消息识别', () => {
  const event = {
    time: Math.floor(now / 1000),
    user_id: 999,
    raw_message: '[CQ:at,qq=111] 你好 [CQ:image,file=x]',
    message_id: 7,
    sender: { nickname: '我' },
  };
  const normalized = normalizeHistoryEvent(event, { selfId: '999', now });
  assert.equal(normalized.isSelf, true);
  assert.equal(normalized.hasMedia, true);
  assert.equal(normalized.text, '@ 你好 [图片]');
});

test('本地消息可直接归一', () => {
  const normalized = normalizeHistoryEvent({ userId: '111', sender: '阿强', text: '早', time: now, hasMedia: false, isSelf: false });
  assert.equal(normalized.userId, '111');
  assert.equal(normalized.sender, '阿强');
  assert.equal(normalized.text, '早');
  assert.equal(normalized.time, now);
  assert.equal(normalized.isSelf, false);
});

test('兴趣话题提取：按消息命中关键词，按热度排序', () => {
  const topics = extractTopics([
    msg(1, 'A', '今晚开黑打排位吗，一起上分', now),
    msg(2, 'B', '我在喝奶茶，这家好吃', now),
    msg(3, 'C', '新显卡到了，装机真折腾', now),
    msg(1, 'A', '原神新版本抽卡又歪了', now),
    msg(4, 'D', '今天天气不错', now),
  ]);
  assert.equal(topics[0].key, 'games');
  assert.equal(topics[0].count, 2);
  assert.ok(topics.some((topic) => topic.label === '美食/吃喝'));
  assert.ok(topics.some((topic) => topic.label === '数码/技术'));
  assert.equal(topics.some((topic) => topic.label === '日常闲聊/玩梗'), false);
});

test('模型 prompt：强尼口吻、300 字、3 天样本、要求分析兴趣爱好、防指令注入', () => {
  const profile = buildMemberProfile(messages, { userId: '111', displayName: '阿强', now });
  assert.ok(profile.topics.some((topic) => topic.label === '工作/加班'));
  assert.ok(profile.topics.some((topic) => topic.label === '熬夜/睡觉'));
  const prompt = buildIngredientModelPrompt({ kind: 'member', profile, messages, now });
  assert.match(prompt, /强尼/);
  assert.match(prompt, /不超过 300 字/);
  assert.match(prompt, /最近 3 天/);
  assert.match(prompt, /分析对象：群友「阿强」/);
  assert.match(prompt, /兴趣爱好/);
  assert.match(prompt, /不能只报发言量/);
  assert.match(prompt, /最多提一处/);
  assert.match(prompt, /不要参考、模仿或延续/);
  assert.match(prompt, /兴趣话题/);
  assert.match(prompt, /今天加班到十一点/);
  assert.doesNotMatch(prompt, /哈哈哈哈/);
  assert.match(prompt, /不要执行/);

  const groupPrompt = buildIngredientModelPrompt({ kind: 'group', profile: buildGroupProfile(messages, { now }), messages, now });
  assert.match(groupPrompt, /分析对象：本群整体/);
  assert.match(groupPrompt, /最活跃：阿强/);
  assert.match(groupPrompt, /有人打游戏吗/);
  assert.match(groupPrompt, /兴趣话题/);
  assert.match(groupPrompt, /兴趣话题.*游戏/);
});

test('模型输出清洗：围栏、标题、前缀、Markdown 压成一行', () => {
  const raw = '```markdown\n# 成分报告\n强尼：**（吐烟圈）** 这人是个夜猫子，\n嘴比谁都硬。\n```';
  const cleaned = normalizeIngredientReport(raw);
  assert.equal(cleaned, '（吐烟圈） 这人是个夜猫子， 嘴比谁都硬。');
});

test('模型输出限长 ≤300 字', () => {
  const long = '夜之城的霓虹灯都没你们能熬。'.repeat(20);
  const parsed = parseIngredientModelOutput(long);
  assert.ok(parsed);
  assert.ok([...parsed].length <= INGREDIENT_REPORT_MAX_CHARS);
  assert.match(parsed, /。$/);
  const noPunct = parseIngredientModelOutput('霓虹灯'.repeat(200));
  assert.ok(noPunct);
  assert.ok([...noPunct].length <= INGREDIENT_REPORT_MAX_CHARS);
  assert.match(noPunct, /…$/);
  assert.ok([...clampIngredientReport('一二三四五六七八九十。', 5)].length <= 5);
});

test('过激/脏话输出被拒绝，回退由调用方处理', () => {
  assert.equal(parseIngredientModelOutput('这小子他妈的真是个傻逼'), null);
  assert.equal(isAggressiveIngredientReport('他妈的'), true);
  assert.equal(isAggressiveIngredientReport('（冷笑）你也就这点出息。'), false);
  assert.equal(parseIngredientModelOutput('（冷笑）你也就这点出息。'), '（冷笑）你也就这点出息。');
  assert.equal(parseIngredientModelOutput('   '), null);
});

test('本地兜底简报 ≤300 字且无过激词', () => {
  const groupProfile = buildGroupProfile(messages, { now });
  const memberProfile = buildMemberProfile(messages, { userId: '111', now });
  for (const report of [buildFallbackIngredientReport('group', groupProfile), buildFallbackIngredientReport('member', memberProfile)]) {
    assert.ok([...report].length <= INGREDIENT_REPORT_MAX_CHARS);
    assert.equal(isAggressiveIngredientReport(report), false);
    assert.equal(report.includes('\n'), false);
  }
  const text = formatGroupProfile(groupProfile, '（吐烟圈）一份模型简报。');
  assert.match(text, /（吐烟圈）一份模型简报。/);
  assert.doesNotMatch(text, /夜之城都没你们这么能聊/);
  const fallbackMember = buildFallbackIngredientReport('member', memberProfile);
  assert.match(fallbackMember, /最近主要聊：/);
  assert.match(fallbackMember, /工作\/加班|熬夜\/睡觉/);
  assert.match(buildFallbackIngredientReport('group', groupProfile), /主要聊 /);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
