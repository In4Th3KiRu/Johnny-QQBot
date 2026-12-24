// 群聊酒馆：命令解析、主题、六幕推进、属性、结局与非法输入。
import assert from 'node:assert/strict';
import {
  TAVERN_MAX_TURNS,
  chooseTavern,
  createTavern,
  formatTavernClose,
  formatTavernIntro,
  formatTavernStatus,
  listTavernThemes,
  parseTavernChoice,
  parseTavernCommand,
} from '../src/tavern.js';

assert.deepEqual(parseTavernCommand('!酒馆'), { kind: 'open', themeQuery: '' });
assert.deepEqual(parseTavernCommand('！酒馆 赛博'), { kind: 'open', themeQuery: '赛博' });
assert.deepEqual(parseTavernCommand('!酒馆 状态'), { kind: 'status' });
assert.deepEqual(parseTavernCommand('!酒馆 结束'), { kind: 'close' });
assert.deepEqual(parseTavernCommand('!酒馆 主题'), { kind: 'themes' });
assert.equal(parseTavernCommand('!酒馆机'), null);

assert.equal(parseTavernChoice('!选 1'), 1);
assert.equal(parseTavernChoice('！选择 3'), 3);
assert.equal(parseTavernChoice('!选 4'), null);
assert.equal(parseTavernChoice('选 1'), null);

const cyber = createTavern({ key: 'group:1', userId: 'u1', displayName: '小明', themeQuery: '赛博', now: 1000 });
assert.equal(cyber.theme.id, 'cyber');
assert.equal(cyber.turn, 1);
assert.equal(cyber.scene.choices.length, 3);
assert.match(formatTavernIntro(cyber), /赛博酒馆开门了/);
assert.match(formatTavernIntro(cyber), /回复 !选 1 \/ 2 \/ 3 继续/);

const first = chooseTavern(cyber, 1, { now: 2000 });
assert.equal(first.finished, false);
assert.equal(cyber.turn, 2);
assert.match(first.text, /第2幕/);
assert.equal(Object.values(cyber.stats).reduce((sum, value) => sum + value, 0), 1);

const bad = chooseTavern(cyber, 9, { now: 3000 });
assert.match(bad.error, /没有第 9 个选项/);

let guard = 0;
let last = null;
while (!cyber.finished && guard < TAVERN_MAX_TURNS + 2) {
  last = chooseTavern(cyber, 1, { now: 4000 + guard });
  guard += 1;
}
assert.equal(cyber.finished, true);
assert.ok(last && last.finished, '第六幕后应结算');
assert.match(last.text, /【结局 ·/);
assert.equal(Object.values(cyber.stats).reduce((sum, value) => sum + value, 0), TAVERN_MAX_TURNS);
assert.match(chooseTavern(cyber, 1).error, /已经打烊/);

const status = formatTavernStatus(cyber);
assert.match(status, /勇气/);
assert.match(status, /共情/);

const unknown = createTavern({ key: 'group:2', userId: 'u2', themeQuery: '恐怖', now: 5000 });
assert.equal(unknown.theme.id, 'late');
assert.equal(unknown.themeMatched, false);
assert.match(formatTavernIntro(unknown), /没找到这个主题/);

assert.match(listTavernThemes(), /深夜酒馆/);
assert.match(listTavernThemes(), /赛博酒馆/);
assert.match(listTavernThemes(), /江湖客栈/);
assert.match(formatTavernClose(cyber), /你起身离开/);

console.log('PASS 酒馆命令/主题/六幕/属性/结局/非法选项');
