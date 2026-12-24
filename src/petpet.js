// 摸头（petpet）：把 QQ 头像合成成「手摸头」的 112×112 五帧动图。
//
// 素材与帧参数来自 nonebot-plugin-petpet 的 petpet 模板（MIT 协议）：
//   resources/images/petpet/{0..4}.png，112×112 的透明手部帧；
//   头像先被裁成正方形，再按帧缩放成不同的 (w,h) 贴到 (x,y)，
//   于是产生「按一下、弹一下」的挤压手感 —— 每帧的形变量就是原插件的 locs 表。
//
// 这里不引入任何图像库：只用 Node 取头像 + 本机 ffmpeg 拼帧/编码。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BRIDGE_ROOT = path.resolve(HERE, '..');
export const HANDS_DIR = path.join(BRIDGE_ROOT, 'assets', 'petpet');

// 每帧头像的 (x, y, w, h)。第 1、5 帧是正常大小，中间三帧被压扁/压扁后回弹。
export const PETPET_LOCS = [
  [14, 20, 98, 98],
  [12, 33, 101, 85],
  [8, 40, 110, 76],
  [10, 33, 102, 84],
  [12, 20, 98, 98],
];
const PETPET_SIZE = 112;
const PETPET_FPS = '100/6'; // 0.06s/帧

// 触发词：摸摸 / 摸头 / 摸摸头 / rua / 揉 / 撸 / pat
const CORE_WORDS = ['摸', '摸摸', '摸头', '摸摸头', 'rua', '揉', '撸', 'pat', 'patpat'];
const CORE_RE = new RegExp(`^(?:${CORE_WORDS.join('|')})$`, 'i');

export function handsReady() {
  return PETPET_LOCS.every((_, i) => fs.existsSync(path.join(HANDS_DIR, `${i}.png`)));
}

/**
 * 解析「摸」命令。
 *
 * plainContent 里 @ 一般会被渲染成 `@昵称`，位置不固定（`摸@张三` / `@张三 摸` 都可能），
 * 所以先把所有 @xxx 抠掉，再看剩下的核心词是否命中。
 * 返回 { core } 或 null；是否真的摸，由调用方结合 @ 列表决定（没有目标就交给模型正常聊天）。
 */
export function parsePetCommand(plainContent) {
  const raw = String(plainContent ?? '');
  if (!raw) return null;
  const core = raw
    .replace(/@[^\s@]+/g, ' ')
    .replace(/[\s\u200b\ufeff]+/g, ' ')
    .trim();
  if (!core || !CORE_RE.test(core)) return null;
  return { core: core.toLowerCase() };
}

function sniffImageExt(buffer) {
  if (!buffer || buffer.length < 12) return '.jpg';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return '.jpg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return '.png';
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return '.gif';
  if (buffer.slice(0, 4).toString('latin1') === 'RIFF' && buffer.slice(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return '.bmp';
  return '.jpg';
}

const AVATAR_URLS = (qq) => [
  `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=640`,
  `https://q.qlogo.cn/headimg_dl?dst_uin=${qq}&spec=640&img_type=jpg`,
];

/**
 * 取 QQ 头像。优先 q1.qlogo.cn（640），失败再走 headimg_dl（640）。
 * 只接受 image/* 且体积有上限，避免把奇怪的响应塞进 ffmpeg。
 */
export async function fetchAvatarBuffer(qq, { timeoutMs = 8000, maxBytes = 6 * 1024 * 1024 } = {}) {
  const id = String(qq ?? '').trim();
  if (!/^\d{4,12}$/.test(id)) throw new Error('QQ 号不合法');
  const errors = [];
  for (const url of AVATAR_URLS(id)) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) qq-bridge/petpet',
          referer: 'https://qzone.qq.com/',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = String(res.headers.get('content-type') || '');
      if (type && !/^image\//i.test(type)) throw new Error(`不是图片（${type}）`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length) throw new Error('空响应');
      if (buffer.length > maxBytes) throw new Error(`头像太大（${buffer.length} 字节）`);
      return buffer;
    } catch (error) {
      errors.push(`${url} → ${error.message}`);
    }
  }
  throw new Error(`取头像失败：${errors.join('；')}`);
}

