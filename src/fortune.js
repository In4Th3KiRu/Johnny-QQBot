// 今日运势 / 抽签：纯本地、确定性生成，不联网、不烧模型 token。
//
// 设计要点：
//   · 同一个人在同一天（北京时间）拿到同一份结果，刷新/重复发送不会变；
//   · 不同人、不同天由 QQ 号 + 日期做种，结果自然分散；
//   · 文案全部是本地词库，不调用外部接口，也不会被外部文本污染；
//   · 「运势」和「抽签」共用同一份结果，避免同一天出现「大吉 + 下签」这种矛盾。

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

const LEVELS = [
  {
    key: 'great', label: '大吉', min: 90, max: 99, weight: 8,
    advice: '今天适合把想了很久的事往前推一步，主动一点，好消息在路上。',
  },
  {
    key: 'good', label: '吉', min: 76, max: 89, weight: 24,
    advice: '顺着自己的节奏走，不用抢，今天会有小惊喜。',
  },
  {
    key: 'small', label: '小吉', min: 62, max: 75, weight: 30,
    advice: '别急着要结果，先把眼前的小事做好，运气会慢慢站到你这边。',
  },
  {
    key: 'flat', label: '平', min: 45, max: 61, weight: 26,
    advice: '今天适合稳一点，少做重大决定，把状态养回来。',
  },
  {
    key: 'low', label: '小凶', min: 30, max: 44, weight: 12,
    advice: '遇到卡壳就先停一停，别跟自己较劲，缓一缓反而顺。',
  },
];

const STICK_BY_LEVEL = {
  great: '上上签',
  good: '上签',
  small: '中签',
  flat: '中签',
  low: '下签',
};

const STICKS = {
  上上签: [
    {
      poem: '云开月出照前程，好事今朝次第生。',
      reading: '压着的事会松动，主动开口、主动伸手，今天容易等到回音。',
    },
    {
      poem: '春风得意马蹄疾，一日看尽长安花。',
      reading: '状态在线，适合把最想做的事排到前面，别把好时候浪费在犹豫上。',
    },
    {
      poem: '柳暗花明春事深，前村喜见杏成林。',
      reading: '以为走不通的地方会露出新路，耐心一点，转机就在附近。',
    },
  ],
  上签: [
    {
      poem: '守得云开见月明，静待花开会有时。',
      reading: '不用急着证明什么，把手上的事做扎实，结果会自己出现。',
    },
    {
      poem: '船到桥头自然直，车到山前必有路。',
      reading: '今天的运气偏向「顺其自然」，越放松越容易接住机会。',
    },
    {
      poem: '好风凭借力，送我上青云。',
      reading: '适合借力：找人帮忙、问一句、搭个便车，都比自己硬扛省劲。',
    },
  ],
  中签: [
    {
      poem: '平常心是道，顺其自然行。',
      reading: '没有大起大落，按部就班就是最好的策略，别自己给自己加戏。',
    },
    {
      poem: '不急不缓，刚刚好。',
      reading: '今天适合处理琐事、收尾、整理；把桌面和心情都清一清。',
    },
    {
      poem: '半山明月半山云，一半晴明一半阴。',
      reading: '有顺有堵都正常，别因为一件小事给一整天下结论。',
    },
  ],
  下签: [
    {
      poem: '山重水复疑无路，柳暗花明又一村。',
      reading: '不是坏结果，只是提醒你今天别硬冲；缓一缓，转机在后面。',
    },
    {
      poem: '退一步海阔天空，忍一时风平浪静。',
      reading: '遇到争执先别接话，少说一句能省掉很多麻烦。',
    },
    {
      poem: '留得青山在，不怕没柴烧。',
      reading: '今天适合保底、止损、休息；把力气留给明天，不算输。',
    },
  ],
};

const GOOD_THINGS = [
  '听歌', '摸鱼', '早睡', '散步', '喝奶茶', '晒太阳', '整理桌面',
  '给朋友发消息', '学点新东西', '开黑', '存钱', '清缓存', '吃顿好的',
  '发呆', '复盘', '早点回家', '夸自己一句', '把待办划掉一项',
];

const BAD_THINGS = [
  '熬夜', '冲动消费', '跟人抬杠', '空腹喝咖啡', '已读不回', '立flag',
  '抽卡', '借钱', '久坐', '反复刷消息', '临时改需求', '把话说太满',
  '和自己较劲', '拖延', '深夜下单', '翻旧账', '替别人做决定',
];

const COLORS = [
  '海盐蓝', '番茄红', '薄荷绿', '奶油白', '葡萄紫', '焦糖棕',
  '雾霾灰', '柠檬黄', '樱花粉', '深海蓝', '抹茶绿', '落日橙',
];

