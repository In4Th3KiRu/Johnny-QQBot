// 本群热搜：把最近 24 小时的高频词/口头禅做成微博式热搜。
//
// 本地先做候选词统计，再（可选）交给模型按原文校审一遍，最后仍由本地按原文
// 重新计算次数/发言人数。数据只来自桥接保留的最近消息窗口，因此它不是
// “全量考古”，而是“本群今天在聊什么”的轻量快照。
//
// 两个曾经把榜单写成垃圾的坑，这里都是硬约束：
//   1. @ 提名的正文不能当话题。群友发「@强尼手银（有问题找In4） 帮我问一下」时，
//      旧实现把 @ 前缀留在文本里，再对相邻分词做 1~3 词滑窗，于是机器人名字被切出
//      「尼手银 / 强尼手 / 银有问题 / 有问题找」五条互不包含的碎片，把整个榜单占满。
//      现在先剥掉 @提名、[引用…]、[卡片…]、[转发消息…]，再只取完整分词和连续分词
//      合并出的完整短语，不把 @ 前缀留在文本里。
//   2. 点评不能靠 hash % N 取模板。FNV-1a 的乘数 16777619 ≡ 9 (mod 10)，模 10 的取值
//      会隔位塌缩，五个不同词经常拿到同一条点评。现在按名次分配不同模板，同一条点评
//      在一次榜单里不会出现两次，而且首条直接引用群友原话，能看出是“写”的而不是“凑”的。

import { STRONG_WORDS } from './role-supplement.js';

export const HOT_SEARCH_HOUR = 22;
export const HOT_SEARCH_MINUTE = 0;
export const HOT_SEARCH_WINDOW_MS = 24 * 60 * 60 * 1000;

const STOP_WORDS = new Set([
  '今天', '明天', '昨天', '现在', '刚刚', '刚才', '等会', '马上', '然后', '后来',
  '什么', '怎么', '为什么', '怎么办', '这个', '那个', '这些', '那些', '这样', '那样',
  '这种', '那种', '就是', '不是', '可以', '没有', '一个', '一下', '一点', '一些',
  '一直', '一样', '还是', '已经', '因为', '所以', '但是', '如果', '虽然', '而且',
  '不过', '其实', '真的', '感觉', '觉得', '知道', '不知道', '有没有', '是不是',
  '好不好', '对不对', '行不行', '我们', '你们', '他们', '她们', '自己', '大家',
  '别人', '东西', '事情', '问题', '时候', '地方', '这里', '那里', '哪里', '这么',
  '那么', '多少', '几个', '一次', '一首', '一张', '一部', '一只', '一件', '一场',
  '一句', '一条', '一顿', '一份', '一点', '两种', '几个',
  '哈哈', '哈哈哈', '哈哈哈哈', '笑死', '离谱', '牛逼', '卧槽', '我操', '救命',
  '收到', '好的', '好滴', '谢谢', '感谢', '晚安', '早安', '在吗', '有人吗',
  '群主', '管理', '管理员', '机器人', '强尼', '手银', '大肥鱼', '肥鱼',
  '表情', '图片', '链接', '视频', '语音', '文件', '转发', '消息', '卡片', '引用',
  '撤回', '内容', '功能', '格式', '空格',
  '不是吧', '真的吗', '笑死我了', '有一说一', '说实话', '怎么说', '懂不懂',
  '给我', '全是', '挺好', '玩过', '用了', '来了', '好像', '一起', '以前', '以后',
  '和他', '你就', '的歌', '几个', '正经', '认真', '干啥', '一个人', '怎么办',
  '来点', '整点', '搞点', '弄点', '走起',
]);

// 机器人自己的名字（含常见碎片）：这些词再热也不该上群热搜。
const SELF_NAME_PARTS = ['强尼', '手银', '大肥鱼', '肥鱼', '机器人', '管理员', '群主'];

const TAG_BY_RANK = ['[爆]', '[热]', '[热]', '[新]', '[新]'];

// 点评模板：{word} 话题词、{count} 被提次数、{speakers} 参与人数、{snippet} 群友原话。
// 引用类模板只在有原话时用；其余模板按名次轮换，保证一次榜单内不重复。
const QUOTE_COMMENTS = [
  ({ snippet }) => `原话：「${snippet}」`,
  ({ snippet }) => `小编翻到一句：「${snippet}」，一个字没改。`,
];

