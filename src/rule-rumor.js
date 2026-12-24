// 群聊规则怪谈：随机发一条临时群规，记录这轮谁违规，结束时结算。
//
// 设计取舍：
//   · 纯本地判定，不调用模型；规则都写得能一眼看懂、能用简单文本检测；
//   · 只在群聊里玩，避免私聊里对一个人上规则；
//   · 命令和普通消息分开：`!怪谈` 等命令不参与违规统计；
//   · 判定尽量宽松（只认最明显的特征），宁可漏判也不要把正常聊天判死；
//   · 一轮默认 10 分钟，发起人或管理员可以 `!怪谈 结束` 提前收场。

export const RULE_ROUND_MS = 10 * 60 * 1000;
export const RULE_MIN_ROUND_MS = 30 * 1000;
export const RULE_MAX_ROUND_MS = 30 * 60 * 1000;

function charCount(text) {
  return [...String(text ?? '').replace(/\s+/g, '')].length;
}

function hasEmoji(text) {
  const value = String(text ?? '');
  return /\p{Extended_Pictographic}/u.test(value) || value.includes('[表情]');
}

export const RULES = [
  {
    id: 'no-period',
    label: '不能发句号',
    detail: '不能发句号「。」',
    test: (text) => /。/.test(text),
  },
  {
    id: 'must-meow',
    label: '必须带喵',
    detail: '每条消息必须带一个「喵」',
    test: (text) => !/喵/.test(text),
  },
  {
    id: 'no-question',
    label: '不能发问号',
    detail: '不能发问号「？」',
    test: (text) => /[？?]/.test(text),
  },
  {
    id: 'no-double',
    label: '不能连发',
    detail: '不能连续发两条消息（别人插话后重置）',
    test: (text, context) => Boolean(context?.lastUserId) && String(context.lastUserId) === String(context.userId),
  },
  {
    id: 'min-length',
    label: '至少五个字',
    detail: '每条消息至少 5 个字（不含空格）',
    test: (text) => charCount(text) < 5,
  },
  {
    id: 'must-emoji',
    label: '必须带表情',
    detail: '每条消息必须带一个 emoji',
    test: (text) => !hasEmoji(text),
  },
  {
    id: 'no-laugh',
    label: '不能哈哈',
    detail: '不能发「哈」或「草」',
    test: (text) => /[哈草]/.test(text),
  },
  {
    id: 'must-exclaim',
    label: '感叹号结尾',
    detail: '每条消息必须以感叹号「！」结尾',
    test: (text) => !/[!！]\s*$/.test(String(text ?? '').trim()),
  },
  {
    id: 'no-at',
    label: '不能艾特人',
    detail: '不能 @ 任何人',
    test: (text) => /@/.test(text),
  },
  {
    id: 'no-punctuation',
    label: '不能带标点',
    detail: '不能发任何标点（，。！？、；：等）',
    test: (text) => /[，。！？、；：,.!?;:]/.test(text),
  },
];

/** 随机抽一条规则；传入 random 便于测试。 */
export function pickRule(random = Math.random) {
  const index = Math.floor(random() * RULES.length) % RULES.length;
  return RULES[index];
}

/** 识别 `!怪谈`、`!怪谈 状态`、`!怪谈 结束`。 */
export function parseRuleRumorCommand(input) {
  const text = String(input ?? '').trim();
  const match = /^[!！]\s*怪谈(?:\s+([\s\S]+))?$/.exec(text);
  if (!match) return null;
  const arg = String(match[1] ?? '').trim();
  if (!arg || /^(开始|来|开)$/.test(arg)) return { action: 'start' };
  if (/^(结束|停|停止|收|收场)$/.test(arg)) return { action: 'stop' };
  if (/^(状态|进度|情况)$/.test(arg)) return { action: 'status' };
  return { action: 'help' };
}

/**
 * 开一轮。
 * @param {{ key?: string, startedBy?: string, startedByName?: string, rule?: object, now?: number, durationMs?: number }} options
 */
export function createRuleRound({
  key = '',
  startedBy = '',
  startedByName = '',
  rule,
  now = Date.now(),
  durationMs = RULE_ROUND_MS,
} = {}) {
  const duration = Math.min(RULE_MAX_ROUND_MS, Math.max(RULE_MIN_ROUND_MS, Number(durationMs) || RULE_ROUND_MS));
  return {
    key: String(key),
    rule: rule ?? pickRule(),
    startedBy: String(startedBy ?? ''),
    startedByName: cleanName(startedByName) || String(startedBy ?? ''),
    startedAt: now,
    endsAt: now + duration,
    durationMs: duration,
    finished: false,
    timer: null,
    messages: 0,
    lastUserId: null,
    lastAt: 0,
    names: new Map(),
    stats: new Map(),
  };
}

function cleanName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

function nameFor(round, userId) {
  return round.names.get(String(userId)) || String(userId || '某位群友');
}

