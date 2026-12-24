// 群聊酒馆：一个纯本地的多人文字冒险。
//
// 不接模型、不烧 token：场景由主题词库 + 确定性随机数生成，选择会影响四项属性，
// 第 6 幕进入结局。桥接只负责把文本发到群里、记住当前这局的状态。

export const TAVERN_TTL_MS = 30 * 60 * 1000;
export const TAVERN_MAX_TURNS = 6;

const STAT_KEYS = ['courage', 'empathy', 'luck', 'reputation'];
const STAT_NAMES = {
  courage: '勇气',
  empathy: '共情',
  luck: '运气',
  reputation: '声望',
};

const THEMES = [
  {
    id: 'late',
    name: '深夜酒馆',
    aliases: ['深夜', '午夜', '默认', '酒馆'],
    intro: '凌晨一点，街角的酒馆还亮着灯。推门进去，风铃响了一声，所有声音都停了半拍。',
    places: ['吧台最里面的位置', '靠窗的卡座', '半地下室', '后巷门口'],
    characters: ['穿风衣的女人', '打瞌睡的老头', '戴面具的调酒师', '抱着纸箱的年轻人'],
    hooks: [
      '把一张旧照片推到你面前',
      '压低声音说今晚别走',
      '问你有没有见过一个没有影子的人',
      '把门反锁后坐到你对面',
    ],
    props: ['一杯没动过的酒', '一把生锈的钥匙', '一张写着坐标的纸巾', '半张被撕掉的照片'],
  },
  {
    id: 'cyber',
    name: '赛博酒馆',
    aliases: ['赛博', '未来', '霓虹', '科幻'],
    intro: '雨下了三天，霓虹把水洼染成紫色。这家没有招牌的酒馆，只接待不想被系统记录的人。',
    places: ['霓虹灯坏了一半的卡座', '义体维修间改的吧台', '地下二层的面馆', '雨棚下的自动贩卖机旁'],
    characters: ['少了半张脸的仿生人', '穿雨衣的信使', '正在充电的调酒师', '兜售记忆碎片的小孩'],
    hooks: [
      '把一块发烫的芯片推给你',
      '说自己的记忆被人改过',
      '问你买不买一段不属于你的童年',
      '突然拔掉了自己的充电线',
    ],
    props: ['一杯泛着蓝光的酒', '一枚没有编号的硬币', '一段循环播放的广告', '一张被烧掉一半的门禁卡'],
  },
  {
    id: 'wuxia',
    name: '江湖客栈',
    aliases: ['武侠', '江湖', '客栈', '古风'],
    intro: '边城的雪落了一夜，客栈里只剩最后一盏灯。店小二趴在柜台后打盹，楼梯上传来脚步声。',
    places: ['客栈二楼靠窗的位置', '后院马厩旁', '地窖改的酒窖', '城门外的破庙'],
    characters: ['戴斗笠的刀客', '算账的老板娘', '断了一条手臂的说书人', '抱着剑打盹的姑娘'],
    hooks: [
      '把一封没有署名的信推到你面前',
      '说今晚有人要劫镖',
      '问你敢不敢喝这碗断头酒',
      '把剑横在桌上等你开口',
    ],
    props: ['一坛没开封的女儿红', '半块虎符', '一张画着路线的羊皮纸', '一枚带血的铜钱'],
  },
];

const CHOICE_TEMPLATES = [
  {
    label: '追问下去',
    stat: 'courage',
    outcome: (ctx) => `你盯着${ctx.character}的眼睛追问。${ctx.character}沉默了几秒，把${ctx.prop}往你这边推了推，说：“今晚别相信穿制服的人。”`,
  },
  {
    label: '先装傻，观察四周',
    stat: 'luck',
    outcome: (ctx) => `你假装没听懂，低头抿了一口酒。余光里，${ctx.place}的灯闪了两下，${ctx.prop}底下压着一张纸条。`,
  },
  {
    label: '请对方喝一杯',
    stat: 'empathy',
    outcome: (ctx) => `你朝吧台招了招手，给${ctx.character}添了一杯。对方紧绷的肩膀松下来，低声说：“你是今晚第一个不急着走的人。”`,
  },
  {
    label: '拍桌亮明身份',
    stat: 'reputation',
    outcome: (ctx) => `你把手按在桌上，报出一个名字。${ctx.place}忽然安静了半秒，${ctx.character}看你的眼神变了：“原来是你。”`,
  },
];