// ffmpeg 的 stderr 走文件描述符而不是管道：
// 一是避免管道缓冲把日志吃掉，二是本机沙箱里「子进程管道 stdio」会被拒绝（EPERM）。
function runFfmpeg(bin, args, { cwd, timeoutMs = 25000, label = 'ffmpeg' } = {}) {
  return new Promise((resolve, reject) => {
    const logPath = path.join(cwd, 'ffmpeg.log');
    let fd;
    try {
      fd = fs.openSync(logPath, 'a');
    } catch (error) {
      reject(new Error(`${label} 无法创建日志文件：${error.message}`));
      return;
    }
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      try { fs.closeSync(fd); } catch {}
      fn(value);
    };
    let child;
    try {
      child = spawn(bin, args, { cwd, stdio: ['ignore', 'ignore', fd], windowsHide: true });
    } catch (error) {
      finish(reject, new Error(`${label} 启动失败：${error.message}`));
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(reject, new Error(`${label} 超时（${timeoutMs}ms）`));
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(reject, new Error(`${label} 启动失败：${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        finish(resolve);
        return;
      }
      let tail = '';
      try {
        tail = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).slice(-4).join(' | ');
      } catch {}
      finish(reject, new Error(`${label} 失败（exit ${code}）${tail ? `：${tail}` : ''}`));
    });
  });
}

/**
 * 建一个临时工作区，优先用工作区内的目录。
 *
 * 为什么不用 os.tmpdir()：桥接里实测过两次，ffmpeg 子进程往 %TEMP% 写 PNG 会失败
 * （`[image2] Could not open file … av_interleaved_write_frame(): I/O error`），
 * 同一份命令写到 `state/` 下就正常；而且日志会把绝对路径脱敏成 ***，出问题时两眼一抹黑。
 */
function makeTempWorkspace(tmpRoot) {
  const candidates = [
    tmpRoot ? path.resolve(tmpRoot) : path.join(BRIDGE_ROOT, 'state', 'media-tmp'),
    path.join(BRIDGE_ROOT, 'state'),
    os.tmpdir()
  ];
  let lastError = null;
  for (const base of candidates) {
    try {
      fs.mkdirSync(base, { recursive: true });
      return fs.mkdtempSync(path.join(base, 'qq-petpet-'));
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`无法创建临时目录：${lastError?.message ?? lastError}`);
}

/**
 * 合成摸头动图，返回可直接交给 sendImageBufferV2 的图片对象。
 * @param {Buffer} avatarBuffer 头像原始字节（jpg/png/gif/webp 都行）
 * @param {{ ffmpegPath?: string, timeoutMs?: number, tmpRoot?: string }} options
 *        tmpRoot 默认 state/media-tmp（工作区内），**不要**用系统 %TEMP%：
 *        桥接进程里 ffmpeg 往 %TEMP% 写 PNG 会报
 *        `[image2] Could not open file … av_interleaved_write_frame(): I/O error`。
 */
export async function renderPetpetGif(avatarBuffer, { ffmpegPath, timeoutMs = 25000, tmpRoot } = {}) {
  if (!ffmpegPath) throw new Error('未配置 ffmpeg（socialV2.voice.ffmpegPath）');
  if (!handsReady()) throw new Error('缺少 petpet 素材：assets/petpet/0.png ~ 4.png');
  if (!avatarBuffer || !avatarBuffer.length) throw new Error('头像为空');

  const tmp = makeTempWorkspace(tmpRoot);
  try {
    const avatarPath = path.join(tmp, `avatar${sniffImageExt(avatarBuffer)}`);
    fs.writeFileSync(avatarPath, avatarBuffer);

    // 1) 头像 → 正方形 + 圆形遮罩（在高分辨率上做，逐帧缩放时边缘才不糊）
    const circlePath = path.join(tmp, 'circle.png');
    await runFfmpeg(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', avatarPath,
      '-filter_complex',
      '[0:v]scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba,' +
        "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-255.5,Y-255.5),255.0),255,0)'[c]",
      '-map', '[c]', '-frames:v', '1', circlePath,
    ], { cwd: tmp, timeoutMs, label: 'circle' });

    // 2) 逐帧：透明画布 → 贴压扁的头像 → 贴手
    await Promise.all(PETPET_LOCS.map(([x, y, w, h], i) => runFfmpeg(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', circlePath,
      '-i', path.join(HANDS_DIR, `${i}.png`),
      '-filter_complex',
      `[0:v]scale=${w}:${h},format=rgba[av];` +
        `color=c=black@0.0:s=${PETPET_SIZE}x${PETPET_SIZE},format=rgba[bg];` +
        `[bg][av]overlay=${x}:${y}:format=auto[o];` +
        '[o][1:v]overlay=0:0:format=auto[out]',
      '-map', '[out]', '-frames:v', '1', path.join(tmp, `f${i}.png`),
    ], { cwd: tmp, timeoutMs, label: `frame${i}` })));

    // 3) 编码 GIF：保留透明背景，0.06s/帧，无限循环
    const gifPath = path.join(tmp, 'petpet.gif');
    await runFfmpeg(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-framerate', PETPET_FPS, '-i', path.join(tmp, 'f%d.png'),
      '-filter_complex',
      '[0:v]split[a][b];[a]palettegen=reserve_transparent=1:stats_mode=full[p];' +
        '[b][p]paletteuse=dither=none:alpha_threshold=128',
      '-loop', '0', gifPath,
    ], { cwd: tmp, timeoutMs, label: 'gif' });

    const buffer = fs.readFileSync(gifPath);
    return { buffer, bytes: buffer.length, mimeType: 'image/gif', name: 'petpet.gif', url: null };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