function statFor(round, userId) {
  const id = String(userId);
  let stat = round.stats.get(id);
  if (!stat) {
    stat = { userId: id, messages: 0, violations: 0 };
    round.stats.set(id, stat);
  }
  return stat;
}

/**
 * 检查一条普通消息；返回 { violation, expired, skipped }。
 * 以 `!` / `！` / `/` 开头的命令不参与统计，避免 `!点歌` 把规则怪谈搅乱。
 */
export function checkRuleMessage(round, { userId, text, displayName, now = Date.now() } = {}) {
  if (!round || round.finished) return { skipped: true, expired: false, violation: false };
  if (now >= round.endsAt) return { skipped: false, expired: true, violation: false };
  const value = String(text ?? '').trim();
  if (!value) return { skipped: true, expired: false, violation: false };
  if (/^[!！/]/.test(value)) return { skipped: true, expired: false, violation: false };

  const id = String(userId ?? '');
  const stat = statFor(round, id);
  if (displayName) {
    const name = cleanName(displayName);
    if (name) round.names.set(id, name);
  }
  stat.messages += 1;
  round.messages += 1;

  const violation = Boolean(round.rule.test(value, {
    userId: id,
    lastUserId: round.lastUserId,
    lastAt: round.lastAt,
  }));
  if (violation) stat.violations += 1;
  round.lastUserId = id;
  round.lastAt = now;
  return { violation, expired: false, skipped: false };
}

/** 本轮战报。 */
export function summarizeRuleRound(round) {
  if (!round) return '🕯️ 规则怪谈：这轮没有记录。';
  const rows = [...round.stats.values()]
    .map((stat) => ({ ...stat, name: nameFor(round, stat.userId) }))
    .sort((a, b) => b.violations - a.violations || b.messages - a.messages || a.userId.localeCompare(b.userId));
  const totalViolations = rows.reduce((sum, row) => sum + row.violations, 0);
  const lines = [
    '🕯️ 规则怪谈 · 结算',
    `本轮规则：${round.rule.detail}`,
    `参与：${rows.length} 人 · 消息：${round.messages} 条`,
    `违规总数：${totalViolations} 次`,
  ];

  if (rows.length === 0) {
    lines.push('这轮没人说话，规则怪谈自动结束。');
    return lines.join('\n');
  }

  const top = rows.filter((row) => row.violations > 0);
  if (top.length > 0) {
    const shown = top.slice(0, 3).map((row) => `${row.name}（${row.violations} 次）`).join('、');
    lines.push(`违规最多：${shown}${top.length > 3 ? ` 等 ${top.length} 人` : ''}`);
    lines.push(`冠军：${top[0].name}，荣获“规则破坏王”。`);
  } else {
    lines.push('全员零违规，这届群友太自律了。');
  }

  const clean = rows.filter((row) => row.violations === 0);
  if (clean.length > 0) {
    lines.push(`零违规：${clean.slice(0, 5).map((row) => row.name).join('、')}${clean.length > 5 ? ' 等' : ''}`);
  }
  return lines.join('\n');
}

/** 开局文案。 */
export function formatRuleStart(round) {
  const minutes = Math.max(1, Math.round(round.durationMs / 60000));
  return [
    '🕯️ 群聊规则怪谈开始',
    `本轮规则：${round.rule.detail}`,
    `持续：${minutes} 分钟`,
    '违规会被记账，结束时结算；发「!怪谈 结束」可提前收场。',
  ].join('\n');
}

/** 进行中状态。 */
export function formatRuleStatus(round, now = Date.now()) {
  if (!round) return '当前没有进行中的规则怪谈。';
  const remain = Math.max(0, round.endsAt - now);
  const totalSeconds = Math.ceil(remain / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const rows = [...round.stats.values()]
    .map((stat) => ({ ...stat, name: nameFor(round, stat.userId) }))
    .filter((row) => row.violations > 0)
    .sort((a, b) => b.violations - a.violations)
    .slice(0, 3);
  const lines = [
    '🕯️ 规则怪谈进行中',
    `规则：${round.rule.detail}`,
    `剩余：${minutes} 分 ${String(seconds).padStart(2, '0')} 秒`,
    `参与：${round.stats.size} 人 · 消息：${round.messages} 条`,
  ];
  if (rows.length > 0) {
    lines.push(`当前违规：${rows.map((row) => `${row.name}（${row.violations} 次）`).join('、')}`);
  } else {
    lines.push('目前无人违规，继续保持。');
  }
  return lines.join('\n');
}

export const RULE_COMMAND_HELP = [
  '🕯️ 群聊规则怪谈',
  '!怪谈 —— 开一轮随机规则，默认 10 分钟',
  '!怪谈 状态 —— 看当前规则和违规情况',
  '!怪谈 结束 —— 提前结算（发起人或管理员）',
  '每轮随机一条规则，违规会被记账，结束时公布战报。',
].join('\n');
