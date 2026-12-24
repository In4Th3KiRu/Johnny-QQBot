// 群免责声明：机器人被拉进新群时，自动往群里发一份固定声明（文本 + 声明截图）。
//
// 这份声明主要是给群主和管理员看的：他们确认是否接受机器人留在群里。
// 为什么单独一个模块：bridge.js 已经很大，而这段逻辑的价值全在几个边界上——
//   · 文本文件改完即生效（每次发送前现读，不做需要重启的缓存）；
//   · 机器人自己被拉进新群时**必须**发声明，不受白名单限制
//     （新群此时往往还没进白名单，等群主/管理同意后再手动加白名单）；
//   · 普通成员入群不发（声明不是给普通成员看的，也避免刷屏）。
// 纯逻辑用依赖注入，scripts/test-join-disclaimer.mjs 可以不起 QQ 直接跑用例。

import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_JOIN_DISCLAIMER_FILE = path.join('docs', 'templates', 'group-disclaimer.txt');
export const DEFAULT_JOIN_DISCLAIMER_IMAGE_FILE = '';
export const MAX_JOIN_DISCLAIMER_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * 归一化 config.json 的 joinDisclaimer 段。root 是 qq-bridge 目录（相对路径按它解析）。
 * 默认关闭（enabled: false）：请先确认是否需要发送，并按实际情况修改声明文本后再开启。
 */
export function normalizeJoinDisclaimerConfig(raw, root) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const textPath = String(src.textPath ?? '').trim();
  const imagePath = String(src.imagePath ?? '').trim();
  return {
    enabled: Boolean(src.enabled === true),
    text: String(src.text ?? ''),
    textPath: path.resolve(root || process.cwd(), textPath || DEFAULT_JOIN_DISCLAIMER_FILE),
    imagePath: imagePath ? path.resolve(root || process.cwd(), imagePath) : '',
    sendOnBotAdded: src.sendOnBotAdded !== false
  };
}

/**
 * 从 OneBot group_increase notice 里取出入群信息。
 * 返回 null 表示不是本模块关心的群成员增加事件。
 */
export function parseGroupJoinEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const noticeType = event.notice_type ?? event.noticeType;
  if (noticeType && noticeType !== 'group_increase') return null;
  const groupRaw = event.group_id ?? event.groupId;
  if (groupRaw == null || groupRaw === '') return null;
  const userId = String(event.user_id ?? event.userId ?? '');
  if (!userId) return null;
  const selfId = String(event.self_id ?? event.selfId ?? '');
  return {
    groupId: String(groupRaw),
    userId,
    selfId,
    isSelf: !!selfId && userId === selfId
  };
}

/**
 * 读免责声明正文：优先 config 内联 text，其次读 textPath 文件。
 * 每次都现读文件，改完存档立刻生效，不必重启桥接。
 */
export function loadJoinDisclaimerText(opt, log = () => {}) {
  const inline = String(opt?.text ?? '').trim();
  if (inline) return { text: inline, source: 'config.text' };
  const file = String(opt?.textPath ?? '').trim();
  if (!file) {
    log('⚠️ 群免责声明未配置文本（joinDisclaimer.text / textPath 都为空）');
    return { text: '', source: '' };
  }
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!text) {
      log(`⚠️ 群免责声明文本为空：${file}`);
      return { text: '', source: file };
    }
    return { text, source: file };
  } catch (error) {
    log(`⚠️ 群免责声明文本读取失败（${file}）：${error?.message ?? error}`);
    return { text: '', source: file };
  }
}

/**
 * 找免责声明截图：文件存在、非空且不超过上限时返回路径，否则只发文本。
 */
export function loadJoinDisclaimerImage(opt, log = () => {}) {
  const file = String(opt?.imagePath ?? '').trim();
  if (!file) return { imagePath: '', source: '' };
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0) {
      log(`⚠️ 群免责声明图片为空或不是文件，将仅发送文本：${file}`);
      return { imagePath: '', source: file };
    }
    if (stat.size > MAX_JOIN_DISCLAIMER_IMAGE_BYTES) {
      log(`⚠️ 群免责声明图片超过 10MB，将仅发送文本：${file}`);
      return { imagePath: '', source: file };
    }
    return { imagePath: file, source: file };
  } catch (error) {
    log(`⚠️ 群免责声明图片读取失败，将仅发送文本（${file}）：${error?.message ?? error}`);
    return { imagePath: '', source: file };
  }
}

/**
 * 创建入群事件处理器。
 *
 * @param {object} deps
 * @param {() => object} deps.getConfig  返回 cfg.joinDisclaimer（每次事件时现取，支持热更新）
 * @param {string} deps.root             qq-bridge 根目录
 * @param {(key: string, text: string, info: object, media: { imagePath: string }) => Promise<void>} deps.send
 * @param {(msg: string) => void} [deps.log]
 */
export function createJoinDisclaimerSender({ getConfig, root, send, log = () => {} }) {
  return async function handleGroupJoin(event) {
    const opt = normalizeJoinDisclaimerConfig(typeof getConfig === 'function' ? getConfig() : getConfig, root);
    if (!opt.enabled) return { sent: false, reason: 'disabled' };
    const info = parseGroupJoinEvent(event);
    if (!info) return { sent: false, reason: 'ignored' };
    // 只有在机器人自己被拉进群时才发；普通成员入群不发。
    if (!info.isSelf) return { sent: false, reason: 'member-join-ignored' };
    if (!opt.sendOnBotAdded) return { sent: false, reason: 'bot-added-disabled' };

    const key = `group:${info.groupId}`;
    const { text, source } = loadJoinDisclaimerText(opt, log);
    if (!text) return { sent: false, reason: 'empty-text' };
    const image = loadJoinDisclaimerImage(opt, log);

    try {
      await send(key, text, info, { imagePath: image.imagePath });
    } catch (error) {
      log(`群免责声明发送失败（${key}）：${error?.message ?? error}`);
      return { sent: false, reason: 'send-failed' };
    }
    log(`已向 ${key} 自动发送群免责声明（机器人入群，来源 ${source}${image.imagePath ? '，含声明截图' : '，仅文本'}）`);
    return { sent: true, reason: 'bot-added' };
  };
}
