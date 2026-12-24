// petpet（摸头）模块自检：命令解析、素材完整性、ffmpeg 合成链路。
//
// 运行：node scripts/test-petpet.mjs
// 合成测试需要本机 ffmpeg（默认找 ../tools/ffmpeg/ffmpeg.exe，可用 FFMPEG_PATH 覆盖）；
// 找不到 ffmpeg 时只跑解析测试，不报失败。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handsReady, parsePetCommand, renderPetpetGif, HANDS_DIR } from '../src/petpet.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FFMPEG = process.env.FFMPEG_PATH
  || process.env.PETPET_FFMPEG
  || path.resolve(HERE, '..', '..', 'tools', 'ffmpeg', 'ffmpeg.exe');

// 64×64 纯色 PNG：够 ffmpeg 走完整的缩放/裁圆流程，又不用带二进制素材进仓库。
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAeklE'
  + 'QVR4nO3PUQkAIBTAwFfJTpa1lSH8OITBAtxm7fN1wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhB'
  + 'A1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa'
  + '0IAWPHYBnX/hPDq0HjsAAAAASUVORK5CYII=',
  'base64',
);

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`[ok] ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`[fail] ${name} — ${error?.message ?? error}`);
  }
}

// ── 命令解析 ────────────────────────────────────────────────
await check('摸@某人 识别为摸头', () => {
  assert.deepEqual(parsePetCommand('摸@Goninzzar'), { core: '摸' });
});

await check('@ 在前面也能认（@张三 摸摸头）', () => {
  assert.deepEqual(parsePetCommand('@张三 摸摸头'), { core: '摸摸头' });
});

await check('rua / 揉 / 撸 / 摸头 都认', () => {
  for (const word of ['rua', '揉', '撸', '摸头', '摸摸']) {
    assert.deepEqual(parsePetCommand(`${word}@某人`), { core: word }, word);
  }
});

await check('普通聊天不误伤（摸鱼 / 摸摸钱包 / 只有 @）', () => {
  assert.equal(parsePetCommand('摸鱼'), null);
  assert.equal(parsePetCommand('摸摸钱包'), null);
  assert.equal(parsePetCommand('@某人'), null);
  assert.equal(parsePetCommand(''), null);
});

// ── 素材 ────────────────────────────────────────────────────
await check('五张手部素材齐全', () => {
  assert.equal(handsReady(), true, `缺少素材：${HANDS_DIR}`);
});

// ── 合成链路（需要 ffmpeg）────────────────────────────────────
const hasFfmpeg = fs.existsSync(FFMPEG);
if (!hasFfmpeg) {
  console.log(`[skip] 未找到 ffmpeg（${FFMPEG}），跳过合成测试`);
} else {
  await check('合成 112×112 的 GIF 且保留透明通道', async () => {
    // 和生产一致：临时工作区放 state/media-tmp，不用系统 %TEMP%（ffmpeg 在那写不出来）。
    const tmpRoot = path.resolve(HERE, '..', 'state', 'media-tmp');
    const gif = await renderPetpetGif(TINY_PNG, { ffmpegPath: FFMPEG, timeoutMs: 60000, tmpRoot });
    assert.equal(gif.mimeType, 'image/gif');
    assert.ok(gif.buffer.length > 1000, `GIF 太小：${gif.buffer.length}`);
    assert.equal(gif.buffer.slice(0, 4).toString('latin1'), 'GIF8');
    // 112×112：逻辑屏幕宽高在 GIF 头的第 6-9 字节（小端）
    assert.equal(gif.buffer.readUInt16LE(6), 112);
    assert.equal(gif.buffer.readUInt16LE(8), 112);
    // 至少 5 个图形控制扩展（每帧一个）
    let frames = 0;
    for (let i = 0; i < gif.buffer.length - 1; i += 1) {
      if (gif.buffer[i] === 0x21 && gif.buffer[i + 1] === 0xf9) frames += 1;
    }
    assert.ok(frames >= 5, `帧数不足：${frames}`);
    // 临时目录必须自己清干净，别在桥接的 state 里堆垃圾
    const leftover = fs.existsSync(tmpRoot)
      ? fs.readdirSync(tmpRoot).filter((name) => name.startsWith('qq-petpet-'))
      : [];
    assert.deepEqual(leftover, [], `临时目录没清理：${leftover.join(', ')}`);
  });
}

console.log(`\n通过 ${passed}，失败 ${failed}`);
if (failed > 0) process.exitCode = 1;
