// 互动/游戏结果「接梗」识别：从群消息里识别游戏/互动类结果，
// 交给桥接把 AI 唤醒，由 AI 结合语境自己判断是否适合接梗。
// 默认不限定发送者；botIds / botNames 只是可选的白名单过滤器，方便只想盯某个机器人时使用。
//
// 只做纯文本识别；消息快照、唤醒调度与提示词仍由 bridge.js 负责。

export const BOT_RIFF_KINDS = Object.freeze({
  duel: '决斗',
  dice: '幸运骰子投票',
  game: '游戏结算'
});

const DEFAULT_COOLDOWN_MS = 60000;

// 结果消息的判定。顺序无关，先过排除规则。
const RESULT_RULES = [
  { kind: 'duel', re: /决斗开始|胜利者|失败者|中弹倒地|率先拔枪|平局/ },
  { kind: 'dice', re: /投票结果|掷出了|以\s*\d+\s*票胜出/ },
  { kind: 'game', re: /(?:本局|对局|游戏|回合)\s*(?:结果|结束|结算)|结算(?:结果)?\s*[:：]|(?:胜者|获胜者|赢家|冠军)\s*[:：]/ }
];

// 发起/提示/查询类消息不是结果，避免把「发起了决斗」「幸运骰子投票 | …候选…」
// 这种等待参与的消息也当成结果唤醒。
const NON_RESULT_RE = /发起了决斗|接受挑战|等待应战者|幸运骰子投票(?!结果)|服务器状态查询|已投给|投票\s*\|/;

// 敏感场景硬排除：婚恋/配对/暧昧类内容一律不接，哪怕命中了内置或自定义规则。
const SENSITIVE_RE = /娶|嫁给|嫁人|嫁了|出嫁|结婚|婚礼|求婚|离婚|洞房|夫妻|情侣|处\s*cp|组\s*cp|cpdd|表白|奔现/i;

function cleanStringList(value, { max = 50 } = {}) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const s = String(item ?? '').trim();
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeBotRiffConfig(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const cooldown = Number(src.cooldownMs);
  const botIds = cleanStringList(src.botIds, { max: 50 }).map((s) => s.replace(/^@/, '')).filter((s) => /^\d+$/.test(s));
  const botNames = cleanStringList(src.botNames, { max: 50 });
  const extraPatterns = cleanStringList(src.extraPatterns, { max: 20 });
  const blockedPatterns = cleanStringList(src.blockedPatterns, { max: 20 });
  return {
    enabled: src.enabled === true,
    botIds: [...new Set(botIds)],
    botNames,
    cooldownMs: Number.isFinite(cooldown) ? Math.min(3600000, Math.max(0, Math.round(cooldown))) : DEFAULT_COOLDOWN_MS,
    extraPatterns,
    blockedPatterns
  };
}

export function isBotRiffSender(config, sender, userId) {
  const cfg = normalizeBotRiffConfig(config);
  // 没有配置任何白名单时默认允许任何发送者：只看消息场景，不绑定具体机器人。
  if (cfg.botIds.length === 0 && cfg.botNames.length === 0) return true;
  const uid = String(userId ?? '').trim();
  if (uid && cfg.botIds.includes(uid)) return true;
  const name = String(sender ?? '').trim().toLowerCase();
  if (name && cfg.botNames.some((n) => n.toLowerCase() === name)) return true;
  return false;
}

/**
 * 判断一条消息是不是互动/游戏「结果」消息。
 * 返回 kind（duel/dice/game/custom）或 null；敏感场景与命中忽略规则的返回 null。
 */
export function classifyBotRiffResult(text, extraPatterns = [], blockedPatterns = []) {
  const plain = String(text ?? '');
  if (!plain.trim()) return null;
  if (NON_RESULT_RE.test(plain)) return null;
  if (SENSITIVE_RE.test(plain)) return null;
  const blocks = Array.isArray(blockedPatterns) ? blockedPatterns : [];
  for (const pattern of blocks) {
    try {
      const re = pattern instanceof RegExp ? pattern : new RegExp(String(pattern), 'u');
      if (re.test(plain)) return null;
    } catch {
      // 配置里的坏正则忽略。
    }
  }
  for (const rule of RESULT_RULES) {
    if (rule.re.test(plain)) return rule.kind;
  }
  const extras = Array.isArray(extraPatterns) ? extraPatterns : [];
  for (const pattern of extras) {
    try {
      const re = pattern instanceof RegExp ? pattern : new RegExp(String(pattern), 'u');
      if (re.test(plain)) return 'custom';
    } catch {
      // 配置里的坏正则忽略，不影响内置规则。
    }
  }
  return null;
}

export function isSensitiveBotRiffText(text) {
  return SENSITIVE_RE.test(String(text ?? ''));
}

export function botRiffKindLabel(kind) {
  return BOT_RIFF_KINDS[String(kind ?? '')] || '互动游戏';
}
