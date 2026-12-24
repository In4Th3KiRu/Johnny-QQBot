// 本群热搜：分词候选、过滤、排序、空结果、日期与 22:00 排程。
import assert from 'node:assert/strict';
import {
  buildHotSearch,
  buildHotSearchWithModel,
  cleanMessageText,
  formatHotSearch,
  formatHotSearchDate,
  nextDailyRunAt,
  parseHotSearchModelOutput,
  parseHotSearchCommand,
} from '../src/hot-search.js';

const now = Date.parse('2026-12-03T21:00:00+08:00');
const msg = (userId, text, time = now - 3600000, extra = {}) => ({
  userId: String(userId), sender: `用户${userId}`, text, time, ...extra,
});

const messages = [
  msg(1, '今天吃火锅了吗', now - 3600000),
  msg(2, '火锅真的好吃', now - 7200000),
  msg(3, '火锅', now - 10800000),
  msg(4, '!热搜', now - 60000),
  msg(5, '火锅', now - 48 * 3600000),
  msg(6, '火锅', now - 3600000, { isSelf: true }),
  msg(7, '火锅', now - 3600000, { kind: 'poke' }),
];

const result = buildHotSearch(messages, { now });
assert.ok(result.items.length > 0, '应产出热搜条目');
assert.ok(result.items.some((item) => item.phrase.includes('火锅')), '火锅应上榜');
assert.match(formatHotSearch(result), /🔥 本群热搜/);
assert.match(formatHotSearch(result), /#.*火锅.*#/);
assert.equal(result.items.length <= 5, true, '最多 5 条');

const empty = buildHotSearch([msg(1, '今天', now), msg(2, '好的', now)], { now });
assert.equal(empty.items.length, 0);
assert.match(formatHotSearch(empty), /今日暂无热搜/);

// ── 回归：@提名不能变成热搜词 ────────────────────────────────────────────────
// 2026-12-03 的实际事故：群友每条消息都以「@强尼手银（有问题找In4） …」开头，
// 旧版把 @ 前缀留在文本里，再对相邻分词做 1~3 词滑窗拼接，于是切出
// 尼手银 / 强尼手 / 银有问题 / 有问题找 五条碎片，一句话占满整版热搜。
const mentionMessages = [
  msg(11, '@强尼手银（有问题找In4） 帮我问一下明天几点开', now - 600000),
  msg(12, '@强尼手银（有问题找In4） 帮我问一下明天几点开', now - 700000),
  msg(13, '[引用 强尼手银（有问题找In4）：认识我，不代表我能替他做主。]@强尼手银（有问题找In4） 那就问问开不开', now - 800000),
];
const mentionResult = buildHotSearch(mentionMessages, { now });
for (const item of mentionResult.items) {
  assert.doesNotMatch(item.phrase, /强尼|手银|尼手|有问题/, `@提名不该上榜，实际出现「${item.phrase}」`);
}
assert.doesNotMatch(cleanMessageText('@强尼手银（有问题找In4） 你好'), /强尼|手银/);

// ── 回归：分词被切成单字时，多条消息里的同一组合要能合并回来 ──────────────
const merged = [
  msg(21, '昆汀附体了是吧', now - 1000),
  msg(22, '昆汀是啥', now - 2000),
  msg(23, '昆汀的电影都挺长', now - 3000),
  msg(24, '扎啤吧', now - 4000, { isSelf: true }),
];
const mergedResult = buildHotSearch(merged, { now });
assert.ok(mergedResult.items.some((item) => item.phrase === '昆汀'), '昆汀应被合并成一个词上榜');

// ── 回归：三四个字的词不能被截成两个字 ────────────────────────────────────
const fullWords = [
  msg(41, '真正的斯宾赛早死了', now - 1000),
  msg(42, '斯宾赛到底是谁', now - 2000),
  msg(43, '求生之路2打完了就来GMOD', now - 3000),
  msg(44, '求生之路确实好玩', now - 4000),
  msg(45, '老唐芬一样', now - 5000),
  msg(46, '老唐芬是谁', now - 6000),
];
const fullWordsResult = buildHotSearch(fullWords, { now });
const fullWordPhrases = fullWordsResult.items.map((item) => item.phrase);
for (const word of ['斯宾赛', '求生之路', '老唐芬']) {
  assert.ok(fullWordPhrases.includes(word), `完整词「${word}」应上榜，实际：${fullWordPhrases.join('/')}`);
}
for (const half of ['斯宾', '宾赛', '求生', '之路', '老唐']) {
  assert.ok(!fullWordPhrases.includes(half), `半截词「${half}」不该单独上榜`);
}

// ── 回归：停用词/虚词切出来的碎片不该进本地候选 ────────────────────────────
const noisy = [
  msg(51, '这种脏东西别发', now - 1000),
  msg(52, '这种脏东西', now - 2000),
  msg(53, '一直射是什么意思', now - 3000),
  msg(54, '一直射太怪了', now - 4000),
  msg(55, '黄油真的好玩', now - 5000),
  msg(56, '黄油真的好吃', now - 6000),
];
const noisyResult = buildHotSearch(noisy, { now });
for (const item of noisyResult.items) {
  assert.doesNotMatch(item.phrase, /^(这种|那个|这个|一直|真的|黄油真的)/, `停用词碎片不该上榜：${item.phrase}`);
}

// ── 模型校审：合并完整词、剔除无意义词，并按原文重算统计 ────────────────────
const parsedModel = parseHotSearchModelOutput('```json\n{"items":["斯宾赛","求生之路"]}\n```');
assert.deepEqual(parsedModel, ['斯宾赛', '求生之路']);
assert.equal(parseHotSearchModelOutput('不是 JSON'), null);

let capturedPrompt = '';
const refined = await buildHotSearchWithModel(noisy.concat(fullWords), {
  now,
  askModel: async (prompt) => {
    capturedPrompt = prompt;
    return '{"items":["斯宾赛","求生之路","原文没有的词","这种脏"]}';
  },
});
assert.match(capturedPrompt, /群聊消息/, '应把消息原文交给模型');
assert.match(capturedPrompt, /斯宾赛/, '候选/原话应包含完整词');
assert.deepEqual(refined.items.map((item) => item.phrase), ['斯宾赛', '求生之路'], '模型应能过滤垃圾词并按原文校验');
assert.equal(refined.items[0].count, 2, '次数应按原文重算');
assert.equal(refined.items[0].speakers, 2, '发言人数应按原文重算');

const modelEmpty = await buildHotSearchWithModel(noisy, { now, askModel: async () => '{"items":[]}' });
assert.equal(modelEmpty.items.length, 0, '模型认为没有值得上榜的词时应允许空榜');
const fallback = await buildHotSearchWithModel(noisy, {
  now,
  askModel: async () => { throw new Error('model down'); },
});
assert.ok(fallback.items.some((item) => item.phrase === '黄油'), '模型失败时应回退本地结果');
const rejected = await buildHotSearchWithModel(noisy, { now, askModel: async () => '{"items":["原文没有的词"]}' });
assert.ok(rejected.items.length > 0, '模型给出的词全不合法时应回退本地结果');

// ── 回归：同一份榜单里点评不能重复，且首条应引用群友原话 ──────────────────
const varied = [
  msg(31, '黄油真的好玩', now - 1000),
  msg(32, '黄油那机制太顶了', now - 2000),
  msg(33, '黄油 dlc 什么时候出', now - 3000),
  msg(34, '机制确实可以', now - 4000),
  msg(35, '绿装还没刷完', now - 5000),
  msg(36, '绿装掉率低', now - 6000),
  msg(37, '升级太慢了', now - 7000),
  msg(38, '升级要多少经验啊', now - 8000),
  msg(39, '制作台在哪', now - 9000),
  msg(40, '制作台能造吗', now - 10000),
];
const variedResult = buildHotSearch(varied, { now });
const comments = variedResult.items.map((item) => item.comment);
assert.equal(new Set(comments).size, comments.length, '同一份榜单的点评不能重复');
assert.match(comments[0], /^原话：「/, '首条点评应引用群友原话');
for (let index = 1; index < variedResult.items.length; index += 1) {
  assert.ok(variedResult.items[index].heat < variedResult.items[index - 1].heat, '热度应随名次递减');
}
assert.match(formatHotSearch(variedResult), /^1\. #黄油# \[爆\] 热度 \d+$/m);
assert.match(formatHotSearch(variedResult), /^   小编点评：/m);
for (const item of variedResult.items) {
  assert.ok(item.phrase.length >= 2, `碎词不该上榜：${item.phrase}`);
  assert.doesNotMatch(item.phrase, /^[的了给呀你吧吗啊呢]$/u, `虚词不该上榜：${item.phrase}`);
}

assert.deepEqual(parseHotSearchCommand('!热搜'), { kind: 'list' });
assert.deepEqual(parseHotSearchCommand('！热搜 关'), { kind: 'off' });
assert.deepEqual(parseHotSearchCommand('!热搜 开'), { kind: 'on' });
assert.deepEqual(parseHotSearchCommand('!热搜 状态'), { kind: 'status' });
assert.deepEqual(parseHotSearchCommand('!热搜 帮助'), { kind: 'help' });
assert.equal(parseHotSearchCommand('!热搜一下'), null);
assert.equal(parseHotSearchCommand('热搜'), null);

const before22 = Date.parse('2026-12-03T21:00:00+08:00');
assert.equal(new Date(nextDailyRunAt(22, 0, before22)).toISOString(), '2026-12-03T14:00:00.000Z');
const after22 = Date.parse('2026-12-03T23:00:00+08:00');
assert.equal(new Date(nextDailyRunAt(22, 0, after22)).toISOString(), '2026-12-04T14:00:00.000Z');
assert.match(formatHotSearchDate(now), /12/);

console.log('PASS 热搜分词/过滤/排序/空结果/日期/22:00 排程');