const LUCKY_SONGS = [
  { title: '晴天', artist: '周杰伦' },
  { title: '平凡之路', artist: '朴树' },
  { title: '海阔天空', artist: 'Beyond' },
  { title: '小幸运', artist: '田馥甄' },
  { title: '夜空中最亮的星', artist: '逃跑计划' },
  { title: '稻香', artist: '周杰伦' },
  { title: '起风了', artist: '买辣椒也用券' },
  { title: '光年之外', artist: '邓紫棋' },
  { title: '漠河舞厅', artist: '柳爽' },
  { title: '这世界那么多人', artist: '莫文蔚' },
  { title: '路过人间', artist: '郁可唯' },
  { title: '想见你想见你想见你', artist: '八三夭' },
  { title: 'Last Dance', artist: '伍佰 & China Blue' },
  { title: '成都', artist: '赵雷' },
  { title: '南山南', artist: '马頔' },
  { title: '后来', artist: '刘若英' },
  { title: '温柔', artist: '五月天' },
  { title: '如愿', artist: '王菲' },
  { title: '孤勇者', artist: '陈奕迅' },
  { title: '若是月亮还没来', artist: '王宇宙Leto / 乔浚丞' },
];

/** 北京时间的 YYYY-MM-DD；不依赖宿主机时区。 */
export function todayKey(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return todayKey(new Date());
  return new Date(date.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

function formatDateLabel(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey ?? ''));
  if (!match) return String(dateKey ?? '');
  return `${Number(match[2])}月${Number(match[3])}日`;
}

function hashString(input) {
  let hash = 0x811c9dc5;
  const text = String(input ?? '');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(levels, random) {
  const total = levels.reduce((sum, level) => sum + level.weight, 0);
  let roll = random() * total;
  for (const level of levels) {
    roll -= level.weight;
    if (roll < 0) return level;
  }
  return levels[levels.length - 1];
}

function pickUnique(list, count, random) {
  const pool = list.slice();
  const picked = [];
  const limit = Math.min(count, pool.length);
  while (picked.length < limit) {
    const index = Math.floor(random() * pool.length);
    picked.push(pool.splice(index, 1)[0]);
  }
  return picked;
}

/**
 * 生成某人在某天的确定性运势。
 * @param {{ userId?: string|number, dateKey?: string, now?: Date }} options
 */
export function buildFortune({ userId = '', dateKey, now = new Date() } = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey ?? '')) ? String(dateKey) : todayKey(now);
  const id = String(userId ?? '').trim() || 'anonymous';
  const random = mulberry32(hashString(`${id}\u0000${day}`));

  const level = pickWeighted(LEVELS, random);
  const score = level.min + Math.floor(random() * (level.max - level.min + 1));
  const good = pickUnique(GOOD_THINGS, 2, random);
  const bad = pickUnique(BAD_THINGS, 2, random);
  const color = COLORS[Math.floor(random() * COLORS.length)];
  const number = 1 + Math.floor(random() * 9);
  const song = LUCKY_SONGS[Math.floor(random() * LUCKY_SONGS.length)];
  const stickLabel = STICK_BY_LEVEL[level.key];
  const stickPool = STICKS[stickLabel];
  const stick = stickPool[Math.floor(random() * stickPool.length)];

  return {
    dateKey: day,
    userId: id,
    level: { key: level.key, label: level.label },
    score,
    good,
    bad,
    color,
    number,
    song: { ...song },
    stick: { label: stickLabel, poem: stick.poem, reading: stick.reading },
    advice: level.advice,
  };
}

/** 识别 `!运势` / `!今日运势` / `!抽签` / `!求签` / `!今日签`。 */
export function parseFortuneCommand(input) {
  const text = String(input ?? '').trim();
  const match = /^[!！]\s*(今日运势|运势|抽签|求签|今日签)$/.exec(text);
  if (!match) return null;
  return { kind: match[1] === '抽签' || match[1] === '求签' ? 'stick' : 'fortune' };
}

/** 完整运势：等级、指数、宜忌、幸运色/数字/歌、今日签。 */
export function formatFortune(fortune) {
  const dateLabel = formatDateLabel(fortune?.dateKey);
  return [
    `🔮 今日运势 · ${dateLabel}`,
    `你今天的运势：${fortune.level.label} · ${fortune.score}/100`,
    `宜：${fortune.good.join('、')}`,
    `忌：${fortune.bad.join('、')}`,
    `幸运色：${fortune.color}`,
    `幸运数字：${fortune.number}`,
    `幸运歌：《${fortune.song.title}》 — ${fortune.song.artist}`,
    `今日签：${fortune.stick.label}`,
    `“${fortune.stick.poem}”`,
    `解签：${fortune.stick.reading}`,
    `今日建议：${fortune.advice}`,
    '（同一人同一天结果固定，仅供娱乐）',
  ].join('\n');
}

/** 只抽签：签等、签诗、解签、宜忌。 */
export function formatStick(fortune) {
  const dateLabel = formatDateLabel(fortune?.dateKey);
  return [
    `🎋 今日抽签 · ${dateLabel}`,
    `你抽到：${fortune.stick.label}`,
    `“${fortune.stick.poem}”`,
    `解签：${fortune.stick.reading}`,
    `宜：${fortune.good.join('、')}`,
    `忌：${fortune.bad.join('、')}`,
    `今日建议：${fortune.advice}`,
    '（同一人同一天结果固定，仅供娱乐）',
  ].join('\n');
}

export const FORTUNE_COMMAND_HINT = '用法：!运势 或 !抽签，例如：!运势';