const COUNT_COMMENTS = [
  ({ count, speakers }) => `今天被提了 ${count} 次，${speakers} 个人参与，热度不是刷的。`,
  ({ count, speakers, word }) => `「${word}」出现 ${count} 次，${speakers} 个人在聊，小编也插不上嘴。`,
];

const GENERIC_COMMENTS = [
  ({ word }) => `据不愿透露姓名的群友表示，「${word}」这事还能再聊三天。`,
  () => '本台记者尝试追问，对方回了一个「6」。',
  ({ word }) => `「${word}」最近出现频率异常，小编已蹲守多日。`,
  ({ speakers, count }) => `热度由 ${speakers} 个人、${count} 条消息堆出来，水分不明。`,
  ({ word }) => `群主尚未对「${word}」发表声明，本群也没人急着要。`,
  () => '截至发稿，仍无人能解释这到底是怎么聊起来的。',
  () => '小编锐评：不是一家人，不进一个群。',
  ({ word }) => `建议把「${word}」写进本群年度总结，虽然大概率明年就忘了。`,
  () => '当事词未作回应，评论区已自行开演。',
  () => '本条热度由本群空气投票产生，不设复核。',
];

let wordSegmenter = null;
try {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    wordSegmenter = new Intl.Segmenter('zh', { granularity: 'word' });
  }
} catch {
  wordSegmenter = null;
}

function hashString(value) {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 稳定的小 PRNG：同一天跑两次得到同一份榜单，跨天点评换一批。 */
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, rng) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function daySeed(now) {
  const shanghai = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return hashString(`hot-search:${shanghai}`);
}

/**
 * 去掉 QQ 的方括号占位：[图片]、[表情5]、[卡片:…]、[该消息已被撤回]，
 * 以及 [引用 某人：……[图片]……] 这种可以嵌套的引用块。
 * 用配对扫描而不是正则：引用里往往还嵌着 [图片]/[表情]，非贪婪正则只吃到
 * 里面第一个 ]，剩下的“被引用内容”就会漏进候选词里。
 */
function stripBracketBlocks(text) {
  let output = '';
  let depth = 0;
  for (const char of text) {
    if (char === '[') {
      depth += 1;
      continue;
    }
    if (char === ']' && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth === 0) output += char;
  }
  return depth === 0 ? output : output.replace(/\[[^\]]{1,24}\]/g, ' ');
}

/**
 * 把一条 QQ 消息洗成“人话”：
 * 去掉 @提名、引用块、卡片、转发、图片占位和链接，只留下群友自己打的汉字/英文。
 */
export function cleanMessageText(text) {
  return stripBracketBlocks(String(text ?? ''))
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@[^\s@]{1,32}/g, ' ')
    .replace(/[^\p{Script=Han}A-Za-z0-9]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNameFragment(token) {
  return SELF_NAME_PARTS.some((part) => token.includes(part) || part.includes(token));
}

const LATIN_RE = /^[A-Za-z][A-Za-z0-9+.]{1,9}$/;

/** 只取完整分词，不跨词拼接——这是旧版把名字切成五条热搜的直接原因。 */
function segmentTokens(clean) {
  if (!clean) return [];
  if (!wordSegmenter) return clean.split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const part of wordSegmenter.segment(clean)) {
    if (!part.isWordLike) continue;
    const text = String(part.segment ?? '').trim();
    if (text) tokens.push(text);
  }
  return tokens;
}

function tokenKind(token) {
  if (/^[\p{Script=Han}]$/u.test(token)) return 'han1';
  if (/^[\p{Script=Han}]{2,8}$/u.test(token)) return 'han';
  if (LATIN_RE.test(token)) return 'latin';
  return null;
}

// 这些字几乎不会独立成词，别让合并逻辑把它们粘到话题词上。
const FUNCTION_CHARS = new Set('的了是在给和都就也很太吧吗啊呢嘛哦呀呗哈地得着过这那我你他她它再又才把被吗'.split(''));

/**
 * 判断相邻两段能不能并回一个词：只修补「单字 + 词」或「词 + 单字」，
 * 不合并两个完整词（否则「黄油真的」这种也会被当成一个词），
 * 而且必须整段是 2~4 个汉字且不含虚词。
 */
