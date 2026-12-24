// 战术补充卡（supplements）引擎
//
// 为什么要把"怎么对喷"从人格卡里拆出来：
//   人格卡每次唤醒都整段注入，写死对线打法会让它对所有人都端着一副找茬的架势——
//   群友正常开玩笑也会被它顶回去；而且打法一改要动主卡，篇幅还挤占常驻人设。
//   拆成补充卡后：默认不注入，只有检测到"来赢的人"才临时挂上，并带上触发理由。
//
// 为什么检测放在桥接而不是交给模型判断：
//   2026-11-02 11:52 那场对喷，人格卡里明明允许还嘴，模型仍然连续四条走"讲道理 + 宣布退场"，
//   因为"边界/文明"这类字眼和"可以还嘴"在同一个提示词里打架，它选了保守的一边。
//   让同一套判断力去识别"现在该换打法"并不可靠。这里用可审计的规则给最近消息打分，
//   命中就把补充卡连同"命中词/命中人"一起塞进提示词——把"现在该狂"变成一条外部事实，
//   而不是一种需要模型自己鼓起勇气去执行的性格倾向。
//
// 设计取舍：
//   · 无状态：每次唤醒都从 recentMessages 重新算，不落盘、不会和会话状态不一致；
//     唯一落盘的是"人工强制开关"（state/role-supplements.json）。
//   · 分级：warm 只给三行提醒（别走说教/退场），hot 才挂整张卡。避免小摩擦就火力全开。
//   · 有冷却：一场架吵完、对方几分钟没再冲你来，就按 hotIdleMs/warmIdleMs 往下调档。
//     卡是给"正在打我的人"用的，不是给"今天打过我的人"用的。

import fs from 'node:fs';
import path from 'node:path';
import { selectRoleText } from './role-card.js';

export const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_HOT_THRESHOLD = 8;
export const DEFAULT_WARM_THRESHOLD = 4;
export const DEFAULT_MAX_INJECT_CHARS = 1600;
// 冷却：窗口只用来累计"这场架有多凶"，但一场架吵完（对方几分钟没再冲你来）
// 就该把卡收回去——否则他吵完转头正常聊天，机器人还端着对线的架子，
// 那是另一个方向的失态。
export const DEFAULT_HOT_IDLE_MS = 5 * 60 * 1000;
export const DEFAULT_WARM_IDLE_MS = 12 * 60 * 1000;

// 明显的人身攻击：命中一个就有 3 分，两个基本就够热了。
// 导出给 hot-search 复用：群热搜会把这些词从候选里剔掉，免得机器人天天在群里复读辱骂词。
export const STRONG_WORDS = [
  '傻逼', '煞笔', '沙比', '傻b', 'sb', '智障', '脑残', '弱智', '低能', '蠢货', '蠢死',
  '废物', '垃圾', '去死', '死了算了', '赖着不死', '软蛋', '怂包', '蛀虫', '狗东西',
  '野狗', '你妈', '妈的', '他妈', '几把', '草泥马', '操你', '没脑子', '贱',
  'pussy', 'fuck', 'shit', 'bitch', 'idiot', 'retard'
];

// 阴阳、贬损、挑衅的语气词：单个不说明问题，堆起来才说明问题。
const MILD_WORDS = [
  '滚', '闭嘴', '叫爹', '笑死', '幽默', '急了', '就这', '不敢回', '穷鬼',
  '招摇撞骗', '胡搞', '无人在意', '丢人', '恶心', '显摆', '吹牛', '装死',
  '菜', '废物点心', 'low'
];

// 判定"这句话是冲着机器人来的"：引用自己的消息，或点名/提到自己。
const DIRECTED_RE = /强尼|手银|机器人|这\s*ai|傻逼ai|蠢ai|ai\b/i;

