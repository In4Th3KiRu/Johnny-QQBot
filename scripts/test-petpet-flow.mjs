// 摸头命令端到端（夹具）：真实 handleIncoming 分支 + 真实桥接发送段，
// 只把「取头像」和「ffmpeg 合成」换成桩，验证：
//   · `摸@某人` 被桥接消费，不经过模型；
//   · 发出的是「引用触发消息 + GIF」；
//   · 冷却与缓存生效（同一人 4 秒内不重复摸，同一头像 10 分钟内只取一次）。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const fetchedAvatars = [];
const rendered = [];

const h = await bridgeHarness({
  globals: {
    fetchAvatarBuffer: async (qq) => {
      fetchedAvatars.push(String(qq));
      return Buffer.from('fake-avatar-bytes');
    },
    renderPetpetGif: async (avatar) => {
      rendered.push(Buffer.byteLength(avatar));
      return {
        buffer: Buffer.from('GIF89a-fake-petpet'),
        bytes: 18,
        mimeType: 'image/gif',
        name: 'petpet.gif',
        url: null,
      };
    },
  },
});

const baseEvent = {
  post_type: 'message',
  message_type: 'group',
  group_id: 456,
  self_id: 999,
  sender: { user_id: 123, nickname: 'tester' },
};

const imageSends = () => h.calls.http.filter((item) => item.url.endsWith('/send_group_msg'));

try {
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    user_id: 123,
    message_id: 3001,
    message: [
      { type: 'text', data: { text: '摸' } },
      { type: 'at', data: { qq: '789' } },
    ],
    raw_message: '摸@789',
  }, h.cfg);

  const sends = imageSends();
  assert.equal(sends.length, 1, '应当发出一条图片消息');
  const body = sends[0].body;
  assert.equal(body.group_id, 456);
  const reply = body.message.find((seg) => seg.type === 'reply');
  assert.ok(reply, '图片消息应引用触发的消息');
  assert.equal(String(reply.data.id), '3001');
  const image = body.message.find((seg) => seg.type === 'image');
  assert.ok(image, '应当带 image 段');
  assert.ok(image.data.file.startsWith('base64://'), '动图以 base64 段发出');
  assert.equal(h.calls.prompts.length, 0, '摸头不该进入模型');
  assert.deepEqual(fetchedAvatars, ['789'], '应按被 @ 者的 QQ 取头像');
  assert.equal(rendered.length, 1);

  // 同一人 4 秒内再摸一次：冷却吞掉，不重复合成、不重复发图。
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    user_id: 123,
    message_id: 3002,
    message: [
      { type: 'text', data: { text: '摸摸头' } },
      { type: 'at', data: { qq: '789' } },
    ],
    raw_message: '摸摸头@789',
  }, h.cfg);
  assert.equal(imageSends().length, 1, '冷却期内不应再发');
  assert.equal(rendered.length, 1, '冷却期内不应再合成');

  // 换个人摸同一个人：可以发，但命中头像缓存，不再合成。
  await h.handleIncoming('group', 456, {
    ...baseEvent,
    user_id: 456,
    sender: { user_id: 456, nickname: 'other' },
    message_id: 3003,
    message: [
      { type: 'text', data: { text: 'rua' } },
      { type: 'at', data: { qq: '789' } },
    ],
    raw_message: 'rua@789',
  }, h.cfg);
  assert.equal(imageSends().length, 2, '另一个人摸应当发图');
  assert.equal(rendered.length, 1, '同一头像应命中缓存');
  assert.equal(h.calls.prompts.length, 0, '整个过程都不该进入模型');

  console.log('PASS 摸@某人 → 引用 + 动图 → 冷却/缓存生效');
} finally {
  await h.close();
}
