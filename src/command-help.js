// 群友指令一览：`!qnhelp`（也支持全角 `！qnhelp`）直接列出当前所有普通用户可用的 `!` 指令。
// 不用 `!help`：群里别的机器人也用 `!help`，避免两个机器人抢答打架。
//
// 纯本地静态文案，不经过模型、不耗 token。新增或调整群友命令时同步更新
// USER_COMMANDS，scripts/test-command-help.mjs 会用各命令自己的解析器逐条自检，
// 防止帮助列表和真实可用的指令漂移。

export const HELP_COMMAND_RE = /^[!！]\s*qnhelp\s*$/i;

// scope: 'all' 表示群聊/私聊都可用；'group' 表示只能在群里用。
export const USER_COMMANDS = [
  { usage: '!qnhelp', description: '列出这份群友指令列表（全角 ！qnhelp 也行）', scope: 'all' },
  { usage: '!运势 / !抽签', description: '今日运势、抽签', scope: 'all' },
  { usage: '!点歌 歌名', description: '搜歌，回复数字选歌（0 取消）', scope: 'all' },
  { usage: '!嘴替 场景或原话', description: '生成三份嘴替文案', scope: 'all' },
  { usage: '!成分 [@某人]', description: '查看全群或某人的成分', scope: 'group' },
  { usage: '!热搜 / !热搜 状态', description: '查看本群热搜 / 自动推送状态', scope: 'group' },
  { usage: '!酒馆 [主题|状态|结束]', description: '开一局群聊酒馆或管理当前局', scope: 'group' },
  { usage: '!选 1/2/3', description: '推进酒馆剧情', scope: 'group' },
  { usage: '!怪谈 / !怪谈 状态 / !怪谈 结束', description: '开一轮规则怪谈或查看/结束', scope: 'group' },
];

export function isHelpCommand(input) {
  return HELP_COMMAND_RE.test(String(input ?? '').trim());
}

export function buildCommandHelpText({ imageEnabled = false } = {}) {
  const lines = [
    '🤖 强尼指令一览（群友可用）',
    '',
    ...USER_COMMANDS.map((item) => (
      `${item.usage} — ${item.description}${item.scope === 'group' ? '（群聊）' : ''}`
    )),
    '',
    '标记「群聊」的指令只能在群里用。',
  ];
  if (imageEnabled) lines.push('其他：摸@某人 — 摸头（不用 !，群聊）');
  return lines.join('\n');
}