const HAN_TOKEN_RE = /^[\p{Script=Han}]+$/u;

/**
 * 一条短语能不能当候选词：首尾不能是虚词，首尾也不能挂着停用词。
 * 这条规则同时挡掉「这种脏」「一直射」这类由标点/停用词切出来的碎片。
 */
function isReadablePhrase(phrase) {
  if (!phrase || phrase.length < 2) return false;
  const first = phrase[0];
  const last = phrase[phrase.length - 1];
  if (FUNCTION_CHARS.has(first) || FUNCTION_CHARS.has(last)) return false;
  for (const word of STOP_WORDS) {
    if (word.length >= 2 && (phrase.startsWith(word) || phrase.endsWith(word))) return false;
  }
  return true;
}

function segmentTokenRuns(clean) {
  if (!clean) return [];
  return clean
    .split(/\s+/)
    .filter(Boolean)
    .map((run) => segmentTokens(run))
    .filter((tokens) => tokens.length > 0);
}

/**
 * 从一条消息里提取候选短语。
 *
 * 旧的「只合并单字+词」补丁永远救不回 Segmenter 切成两个完整词的「求生|之路」，
 * 也会把三个单字切成两半（「斯|宾|赛」只取到「斯宾」）。这里改为在连续汉字分词上
 * 生成 2~8 字的 n-gram，再由出现次数/发言人数筛：既能保留「斯宾赛」「求生之路」
 * 「制作台」「昆汀」，又因为跨过停用词会断开，不会拼出「黄油真的」这类句子碎片。
 */
function extractPhrases(runs) {
  const phrases = new Set();
  for (const tokens of runs) {
    for (const token of tokens) {
      const normalized = tokenKind(token) === 'latin' ? token.toLowerCase() : token;
      if (isTopicToken(normalized)) phrases.add(normalized);
    }
    for (let start = 0; start < tokens.length; start += 1) {
      if (!HAN_TOKEN_RE.test(tokens[start])) continue;
      let combined = '';
      for (let end = start; end < tokens.length && end < start + 4; end += 1) {
        const token = tokens[end];
        if (!HAN_TOKEN_RE.test(token)) break;
        // 停用词把短语断开：句子里的「真的」「这个」「一直」不该被粘进话题。
        if (STOP_WORDS.has(token)) break;
        combined += token;
        if (combined.length > 8) break;
        if (end === start) continue;
        if (!isReadablePhrase(combined)) continue;
        if (!isTopicToken(combined)) continue;
        phrases.add(combined);
      }
    }
  }
  return phrases;
}

function isTopicToken(token) {
  const lower = token.toLowerCase();
  if (STOP_WORDS.has(token) || STOP_WORDS.has(lower)) return false;
  if (isNameFragment(token)) return false;
  if (STRONG_WORDS.some((word) => lower === word || (word.length >= 2 && lower.includes(word)))) return false;
  const kind = tokenKind(token);
  return kind === 'han' || kind === 'latin';
}

/**
 * 把窗口里的消息洗成可用于统计的样本。
 * 顺带记录每个“词”最早出现的时刻，供 [新] 标签使用。
 */
function prepareMessages(messages, now) {
  const prepared = [];
  let skipped = 0;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || message.isSelf || message.kind === 'poke') continue;
    const raw = typeof message.text === 'string' ? message.text.trim() : '';
    if (!raw || /^[!！/]/.test(raw)) continue;
    // 纯卡片/纯转发没有群友自己的话，别拿链接标题凑热搜。
    if (/^\[(?:卡片|转发消息)/.test(raw)) continue;
    const time = Number(message.time ?? 0);
    if (time > 0 && now - time > HOT_SEARCH_WINDOW_MS) continue;
    const clean = cleanMessageText(raw);
    if (clean.length < 2) {
      skipped += 1;
      continue;
    }
    prepared.push({
      clean,
      tokens: segmentTokens(clean),
      tokenRuns: segmentTokenRuns(clean),
      userId: String(message.userId ?? message.sender ?? ''),
      time,
    });
  }
  return { prepared, skipped };
}

function pickCandidates(candidates, limit = 5) {
  const picked = [];
  for (const candidate of candidates) {
    if (picked.some((item) => item.phrase.includes(candidate.phrase) || candidate.phrase.includes(item.phrase))) continue;
    picked.push(candidate);
    if (picked.length >= limit) break;
  }
  return picked;
}

