// 群友指令一览：纯函数测试 + 夹具端到端测试（真实 handleIncoming 分支）。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';
import {
  USER_COMMANDS,
  buildCommandHelpText,
  isHelpCommand,
} from '../src/command-help.js';
import { parseFortuneCommand } from '../src/fortune.js';
import { parseSongCommand } from '../src/song-request.js';
import { parseQuipCommand } from '../src/quip.js';
import { parseIngredientCommand } from '../src/ingredient.js';
import { parseHotSearchCommand } from '../src/hot-search.js';
import { parseTavernChoice, parseTavernCommand } from '../src/tavern.js';
import { parseRuleRumorCommand } from '../src/rule-rumor.js';

// ── 解析：!qnhelp（含全角！、大小写）；单独一个 ! 和 !help 不再触发 ────────
for (const text of ['!qnhelp', '！qnhelp', '!QNHELP', ' ！qnhelp ', '! qnhelp']) {
  assert.ok(isHelpCommand(text), `应识别为帮助指令：${JSON.stringify(text)}`);
}
for (const text of ['', '!', '！', 'help', 'qnhelp', '!help', '！help', '!HELP', '!帮助', '!指令', '!命令', '!菜单', '!help me', '!qnhelp me', '!运势', '!点歌 help']) {
  assert.ok(!isHelpCommand(text), `不应识别为帮助指令：${JSON.stringify(text)}`);
}

// ── 文案：列表必须覆盖所有登记的用户指令 ───────────────────────────────
const plain = buildCommandHelpText();
for (const item of USER_COMMANDS) {
  assert.ok(plain.includes(item.usage), `帮助文案应包含 ${item.usage}`);
}
assert.ok(plain.includes('🤖 强尼指令一览（群友可用）'));
assert.ok(!plain.includes('摸@某人'), '未开启图片功能时不应列出摸头');
assert.ok(buildCommandHelpText({ imageEnabled: true }).includes('摸@某人 — 摸头'));

// ── 防漂移：帮助列表里的每条指令都必须能被对应模块的解析器识别 ─────────
const samples = [
  ['!qnhelp', isHelpCommand],
  ['！qnhelp', isHelpCommand],
  ['!运势', parseFortuneCommand],
  ['!抽签', parseFortuneCommand],
  ['!点歌 晴天', parseSongCommand],
  ['!嘴替 加班', parseQuipCommand],
  ['!成分', parseIngredientCommand],
  ['!热搜', parseHotSearchCommand],
  ['!热搜 状态', parseHotSearchCommand],
  ['!酒馆', parseTavernCommand],
  ['!酒馆 状态', parseTavernCommand],
  ['!酒馆 结束', parseTavernCommand],
  ['!选 1', parseTavernChoice],
  ['!怪谈', parseRuleRumorCommand],
  ['!怪谈 状态', parseRuleRumorCommand],
  ['!怪谈 结束', parseRuleRumorCommand],
];
for (const [input, parser] of samples) {
  assert.ok(parser(input), `帮助列表中的指令解析失败：${input}`);
}

// ── 端到端：群聊 !qnhelp 由桥接直接回复，不进入模型 ─────────────────────
const h = await bridgeHarness();
const baseEvent = {
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  user_id: 789,
  self_id: 999,
  sender: { user_id: 789, nickname: '群友' },
};
const groupSend = (text, messageId) => h.handleIncoming('group', 456, {
  ...baseEvent,
  message_id: messageId,
  message: [{ type: 'text', data: { text } }],
  raw_message: text,
}, h.cfg);
try {
  await groupSend('!qnhelp', 3001);
  const first = h.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('强尼指令一览'));
  assert.ok(first, '发送 !qnhelp 应收到指令一览');
  for (const expected of ['!qnhelp', '!运势', '!点歌', '!嘴替', '!成分', '!热搜', '!酒馆', '!选', '!怪谈']) {
    assert.ok(first.text.includes(expected), `指令一览应包含 ${expected}`);
  }
  assert.ok(!first.text.includes('!热搜 开'), '管理员专用的热搜开关不应列给普通用户');
  assert.equal(h.calls.prompts.length, 0, '指令一览不应进入模型');

  await groupSend('！qnhelp', 3002);
  const second = h.calls.sent.filter((item) => typeof item.text === 'string' && item.text.includes('强尼指令一览')).at(-1);
  assert.equal(second.text, first.text, '!qnhelp 与 ！qnhelp 应返回同一份列表');
  assert.equal(h.calls.prompts.length, 0, '！qnhelp 不应进入模型');

  // 私聊同样可用。
  await h.handleIncoming('private', 123, {
    ...baseEvent,
    message_type: 'private',
    group_id: undefined,
    user_id: 123,
    sender: { user_id: 123, nickname: '管理员' },
    message_id: 3003,
    message: [{ type: 'text', data: { text: '！qnhelp' } }],
    raw_message: '！qnhelp',
  }, h.cfg);
  const privateHelp = h.calls.sent.filter((item) => typeof item.text === 'string' && item.text.includes('强尼指令一览')).at(-1);
  assert.ok(privateHelp, '私聊发送 ！qnhelp 也应收到指令一览');
} finally {
  await h.close();
}

// 图片功能关闭时，帮助列表不提示无法使用的摸头。
const hDisabled = await bridgeHarness({ config: { socialV2: { image: { enabled: false } } } });
try {
  await hDisabled.handleIncoming('group', 456, {
    ...baseEvent,
    message_id: 3004,
    message: [{ type: 'text', data: { text: '!qnhelp' } }],
    raw_message: '!qnhelp',
  }, hDisabled.cfg);
  const notice = hDisabled.calls.sent.find((item) => typeof item.text === 'string' && item.text.includes('强尼指令一览'));
  assert.ok(notice, '应收到指令一览');
  assert.ok(!notice.text.includes('摸@某人'), '图片功能关闭时不应列出摸头');
} finally {
  await hDisabled.close();
}

console.log('PASS !qnhelp / ！qnhelp → 列出所有群友可用指令，不经过模型；! / ！ / !help 不触发；图片关闭时不提示摸头');