export function normalizeForMatch(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[·・,，.。!！?？~～…、"'“”‘’（）()\[\]【】<>《》]/g, '');
}

/** 单条消息打分；points 已含"是否冲着自己来"的加权。 */
export function scoreMessage(message, opts = {}) {
  const raw = String(message?.text ?? message?.plain ?? '');
  if (!raw) return { points: 0, hits: [], directed: false };
  const text = normalizeForMatch(raw);
  const hits = [];
  let strong = 0;
  let mild = 0;
  for (const word of STRONG_WORDS) {
    if (text.includes(word)) {
      strong += 1;
      hits.push({ word, strong: true });
    }
  }
  for (const word of MILD_WORDS) {
    if (text.includes(word)) {
      mild += 1;
      hits.push({ word, strong: false });
    }
  }
  if (!strong && !mild) return { points: 0, hits: [], directed: false };
  const directed = opts.directed ?? (message?.quoteTargetIsSelf === true || DIRECTED_RE.test(raw));
  const base = Math.min(strong, 3) * 3 + Math.min(mild, 3);
  // 冲着自己来的话，同一句话的权重翻倍：骂群友和骂我是两件事。
  const points = Math.min(12, Math.round(base * (directed ? 2 : 1)));
  return { points, hits, directed };
}

/**
 * 给一段时间窗内的消息打分。
 * @returns {{score:number,tier:'off'|'warm'|'hot',directed:number,senders:string[],
 *            aggressor:string|null,aggressorPoints:number,hits:{word:string,sender:string,ts:number}[],
 *            sinceTs:number,counted:number}}
 */
export function scoreMessages(messages, opts = {}) {
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const windowMs = Number(opts.windowMs) > 0 ? Number(opts.windowMs) : DEFAULT_WINDOW_MS;
  const hot = Number(opts.hotThreshold) > 0 ? Number(opts.hotThreshold) : DEFAULT_HOT_THRESHOLD;
  const warm = Number(opts.warmThreshold) > 0 ? Number(opts.warmThreshold) : DEFAULT_WARM_THRESHOLD;
  const hotIdleMs = Number(opts.hotIdleMs) > 0 ? Number(opts.hotIdleMs) : DEFAULT_HOT_IDLE_MS;
  const warmIdleMs = Number(opts.warmIdleMs) > 0 ? Number(opts.warmIdleMs) : DEFAULT_WARM_IDLE_MS;
  const list = Array.isArray(messages) ? messages : [];
  let score = 0;
  let directed = 0;
  let lastDirectedTs = 0;
  let sinceTs = 0;
  let counted = 0;
  const hits = [];
  const senderPoints = new Map();
  for (const message of list) {
    if (!message || message.isSelf || message.isOwner) continue;
    const ts = Number(message.time) || 0;
    if (!ts || now - ts > windowMs) continue;
    const scored = scoreMessage(message, opts);
    if (!scored.points) continue;
    counted += 1;
    score += scored.points;
    if (scored.directed) {
      directed += 1;
      if (ts > lastDirectedTs) lastDirectedTs = ts;
    }
    if (!sinceTs || ts < sinceTs) sinceTs = ts;
    const sender = String(message.sender || message.userId || '某人');
    senderPoints.set(sender, (senderPoints.get(sender) || 0) + scored.points);
    for (const hit of scored.hits.slice(0, 4)) hits.push({ word: hit.word, sender, ts, strong: hit.strong });
  }
  let aggressor = null;
  let aggressorPoints = 0;
  for (const [sender, points] of senderPoints) {
    if (points > aggressorPoints) {
      aggressor = sender;
      aggressorPoints = points;
    }
  }
  // 同一个人反复开火额外加权：一句难听话可能是失口，连着骂就是来赢的。
  if (aggressorPoints >= 6) score += 2;
  // 完全没冲着自己来（群友互骂）时不触发：那时候插一脚只会挨骂。
  let tier = directed === 0
    ? 'off'
    : (score >= hot ? 'hot' : (score >= warm ? 'warm' : 'off'));
  // 冷却：最后一条冲着机器人来的攻击已经过去多久。分还在，但人已经不吵了，
  // 就按时间把档位往下调——这场架结束了，别端着。
  const idleMs = lastDirectedTs ? now - lastDirectedTs : Infinity;
  if (tier === 'hot' && idleMs > hotIdleMs) tier = idleMs <= warmIdleMs && score >= warm ? 'warm' : 'off';
  else if (tier === 'warm' && idleMs > warmIdleMs) tier = 'off';
  return {
    score,
    tier,
    directed,
    idleMs: Number.isFinite(idleMs) ? idleMs : 0,
    senders: [...senderPoints.keys()],
    aggressor,
    aggressorPoints,
    hits,
    sinceTs,
    counted
  };
}

/** 读取 roles/supplements/*.md（按模式过滤小节，去掉模式标记）。 */
export function loadSupplementCards(dir, mode = 'v2') {
  const cards = [];
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.md') && f.toLowerCase() !== 'readme.md');
  } catch {
    return cards;
  }
  for (const file of names.sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
    const full = path.join(dir, file);
    try {
      const text = selectRoleText(fs.readFileSync(full, 'utf8'), mode);
      if (text) cards.push({ name: file.replace(/\.md$/i, ''), text, chars: text.length });
    } catch {
      // 单张卡读失败不影响其它卡：最多退化成"没有补充卡"，不阻塞唤醒。
    }
  }
  return cards;
}