function collectCandidates(messages, now) {
  const { prepared, skipped } = prepareMessages(messages, now);
  const counts = new Map();
  const speakers = new Map();
  const firstSeen = new Map();
  const samples = new Map(); // 话题词 -> 最长的一条含该词的原话（已清洗）

  for (const entry of prepared) {
    for (const phrase of extractPhrases(entry.tokenRuns)) {
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
      if (!speakers.has(phrase)) speakers.set(phrase, new Set());
      if (entry.userId) speakers.get(phrase).add(entry.userId);
      if (entry.time > 0 && (!firstSeen.has(phrase) || entry.time < firstSeen.get(phrase))) firstSeen.set(phrase, entry.time);
      if (!samples.has(phrase) || entry.clean.length > samples.get(phrase).length) samples.set(phrase, entry.clean);
    }
  }

  const candidates = [];
  for (const [phrase, count] of counts) {
    const people = speakers.get(phrase)?.size ?? 0;
    if (count < 2) continue;
    // 宁可榜单只有两条，也不让「了给」「呀你」这类碎词上榜：
    // 要么至少两个人提到，要么一个人反复提了三次以上。
    if (people < 2 && count < 3) continue;
    const score = count * 10 + people * 8 + Math.min(phrase.length, 6) * 2;
    candidates.push({ phrase, count, speakers: people, score, firstSeen: firstSeen.get(phrase) ?? 0, sample: samples.get(phrase) ?? '' });
  }
  candidates.sort((a, b) => b.score - a.score || b.count - a.count || a.phrase.localeCompare(b.phrase));

  return {
    picked: pickCandidates(candidates, 5),
    pool: candidates.slice(0, 16),
    prepared,
    sampleSize: prepared.length,
    skipped,
  };
}

function makeSnippet(phrase, text) {
  const clean = String(text ?? '');
  let index = clean.indexOf(phrase);
  if (index < 0) index = clean.toLowerCase().indexOf(String(phrase).toLowerCase());
  if (index < 0) return clean.slice(0, 24);
  const start = Math.max(0, index - 8);
  const end = Math.min(clean.length, start + 26);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

export function formatHotSearchDate(now = Date.now()) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'long',
      day: 'numeric',
    }).format(new Date(now));
  } catch {
    return '';
  }
}

function composeHotSearch(picked, sampleSize, now, maxItems = 5) {
  const limit = Math.max(1, Math.min(5, Number(maxItems) || 5));
  const rng = mulberry32(daySeed(now));
  const quotePool = shuffle(QUOTE_COMMENTS, rng);
  const countPool = shuffle(COUNT_COMMENTS, rng);
  const genericPool = shuffle(GENERIC_COMMENTS, rng);

  let lastHeat = 100;
  const usedComments = new Set();
  const items = picked.slice(0, limit).map((candidate, index) => {
    const snippet = candidate.sample ? makeSnippet(candidate.phrase, candidate.sample) : '';
    const context = {
      word: candidate.phrase,
      count: candidate.count,
      speakers: candidate.speakers,
      snippet,
    };
    // 名次决定点评类型：第 1 条引原话，第 2 条报数据，其余换成段子，避免整版同款。
    let template = null;
    if (index === 0 && snippet) template = quotePool[0];
    else if (index <= 1) template = countPool[index % countPool.length];
    if (!template) {
      for (let offset = 0; offset < genericPool.length; offset += 1) {
        const candidateTemplate = genericPool[(index - 2 + offset + genericPool.length) % genericPool.length];
        if (!usedComments.has(candidateTemplate(context))) {
          template = candidateTemplate;
          break;
        }
      }
    }
    const comment = template ? template(context) : genericPool[0];
    usedComments.add(comment);

    const rawHeat = 68 + Math.min(26, candidate.count * 4) + Math.min(10, candidate.speakers * 4) + Math.min(6, candidate.phrase.length * 2);
    const heat = Math.max(60, Math.min(rawHeat, lastHeat - 2));
    lastHeat = heat;
    const isNew = candidate.firstSeen > 0 && now - candidate.firstSeen <= 6 * 60 * 60 * 1000;
    return {
      phrase: candidate.phrase,
      count: candidate.count,
      speakers: candidate.speakers,
      heat,
      tag: index === 0 ? TAG_BY_RANK[0] : (isNew ? '[新]' : '[热]'),
      comment,
    };
  });
  return {
    dateLabel: formatHotSearchDate(now),
    items,
    sampleSize,
    windowMs: HOT_SEARCH_WINDOW_MS,
  };
}

