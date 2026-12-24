// 入群免责声明单测：只在机器人被拉进新群时发送；普通成员入群不发。
// 不起 QQ / DSH，只验证事件判定、文本热读与失败处理。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createJoinDisclaimerSender,
  normalizeJoinDisclaimerConfig,
  parseGroupJoinEvent,
  loadJoinDisclaimerText,
  loadJoinDisclaimerImage,
} from '../src/join-disclaimer.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'join-disclaimer-'));
const file = path.join(tmp, '声明.txt');
fs.writeFileSync(file, '免责声明 v1', 'utf8');
const imageFile = path.join(tmp, '声明.png');
fs.writeFileSync(imageFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

const sent = [];
const logs = [];
const opt = {
  enabled: true,
  textPath: file,
  imagePath: imageFile,
  sendOnBotAdded: true,
};
const handle = createJoinDisclaimerSender({
  getConfig: () => opt,
  root: tmp,
  send: async (key, text, info, media) => { sent.push({ key, text, info, media }); },
  log: (m) => logs.push(m),
});

// 1) 普通成员入群 → 不发（声明是给群主/管理看的）
let r = await handle({ notice_type: 'group_increase', group_id: 123, user_id: 456, self_id: 999 });
assert.equal(r.sent, false);
assert.equal(r.reason, 'member-join-ignored');
assert.equal(sent.length, 0);

// 2) 机器人被拉进群 → 发一次
r = await handle({ notice_type: 'group_increase', group_id: 123, user_id: 999, self_id: 999 });
assert.equal(r.sent, true);
assert.equal(r.reason, 'bot-added');
assert.equal(sent.at(-1).key, 'group:123');
assert.equal(sent.at(-1).text, '免责声明 v1');
assert.equal(sent.at(-1).media.imagePath, imageFile);

// 3) 文本文件改动 → 立刻用新文本；机器人再次被拉进群（移出后又拉回）→ 每次都发
fs.writeFileSync(file, '免责声明 v2', 'utf8');
r = await handle({ notice_type: 'group_increase', group_id: 123, user_id: 999, self_id: 999 });
assert.equal(r.sent, true);
assert.equal(r.reason, 'bot-added');
assert.equal(sent.at(-1).text, '免责声明 v2');
assert.equal(sent.length, 2);

// 4) 换一个新群 → 照样发（模块不检查白名单，新群尚未加白名单也能发声明）
r = await handle({ notice_type: 'group_increase', group_id: 777, user_id: 999, self_id: 999 });
assert.equal(r.sent, true);
assert.equal(r.reason, 'bot-added');
assert.equal(sent.at(-1).key, 'group:777');

// 5) 机器人入群开关关闭
opt.sendOnBotAdded = false;
r = await handle({ notice_type: 'group_increase', group_id: 777, user_id: 999, self_id: 999 });
assert.equal(r.sent, false);
assert.equal(r.reason, 'bot-added-disabled');
opt.sendOnBotAdded = true;

// 6) 发送失败 → 返回 send-failed，不假装成功，后续可重试
let failNext = true;
const failing = createJoinDisclaimerSender({
  getConfig: () => opt,
  root: tmp,
  send: async () => { if (failNext) throw new Error('send boom'); },
  log: () => {},
});
r = await failing({ notice_type: 'group_increase', group_id: 321, user_id: 999, self_id: 999 });
assert.equal(r.sent, false);
assert.equal(r.reason, 'send-failed');
failNext = false;
r = await failing({ notice_type: 'group_increase', group_id: 321, user_id: 999, self_id: 999 });
assert.equal(r.sent, true);

// 7) 其它 notice_type 忽略
r = await handle({ notice_type: 'group_recall', group_id: 123, user_id: 1, self_id: 999 });
assert.equal(r.sent, false);
assert.equal(r.reason, 'ignored');

// 8) 配置归一化：相对路径按 root 解析，默认关闭（需使用者确认并修改模板后再开启）
const norm = normalizeJoinDisclaimerConfig({ textPath: 'custom.txt' }, tmp);
assert.equal(norm.textPath, path.resolve(tmp, 'custom.txt'));
assert.equal(norm.imagePath, '');
assert.equal(norm.enabled, false);
assert.equal(norm.sendOnBotAdded, true);

// 9) 内联 text 优先级高于文件
assert.equal(loadJoinDisclaimerText({ text: ' 内联 ', textPath: file }).text, '内联');
assert.equal(loadJoinDisclaimerImage({ imagePath: imageFile }).imagePath, imageFile);
assert.equal(loadJoinDisclaimerImage({ imagePath: path.join(tmp, 'missing.png') }).imagePath, '');

// 10) 仓库里的模板声明文件可读且包含关键占位说明
const realFile = path.resolve(import.meta.dirname, '..', 'docs', 'templates', 'group-disclaimer.txt');
const real = loadJoinDisclaimerText({ textPath: realFile });
assert.ok(real.text.includes('聊天'), '模板声明应包含聊天记录条款');
assert.ok(real.text.includes('请勿将本机器人添加至群聊'), '模板声明应包含不接受请勿添加条款');

// 11) parseGroupJoinEvent 兼容字符串 id 与 groupId 字段
assert.deepEqual(parseGroupJoinEvent({ notice_type: 'group_increase', groupId: 7, userId: '8', selfId: '9' }), {
  groupId: '7',
  userId: '8',
  selfId: '9',
  isSelf: false,
});

fs.rmSync(tmp, { recursive: true, force: true });
assert.ok(logs.some((m) => m.includes('自动发送群免责声明')));
console.log('join-disclaimer: all tests passed');
