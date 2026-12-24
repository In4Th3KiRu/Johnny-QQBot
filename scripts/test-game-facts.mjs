import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseBeijingTime,
  formatBeijingTime,
  normalizeSources,
  upsertGameFact,
  searchGameFacts,
  buildGameFactsContext,
  loadGameFacts,
  saveGameFacts,
  factDedupeKey,
} from '../src/game-facts.js';

// 时间解析：无时区按北京时间，24:00 按次日 00:00
assert.equal(formatBeijingTime(parseBeijingTime('2026-12-18 02:00')), '2026-12-18 02:00');
assert.equal(parseBeijingTime('2026-12-18 02:00'), '2026-12-17T18:00:00.000Z');
assert.equal(parseBeijingTime('2027-01-07 24:00'), '2027-01-07T16:00:00.000Z');
assert.equal(formatBeijingTime(parseBeijingTime('2026-12-18T02:00:00+08:00')), '2026-12-18 02:00');
assert.equal(parseBeijingTime('not-a-date'), '');

// 来源规范化：仅 http(s)，去重，标记优先站点
const srcs = normalizeSources([
  'https://www.gamersky.com/news/202612/2272993.shtml',
  { url: 'https://www.xiaoheihe.cn/app/bbs/link/199892268', name: '' },
  'https://www.gamersky.com/news/202612/2272993.shtml',
  'javascript:alert(1)',
  { url: 'https://example.com/a', name: '其他站' },
]);
assert.equal(srcs.length, 3);
assert.equal(srcs[0].preferred, true);
assert.equal(srcs[0].name, '游民星空');
assert.equal(srcs[1].name, '小黑盒');
assert.equal(srcs[2].preferred, false);

// 新增 + 去重合并 + revision 递增
let entries = [];
const now = new Date('2026-12-20T05:30:00Z');
const r1 = upsertGameFact(entries, {
  game: 'Steam', event: '2026 冬季特卖', platform: 'Steam 全站',
  startAt: '2026-12-18 02:00', endAt: '2027-01-05 02:00',
  discount: '全站季节性大促', statement: 'Steam 2026 冬季特卖 12 月 18 日 02:00 开始',
  sources: ['https://www.gamersky.com/news/202612/2272993.shtml'],
}, { now });
assert.equal(r1.created, true);
entries = r1.entries;
const r2 = upsertGameFact(entries, {
  game: 'Steam', event: '2026 冬季特卖', platform: 'Steam 全站',
  sources: ['https://www.3dmgame.com/news/202612/3963199.html'],
}, { now });
assert.equal(r2.created, false);
assert.equal(r2.fact.revision, 2);
assert.equal(r2.fact.sources.length, 2);
assert.equal(r2.fact.discount, '全站季节性大促');
entries = r2.entries;

// 不同平台分开存
const r3 = upsertGameFact(entries, {
  game: '黑神话：悟空', event: '2026 冬季特卖', platform: 'PlayStation Store、微软商店、Epic',
  startAt: '2026-12-21 00:00', endAt: '2027-01-07 24:00',
  discount: '全平台七折', statement: 'PS/微软/Epic 档期 12-21 至 1-7 24:00',
  sources: ['https://www.gamersky.com/news/202612/2273229.shtml'],
}, { now });
entries = r3.entries;
const r4 = upsertGameFact(entries, {
  game: '黑神话：悟空', event: '2026 冬季特卖', platform: 'Steam、WeGame',
  startAt: '2026-12-18 02:00', endAt: '2027-01-05 02:00',
  discount: '全平台七折', statement: 'Steam/WeGame 档期 12-18 至 1-5',
  sources: ['https://www.xiaoheihe.cn/app/bbs/link/199903227'],
}, { now });
entries = r4.entries;
assert.equal(entries.length, 3);
assert.notEqual(factDedupeKey(r3.fact), factDedupeKey(r4.fact));

// 检索：按游戏/活动/平台关键词
const found = searchGameFacts(entries, { q: '黑神话', now: now.getTime() });
assert.equal(found.length, 2);
const foundSteam = searchGameFacts(entries, { q: '冬促', now: now.getTime() });
assert.equal(foundSteam.length, 0); // 只匹配字面，避免幻觉式匹配
const foundSale = searchGameFacts(entries, { q: '冬季特卖', now: now.getTime() });
assert.equal(foundSale.length, 3);

// 注入块：包含统一口径提示与条目
const block = buildGameFactsContext(entries, 6, { now: now.getTime() });
assert.match(block, /全群统一游戏资讯口径/);
assert.match(block, /Steam 2026 冬季特卖/);
assert.match(block, /黑神话：悟空 · 2026 冬季特卖/);
assert.match(block, /北京时间/);
assert.match(block, /qq_game_fact_query/);
assert.match(block, /2026-12-18 02:00 至 2027-01-05 02:00/);

// 校验：缺少来源 / 活动 / 结束早于开始
assert.throws(() => upsertGameFact([], { game: 'X', event: 'Y', statement: 'z', sources: [] }), /sources/);
assert.throws(() => upsertGameFact([], { game: 'X', event: '', statement: 'z', sources: ['https://a.com'] }), /event/);
assert.throws(() => upsertGameFact([], {
  game: 'X', event: 'Y', statement: 'z', sources: ['https://a.com'],
  startAt: '2026-12-20 00:00', endAt: '2026-12-19 00:00',
}), /endAt/);

// 落盘 + 重新读取
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'game-facts-'));
const file = path.join(dir, 'game-facts.json');
saveGameFacts(file, entries);
const loaded = loadGameFacts(file);
assert.equal(loaded.length, 3);
assert.equal(loaded[0].sources.length, 2);

// 损坏文件：隔离并抛错（不静默覆盖）
fs.writeFileSync(file, '{bad json', 'utf8');
let corruptMessage = '';
assert.throws(() => loadGameFacts(file, { onCorrupt: (m) => { corruptMessage = m; } }), /JSON 解析失败/);
assert.match(corruptMessage, /corrupt/);
assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.corrupt-')).length, 1);

fs.rmSync(dir, { recursive: true, force: true });

// 文件不存在：返回内置种子，不报错
const missingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'game-facts-missing-'));
const seeded = loadGameFacts(path.join(missingDir, 'nope.json'));
assert.equal(seeded.length, 3);
fs.rmSync(missingDir, { recursive: true, force: true });
console.log('✔ game-facts tests passed');