export function buildHotSearch(messages, { now = Date.now(), maxItems = 5 } = {}) {
  const { picked, sampleSize } = collectCandidates(messages, now);
  return composeHotSearch(picked, sampleSize, now, maxItems);
}

function clampMaxItems(maxItems) {
  return Math.max(1, Math.min(5, Number(maxItems) || 5));
}

function buildHotSearchModelPrompt(data, maxItems) {
  const limit = clampMaxItems(maxItems);
  const candidateLines = data.pool
    .map((item) => `- ${item.phrase}（提及 ${item.count} 次，${item.speakers} 人）`)
    .join('\n');
  const messageLines = [...data.prepared]
    .sort((a, b) => b.time - a.time)
    .slice(0, 80)
    .map((entry) => `- ${entry.clean.slice(0, 80)}`)
    .join('\n');
  return [
    '你是 QQ 群聊「本群热搜」的编辑。下面给你最近 24 小时的群聊消息（已去掉 @、引用、图片等占位）和本地分词统计出的候选词。',
    '本地分词经常把三四个字的词切成两半（例如把「斯宾赛」切成「斯宾」、把「求生之路」切成「求生」和「之路」），也会把偶然相邻的无意义碎片拼成候选。',
    `请根据消息原文，给出最终要上榜的话题词，最多 ${limit} 个，按热度从高到低排列。`,
    '要求：',
    '1. 优先用群友原文里出现过的完整名字、完整词、梗或游戏名，不要截断成半个词；',
    '2. 不要输出普通虚词、口头禅、拼接碎片或没有意义的话；',
    '3. 不要编造原文里没有的词；',
    '4. 如果确实没有值得上榜的话题，可以少给，甚至返回空数组。',
    '',
    '本地候选词（仅供参考，可以不用）：',
    candidateLines || '（无）',
    '',
    `群聊消息（${Math.min(data.prepared.length, 80)} 条，按时间从新到旧）：`,
    messageLines,
    '',
    '只输出 JSON，不要 Markdown 代码块和解释。格式：',
    '{"items":["话题词1","话题词2"]}',
  ].join('\n');
}

function extractFirstJsonObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

/** 解析模型输出；失败返回 null，由调用方回退本地结果。 */
export function parseHotSearchModelOutput(output) {
  const raw = String(output ?? '').trim();
  if (!raw) return null;
  const texts = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) texts.push(fence[1].trim());
  const object = extractFirstJsonObject(raw);
  if (object) texts.push(object);
  for (const text of texts) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed?.items;
      if (!Array.isArray(list)) continue;
      return list
        .filter((value) => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean);
    } catch {
      // 尝试下一个候选片段
    }
  }
  return null;
}