const ENDINGS = {
  courage: {
    title: '推门的人',
    text: '你推开了酒馆最里面那扇从不对外打开的门。门后没有怪物，只有一条更长的走廊。你走了进去，身后的灯一盏一盏亮起来。',
  },
  empathy: {
    title: '最后一杯',
    text: '打烊时，所有客人都把杯子推到你面前。你没有问他们的名字，他们也没有问你的。但从这一夜起，这家酒馆有了一个新的规矩：最后一杯，永远免费。',
  },
  luck: {
    title: '捡到明天',
    text: '你在门口捡到一张明天的车票，终点站一栏是空的。你把它揣进口袋，决定明天再想。反正今晚，你哪儿也不去。',
  },
  reputation: {
    title: '这条街的传说',
    text: '第二天，这条街上多了一个传说：有个人在酒馆里报出一个名字，让所有人都安静了半秒。没人记得那个名字，但所有人都记得那半秒。',
  },
};

function hashString(value) {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function makeRng(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function pick(list, rng) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function shuffled(list, rng) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function resolveTheme(query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return { theme: THEMES[0], matched: true };
  const found = THEMES.find((theme) => theme.id === q || theme.name === q || theme.aliases.some((alias) => alias.toLowerCase() === q));
  if (found) return { theme: found, matched: true };
  const partial = THEMES.find((theme) => theme.name.includes(q) || theme.aliases.some((alias) => alias.includes(q) || q.includes(alias)));
  return partial ? { theme: partial, matched: true } : { theme: THEMES[0], matched: false };
}

function buildScene(session, rng) {
  const theme = session.theme;
  const place = pick(theme.places, rng);
  const character = pick(theme.characters, rng);
  const hook = pick(theme.hooks, rng);
  const prop = pick(theme.props, rng);
  const choices = shuffled(CHOICE_TEMPLATES, rng).slice(0, 3).map((choice, index) => ({
    ...choice,
    id: index + 1,
    context: { place, character, prop },
  }));
  return {
    turn: session.turn,
    place,
    character,
    prop,
    text: `【第${session.turn}幕 · ${place}】\n${character}${hook}。桌上还放着${prop}。`,
    choices,
  };
}

function formatChoices(scene) {
  return scene.choices.map((choice) => `${choice.id}. ${choice.label}`).join('\n');
}

function finalize(session) {
  session.finished = true;
  let winner = STAT_KEYS[0];
  for (const stat of STAT_KEYS) {
    if ((session.stats[stat] ?? 0) > (session.stats[winner] ?? 0)) winner = stat;
  }
  const ending = ENDINGS[winner] ?? ENDINGS.courage;
  return {
    title: ending.title,
    stat: winner,
    text: `【结局 · ${ending.title}】\n${ending.text}\n\n本局共 ${TAVERN_MAX_TURNS} 幕。发 !酒馆 可以再开一局。`,
  };
}

export function listTavernThemes() {
  return THEMES.map((theme) => `${theme.name}（!酒馆 ${theme.aliases[0]}）`).join('、');
}

export function parseTavernCommand(input) {
  const match = /^[!！]\s*酒馆(?:\s+([\s\S]+))?$/.exec(String(input ?? '').trim());
  if (!match) return null;
  const arg = String(match[1] ?? '').trim();
  if (!arg) return { kind: 'open', themeQuery: '' };
  if (['结束', '打烊', '关', '退出'].includes(arg)) return { kind: 'close' };
  if (['状态', '面板', '进度'].includes(arg)) return { kind: 'status' };
  if (['主题', '主题列表'].includes(arg)) return { kind: 'themes' };
  if (['帮助', 'help', '用法'].includes(arg)) return { kind: 'help' };
  return { kind: 'open', themeQuery: arg };
}

export function parseTavernChoice(input) {
  const match = /^[!！]\s*选(?:择)?\s*([1-3])\s*$/.exec(String(input ?? '').trim());
  return match ? Number(match[1]) : null;
}

export function getTavernHelp() {
  return [
    '🍺 群聊酒馆',
    '!酒馆 开局（默认深夜酒馆）',
    `!酒馆 赛博 / 武侠 换主题：${listTavernThemes()}`,
    '!选 1 / 2 / 3 推进剧情',
    '!酒馆 状态 看面板；!酒馆 结束 打烊',
    `每局 ${TAVERN_MAX_TURNS} 幕，选择会影响结局。`,
  ].join('\n');
}

export function createTavern({ key, userId, displayName, themeQuery = '', now = Date.now() } = {}) {
  const { theme, matched } = resolveTheme(themeQuery);
  const session = {
    key,
    userId: String(userId ?? ''),
    displayName: String(displayName ?? '某位群友').slice(0, 24),
    theme,
    themeMatched: matched,
    turn: 1,
    stats: { courage: 0, empathy: 0, luck: 0, reputation: 0 },
    history: [],
    createdAt: now,
    updatedAt: now,
    finished: false,
    scene: null,
    lastChoice: null,
  };
  session.scene = buildScene(session, makeRng(hashString(`${key}:${theme.id}:${now}:${userId}`)));
  return session;
}

export function formatTavernIntro(session) {
  const lines = [
    `🍺 ${session.theme.name}开门了。`,
    session.theme.intro,
    '',
    session.scene.text,
    '',
    formatChoices(session.scene),
    '',
    '回复 !选 1 / 2 / 3 继续；!酒馆 状态 看面板，!酒馆 结束 打烊。',
  ];
  if (session.themeMatched === false) {
    lines.splice(1, 0, `（没找到这个主题，先按默认的「${session.theme.name}」开一局。）`);
  }
  return lines.join('\n');
}

export function formatTavernStatus(session) {
  const lines = [
    `🍺 ${session.theme.name} · 第 ${session.turn}/${TAVERN_MAX_TURNS} 幕`,
    `勇气 ${session.stats.courage} · 共情 ${session.stats.empathy} · 运气 ${session.stats.luck} · 声望 ${session.stats.reputation}`,
  ];
  if (session.lastChoice) {
    lines.push(`上次选择：${session.lastChoice.label}（${STAT_NAMES[session.lastChoice.stat]}+1）`);
  } else {
    lines.push('还没做选择。');
  }
  if (session.scene && !session.finished) {
    lines.push('', session.scene.text, '', formatChoices(session.scene));
  }
  return lines.join('\n');
}

export function formatTavernClose(session) {
  let top = STAT_KEYS[0];
  for (const stat of STAT_KEYS) {
    if ((session.stats[stat] ?? 0) > (session.stats[top] ?? 0)) top = stat;
  }
  return [
    `🍺 你起身离开${session.theme.name}，门在身后轻轻合上。`,
    `本局共 ${Math.max(0, session.turn - 1)} 幕：勇气 ${session.stats.courage} · 共情 ${session.stats.empathy} · 运气 ${session.stats.luck} · 声望 ${session.stats.reputation}。`,
    `最突出的是「${STAT_NAMES[top]}」。发 !酒馆 可以再开一局。`,
  ].join('\n');
}

export function chooseTavern(session, choiceId, { now = Date.now() } = {}) {
  if (!session || session.finished) {
    return { error: '这局酒馆已经打烊了，发 !酒馆 再开一局。' };
  }
  const choice = session.scene?.choices?.find((item) => item.id === Number(choiceId));
  if (!choice) {
    return { error: `没有第 ${choiceId} 个选项，回复 !选 1 / 2 / 3。` };
  }
  session.stats[choice.stat] = (session.stats[choice.stat] ?? 0) + 1;
  session.history.push({
    turn: session.turn,
    choice: choice.label,
    stat: choice.stat,
    at: now,
  });
  if (session.history.length > 24) session.history.splice(0, session.history.length - 24);
  session.lastChoice = { label: choice.label, stat: choice.stat };
  session.updatedAt = now;

  const outcome = choice.outcome(choice.context);
  session.turn += 1;
  if (session.turn > TAVERN_MAX_TURNS) {
    const ending = finalize(session);
    return {
      text: `你选择：${choice.label}\n${outcome}\n\n${ending.text}`,
      finished: true,
      ending,
    };
  }
  session.scene = buildScene(session, makeRng(hashString(`${session.key}:${session.theme.id}:${session.createdAt}:${session.turn}`)));
  return {
    text: `你选择：${choice.label}\n${outcome}\n\n${session.scene.text}\n\n${formatChoices(session.scene)}`,
    finished: false,
    scene: session.scene,
  };
}