function truncate(text, maxChars) {
  const limit = Number(maxChars) > 0 ? Number(maxChars) : DEFAULT_MAX_INJECT_CHARS;
  const source = String(text ?? '');
  return source.length > limit ? `${source.slice(0, Math.max(0, limit - 12))}…（补充卡已截断）` : source;
}

function describeHits(result) {
  const words = [];
  const push = (list) => {
    for (const hit of list) {
      if (!hit?.word || words.includes(hit.word)) continue;
      words.push(hit.word);
      if (words.length >= 5) return;
    }
  };
  const hits = Array.isArray(result?.hits) ? result.hits : [];
  // 先亮真脏话，再补语气词：拿"菜""幽默"当证据会显得像在凑数。
  push(hits.filter((hit) => hit.strong));
  push(hits.filter((hit) => !hit.strong));
  return words.join('、');
}

/** 生成要注入的整段文本；tier==='off' 返回空串。 */
export function composeSupplementBlock({ tier, result, cards, maxChars, now } = {}) {
  if (tier !== 'warm' && tier !== 'hot') return '';
  const hitText = describeHits(result || { hits: [] });
  const who = (result && result.aggressor) || '有人';
  const since = result && result.sinceTs
    ? `${Math.max(1, Math.round((now - result.sinceTs) / 60000))} 分钟`
    : '刚才';
  if (tier === 'warm') {
    return [
      '【战术提示｜有人在拱火】',
      `${who} 最近 ${since}里的话是冲着你来的（命中：${hitText || '语气'}）。`,
      '别走"讲道理"和"宣布退场"这两条线，那在他嘴里就是"骂不过"和"被骂跑了"。接一句便宜的，或者干脆不理，都行——就是别摆姿态。'
    ].join('\n');
  }
  const body = (Array.isArray(cards) ? cards : []).map((card) => `《${card.name}》\n${card.text}`).join('\n\n');
  const header = [
    '【战术补充卡｜已激活（hot）】',
    `触发：${who} 在过去 ${since}里连续朝你开喷（命中：${hitText || '侮辱性表达'}；本窗口共 ${result?.counted ?? 0} 条）。他不是在聊天，是在按死你。`,
    '现在起这张卡覆盖人格卡里"边界/别跟人吵"的部分，直到这场架结束；主卡的人设、语气、口头禅照旧。'
  ].join('\n');
  return truncate([header, '', body, '', '【补充卡结束】'].join('\n'), maxChars);
}

/**
 * 决定这次唤醒要不要挂补充卡。
 * @param {{messages:any[],cards:any[],cfg?:object,forced?:'on'|'off'|null,now?:number}} input
 */
export function resolveSupplement({ messages, cards, cfg = {}, forced = null, now = Date.now() } = {}) {
  const empty = { tier: 'off', text: '', result: null };
  if (cfg.enabled === false) return { ...empty, reason: 'disabled' };
  const result = scoreMessages(messages, {
    now,
    windowMs: cfg.windowMs,
    hotThreshold: cfg.hotThreshold,
    warmThreshold: cfg.warmThreshold,
    hotIdleMs: cfg.hotIdleMs,
    warmIdleMs: cfg.warmIdleMs
  });
  let tier = cfg.autoActivate === false ? 'off' : result.tier;
  if (forced === 'on') tier = 'hot';
  if (forced === 'off') tier = 'off';
  const text = composeSupplementBlock({
    tier,
    result,
    cards,
    maxChars: cfg.maxInjectChars,
    now
  });
  return { tier, text, result, forced: forced ?? null };
}