function normalizeModelPhrase(value) {
  let phrase = String(value ?? '').trim().replace(/^#+|#+$/g, '').trim();
  if (LATIN_RE.test(phrase)) phrase = phrase.toLowerCase();
  return phrase;
}

function phraseStats(phrase, prepared) {
  const latin = LATIN_RE.test(phrase);
  let count = 0;
  const people = new Set();
  let firstSeen = 0;
  let sample = '';
  for (const entry of prepared) {
    const clean = latin ? entry.clean.toLowerCase() : entry.clean;
    if (!clean.includes(phrase)) continue;
    count += 1;
    if (entry.userId) people.add(entry.userId);
    if (entry.time > 0 && (!firstSeen || entry.time < firstSeen)) firstSeen = entry.time;
    if (!sample || entry.clean.length > sample.length) sample = entry.clean;
  }
  return { count, speakers: people.size, firstSeen, sample };
}

/**
 * 把模型给出的词逐条按原文复核：必须存在于清洗后的原话里，并按原文重算次数、
 * 发言人数和原话片段。模型只负责“选词/合并完整词/去垃圾”，不能改数据。
 * 返回 null 表示模型给了词但全都没通过复核。
 */
function resolveModelPhrases(phrases, prepared, maxItems) {
  const limit = clampMaxItems(maxItems);
  const picked = [];
  const seen = new Set();
  for (const raw of Array.isArray(phrases) ? phrases : []) {
    if (picked.length >= limit) break;
    const phrase = normalizeModelPhrase(raw);
    if (!phrase || seen.has(phrase)) continue;
    if (!isTopicToken(phrase) || !isReadablePhrase(phrase)) continue;
    if (picked.some((item) => item.phrase.includes(phrase) || phrase.includes(item.phrase))) continue;
    const stats = phraseStats(phrase, prepared);
    if (stats.count < 2) continue;
    if (stats.speakers < 2 && stats.count < 3) continue;
    seen.add(phrase);
    const score = stats.count * 10 + stats.speakers * 8 + Math.min(phrase.length, 6) * 2;
    picked.push({ phrase, count: stats.count, speakers: stats.speakers, score, firstSeen: stats.firstSeen, sample: stats.sample });
  }
  if (phrases.length > 0 && picked.length === 0) return null;
  return picked;
}

function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`超时(${timeoutMs}ms)`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * 生成热搜榜：本地统计候选 → 可选模型按原文校审 → 本地复核统计 → 排版。
 * askModel(prompt) 返回模型文本；不传或模型失败/输出不可解析/全部未通过复核时，
 * 回退到纯本地结果，保证命令永远有输出。
 */
export async function buildHotSearchWithModel(messages, {
  now = Date.now(),
  maxItems = 5,
  askModel = null,
  timeoutMs = 30000,
  log = () => {},
} = {}) {
  const data = collectCandidates(messages, now);
  const local = composeHotSearch(data.picked, data.sampleSize, now, maxItems);
  if (typeof askModel !== 'function' || data.pool.length === 0) return local;

  let output;
  try {
    const prompt = buildHotSearchModelPrompt(data, maxItems);
    output = await withTimeout(Promise.resolve().then(() => askModel(prompt)), Math.max(5000, Number(timeoutMs) || 30000));
  } catch (error) {
    log(`本群热搜模型校对失败，回退本地结果：${error?.message ?? error}`);
    return local;
  }

  const phrases = parseHotSearchModelOutput(output);
  if (phrases === null) {
    log('本群热搜模型输出无法解析，回退本地结果');
    return local;
  }
  const refined = resolveModelPhrases(phrases, data.prepared, maxItems);
  if (refined === null) {
    log('本群热搜模型给出的词均未通过原文复核，回退本地结果');
    return local;
  }
  return composeHotSearch(refined, data.sampleSize, now, maxItems);
}

export function formatHotSearch(result) {
  const date = result?.dateLabel ? ` · ${result.dateLabel}` : '';
  const lines = [`🔥 本群热搜${date}`];
  const items = Array.isArray(result?.items) ? result.items : [];
  if (items.length === 0) {
    lines.push('今日暂无热搜，群友们都去过现实生活了。');
    return lines.join('\n');
  }
  items.forEach((item, index) => {
    lines.push(`${index + 1}. #${item.phrase}# ${item.tag} 热度 ${item.heat}`);
    lines.push(`   小编点评：${item.comment}`);
  });
  return lines.join('\n');
}

export function parseHotSearchCommand(input) {
  const match = /^[!！]\s*热搜(?:\s+([\s\S]+))?$/.exec(String(input ?? '').trim());
  if (!match) return null;
  const action = String(match[1] ?? '').trim();
  if (!action) return { kind: 'list' };
  if (['开', '开启', '打开'].includes(action)) return { kind: 'on' };
  if (['关', '关闭', '关掉'].includes(action)) return { kind: 'off' };
  if (['状态', '状态查询'].includes(action)) return { kind: 'status' };
  if (['帮助', 'help', '用法'].includes(action)) return { kind: 'help' };
  return null;
}

export function nextDailyRunAt(hour = HOT_SEARCH_HOUR, minute = HOT_SEARCH_MINUTE, now = Date.now()) {
  const offset = 8 * 60 * 60 * 1000; // 北京时间，无夏令时
  const local = new Date(now + offset);
  local.setUTCHours(hour, minute, 0, 0);
  let next = local.getTime() - offset;
  if (next <= now) next += 24 * 60 * 60 * 1000;
  return next;
}
