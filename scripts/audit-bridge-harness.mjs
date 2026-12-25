import { resolveInstalledPreset, synchronizePreset } from '../src/preset-sync.js';
import { renderPatch } from './build-agent-preset-patches.mjs';
// Execute the real bridge initialization/functions against temporary files and fake peers.
// No production config, QQ connection, DSH process, or persistent home is accessed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as markdown from '../src/md-to-plain.js';
import * as sensitive from '../src/sensitive.js';
import * as wait from '../src/v2-wait.js';
import * as safeFetch from '../src/safe-fetch.js';
import * as mediaNormalize from '../src/media-normalize.js';
import * as forward from '../src/forward.js';
// 卡片解析（json/xml 段）：bridge.js 里 case 'json' 现在调 cardSegmentToText，
// VM 去掉 import 后必须从这里注入，否则带卡片的消息段一进 segmentsToText 就 ReferenceError。
import * as cardText from '../src/card-text.js';
import * as musicInfo from '../src/music-info.js';
import * as slang from '../src/slang-learner.js';
import * as gameFacts from '../src/game-facts.js';
import * as sticker from '../src/sticker-lib.js';
import * as modelPrices from '../src/model-prices.js';
import * as tokenLedger from '../src/token-ledger.js';
import * as voiceLib from '../src/send-voice-lib.js';
import * as presetPrompt from '../src/preset-prompt.js';
import * as roleCard from '../src/role-card.js';
import * as stateAcl from '../src/state-acl.mjs';
import * as memeWiki from '../src/meme-wiki.js';
import * as songRequest from '../src/song-request.js';
import * as fortune from '../src/fortune.js';
import * as commandHelp from '../src/command-help.js';
import * as petpet from '../src/petpet.js';
import * as quip from '../src/quip.js';
import * as ruleRumor from '../src/rule-rumor.js';
import * as ingredient from '../src/ingredient.js';
import * as hotSearch from '../src/hot-search.js';
import * as egoVisit from '../src/ego-visit.js';
import * as joinDisclaimer from '../src/join-disclaimer.js';
import * as githubCard from '../src/github-card.js';
import * as tavern from '../src/tavern.js';
import * as botRiff from '../src/bot-riff.js';
import { unwrap, createTurnCollector } from '../src/dsh-client.js';

const root = fileURLToPath(new URL('..', import.meta.url));
export async function bridgeHarness({ config = {}, savedState, files = {}, globals = {}, history = [] } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-audit-bridge-'));
  fs.mkdirSync(path.join(temp, 'src'));
  fs.mkdirSync(path.join(temp, 'state'));
  fs.writeFileSync(path.join(temp, 'config.json'), JSON.stringify({
    dsh: { authToken: 'fixture-only' }, ownerQQ: 123,
    allow: { private: ['123'], groups: ['456'] }, consolePort: 0,
    consoleToken: 'fixture-console-token', slang: { enabled: false }, quip: { enabled: false }, ...config,
  }));
  if (savedState) fs.writeFileSync(path.join(temp, 'state/sessions.json'), JSON.stringify(savedState));
  // 额外状态文件（用于测试"启动时读到损坏/旧版文件"这类路径）。
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(temp, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const calls = { created: [], archived: [], sent: [], prompts: [], follows: [], cancelled: [], images: [], faces: [], http: [], responded: [], recalled: [], nextMessageId: 1000 };
  // 语音发送在桥接里是**直接 fetch 网关**（与文本/表情共用 sendChain，但要自己带 record 段），
  // 所以这里给 VM 注入一个记录型 fetch：既不让测试真的发 QQ 消息，又能断言发出的段内容。
  const fakeFetch = async (url, init = {}) => {
    const body = (() => { try { return JSON.parse(init.body ?? '{}'); } catch { return init.body; } })();
    calls.http.push({ url: String(url), body });
    const action = String(url).split('/').pop();
    // fetch_custom_face_detail：同步收藏表情的 HTTP 兜底路径要拿到**数组**（WS 失败时用）。
    if (action === 'fetch_custom_face_detail') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          retcode: 0,
          data: [{ emoji_id: 'http-fixture-sticker', resId: 'http-fixture-sticker', url: 'https://public.invalid/http-sticker', md5: 'AABBCCDDEEFF00112233445566778899', desc: 'HTTP 兜底表情' }]
        })
      };
    }
    if (action === 'fetch_ptt_text') {
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { text: 'fixture-transcript' } }) };
    }
    // get_msg：语音落地校验用 —— 回一个带 record 段的消息，模拟真实网关
    if (action === 'get_msg') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          retcode: 0,
          data: { message_id: 9001, message: [{ type: 'record', data: { file: 'fixture-record.amr', duration: 3 } }] }
        })
      };
    }
    if (action === 'get_group_msg_history') {
      const list = Array.isArray(history) ? history : [];
      const requested = Math.max(1, Number(body?.count) || 200);
      const anchor = body?.message_id;
      let end = list.length;
      if (anchor) {
        const index = list.findIndex((message) => String(message?.message_id ?? message?.real_id ?? '') === String(anchor));
        end = index >= 0 ? index : list.length;
      }
      const page = list.slice(Math.max(0, end - requested), end);
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { messages: page } }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 9001 } }) };
  };
  const success = (value) => ({ result: { ok: true, value } });
  const api = {
    events: { follow: (id) => calls.follows.push(id) },
    // settings.describe 的默认桩：没有 qq-mode 命名空间 ⇒ refreshMode() 回退到本地 mode.json。
    // 测试可覆盖它来验证「DSH 设置里的空 ownerQQ 不得覆盖 config.json」等契约。
    settings: {
      describe: async () => success({ namespaces: [] }),
      update: async () => success({ updated: true })
    },
    workspace: {
      create: async () => success({ created: false, workspace: { workspaceId: 'fixture-workspace' } }),
      archiveSession: async ({ sessionId }) => { calls.archived.push(sessionId); return success({}); },
    },
    sessions: {
      // 真实的 DSH 会采用调用方预分配的 sessionId（host-apiproxy：`payload.sessionId ?? session-<uuid>`），
    // 夹具必须同样照做，否则「执行期会话绑定」在测试里永远看不到绑定形态的 id。
    create: async (params) => { calls.created.push(params); return success({ sessionId: params?.sessionId ?? `fixture-${calls.created.length}` }); },
      selectModel: async () => success({ selected: { provider: 'fixture', model: 'fixture' } }),
      prompt: async (params) => { calls.prompts.push(params); return success({}); },
    },
    respond: async (params) => { calls.responded.push(params); return success({}); },
    stopSessionWork: async (sessionId) => { calls.cancelled.push(sessionId); return { removed: 0 }; },
    callUnary: async (method, params) => { calls.cancelled.push({ method, params }); return success({ accepted: true }); },
  };
  class FakeBot {
    async sendPrivateMessage(id, text) {
      const messageId = ++calls.nextMessageId;
      calls.sent.push({ kind: 'private', id, text, messageId });
      return { message_id: messageId };
    }
    async sendGroupMessage(id, text) {
      const messageId = ++calls.nextMessageId;
      calls.sent.push({ kind: 'group', id, text, messageId });
      return { message_id: messageId };
    }
    async deleteMessage(messageId) {
      calls.recalled.push(messageId);
      return null;
    }
    async getImage({ file }) {
      calls.images.push(file);
      // Valid 1 × 1 PNG, supplied entirely in memory by the fixture gateway.
      return { base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+k3ioAAAAASUVORK5CYII=' };
    }
    async fetchFaceEntity(id) { calls.faces.push(id); return null; }
    async request(action, params = {}) {
      // 群成员列表：v2 读工具 qq_get_group_members 会用到（含 WS 不可用时的 HTTP 兜底路径）。
      if (action === 'get_group_member_list') {
        return {
          status: 'ok', retcode: 0,
          data: [
            { user_id: 111, nickname: '小明', card: '小明', role: 'member' },
            { user_id: 222, nickname: '路人', card: '' },
            { user_id: 123, nickname: '管理员', card: '群主', role: 'owner' }
          ]
        };
      }
      return { status: 'ok', retcode: 0, data: [{ emoji_id: 'fixture-sticker', url: 'https://public.invalid/sticker' }] };
    }
  }
  let source = fs.readFileSync(path.join(root, 'src/bridge.js'), 'utf8');
  // 去掉顶层 import（VM 里靠 context 注入提供这些绑定）。
  // 必须按行处理：这些 import 有**多行**写法，用单行正则（/^import[\s\S]*?;/gm）会在
  // 第一个分号处停下，把紧跟其后的正常代码一起删掉（曾把 `cfg.socialV2.voice = {…}`
  // 整段吞掉，导致语音相关断言在虚拟环境里悄悄失真）。
  source = source.split(/\r?\n/).reduce((acc, line) => {
    if (acc.droppingImport) {
      if (/;\s*$/.test(line)) acc.droppingImport = false;
      return acc;
    }
    if (/^import[\s{*]/.test(line) || /^import\s+['"]/.test(line)) {
      if (!/;\s*$/.test(line)) acc.droppingImport = true;
      return acc;
    }
    acc.out.push(line);
    return acc;
  }, { out: [], droppingImport: false }).out.join('\n');
  source = source.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path.join(temp, 'src/bridge.js')).href));
  source = source.slice(0, source.indexOf("process.on('SIGINT'"));
  source = source.replace('  bot.onPrivateMessage(async (event) => {', `
  const setStickerEntries = (next) => { stickerEntries = Array.isArray(next) ? next : []; };
  const getStickerEntries = () => stickerEntries;
  return {
    syncInstalledPreset, installedPresetYaml, ensureSession, ensureSlangLearnerSession, resolvePresetName, deliverPrompt, drainPromptQueue,
    sendToQQ, sendBurstToQQ, sendMessagesV2, sendStickerV2, handleIncoming, handleRecallNotice, handlePokeNotice, handlePendingAnswer, pending, startConsoleServer, cfg, state, api, promptQueues, forwardMediaRefs, rememberForwardMedia, forwardMediaKey, setStickerEntries, getStickerEntries,
    handleQuipCommand, ensureQuipSession, handleIngredientCommand, ensureIngredientSession, learnerWaiters, learnerCollectors, learnerSessions,
    ruleRounds, taverns, hotSearchDisabled,
    getSocialV2State, appendSocialV2Message, recordSentMessagesV2,
    resolveMusicCardV2, musicCfg, sendMusicCardToQQ,
    buildWakePromptV2, buildWakeSnapshotV2, sendWakePromptV2, socialV2,
    syncStickerLibrary, listStickersForV2, getStickerImageData,
    refreshMode, modeAllowed, trackTurnEvent, replayPendingWakeReasonsV2,
    collectors, setupSleepTimerV2,
    getInitialPrompt, setInitialPrompt, loadInitialPrompts, formatInitialPromptV2,
    initialPrompts, initialPromptMaxChars,
    extractMediaFromSegments, segmentsToText, fetchOneBotImage, fetchMediaData, resolveMediaList,
    emojiCdnCandidates, getImageDimensions, acceptImageBuffer, MAX_MEDIA_BYTES, bot,
    isConversationBusyV2, v2TurnStartAt, turnLeaseNoted, TURN_BUSY_LEASE_MS,
    settingFromDshNamespace, selfIdentityTextV2, buildWakeReminderPromptV2,
    getMode() { return currentMode; },
    setSelfIdentity(display, id) {
      selfDisplayName = String(display ?? '');
      selfUserId = String(id ?? '');
      selfNickname = selfDisplayName.toLowerCase() || 'deepseek';
    },
    flushQueue, retireSession,
    voiceCfg, voiceLibrary, resolveVoicePathForV2, resolveVoicePathForOperator,
    voiceBudgetCheck, sendVoiceV2, sendVoiceForV2, assertOutboundAuditOk,
    setMode(value) { currentMode = value; },
    setReady(value) { dshReady = value; },
    setPresets(value) { dshPresetIds = value; dshDefaultPreset = 'standard'; },
    resetEpoch() { sessionEpoch++; },
  };
  bot.onPrivateMessage(async (event) => {`);
  const timers = new Set();
  // globals.fetch 可以覆盖夹具 fetch；梗Wiki 客户端在真实 Node 域里，必须显式绑定同一个实现，
  // 否则它会用 globalThis.fetch 真的联网（见下方 createMemeClient 注入）。
  const effectiveFetch = typeof globals.fetch === 'function' ? globals.fetch : fakeFetch;
  // song-request 的搜索/热评函数默认用 globalThis.fetch（真实 Node 域），VM 里注入的
  // 夹具根本够不着它们：点歌流程测试因此一直在偷偷真联网，热评断言随当天网易云返回
  // 什么而红绿。这里把这几个函数的 fetchImpl 绑到夹具上，测试才真的可重复。
  const songRequestBound = {
    ...songRequest,
    searchNeteaseSongs: (query, options = {}) => songRequest.searchNeteaseSongs(query, { fetchImpl: effectiveFetch, ...options }),
    fetchHotComment: (id, options = {}) => songRequest.fetchHotComment(id, { fetchImpl: effectiveFetch, ...options })
  };
  const context = vm.createContext({
    fs, os, path, http, crypto, fileURLToPath, URL, Buffer, AbortSignal, console: { log() {}, error() {} },
    fetch: effectiveFetch,
    // 锁文件探测用（bridge.js 顶层的 consolePortInUse）；
    // 固定桩掉：测试不应该真去 netstat 宿主机。
    execFileSync: () => '',
    // process 桩要带 env：voice-core / bridge 会读 process.env.FFMPEG_PATH、FFPROBE_PATH 等。
    // 之前只给 pid/platform/kill/exit，导致 `process.env.FFMPEG_PATH` 直接抛 TypeError。
    process: { pid: process.pid, platform: process.platform, kill: process.kill, env: {}, exit: (code) => { throw new Error('unexpected exit ' + code); } },
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timers.add(timer); return timer; },
    clearTimeout, setInterval: () => ({ unref() {} }), clearInterval: () => {},
    NodeApiClient: class { constructor() { return api; } },
    SnowLumaWebSocketClient: FakeBot, text: (s) => s,
    // 点歌卡片走 SDK 的 MessageChain；夹具只记录，不会真的发 QQ。
    chain: () => ({
      music: (options) => ({ type: 'music', data: options }),
      json: (data) => ({ type: 'json', data: { data: typeof data === 'string' ? data : JSON.stringify(data) } }),
    }),
    discoverDshLaunchToken: () => '', unwrap, createTurnCollector,
    // DSH 端点自愈（#63）只在探活失败时调用；夹具里给一个桩，避免测试真的去扫本机端口。
    // 需要验证自愈逻辑的用例可以用 globals 覆盖它。
    discoverDshBaseUrl: async () => null,
    resolveInstalledPreset, synchronizePreset, renderPatch,
    ...markdown, ...sensitive, ...wait, ...safeFetch, ...forward, ...cardText, ...musicInfo, ...slang, ...sticker,
    ...modelPrices, ...tokenLedger, ...voiceLib, ...stateAcl, ...presetPrompt, ...roleCard, ...memeWiki, ...songRequestBound, ...fortune, ...commandHelp, ...gameFacts, ...petpet, ...quip, ...ruleRumor, ...ingredient, ...hotSearch, ...egoVisit, ...joinDisclaimer, ...githubCard, ...tavern, ...botRiff,
    // 梗Wiki 客户端是在**真实 Node 域**加载的模块，它默认用 globalThis.fetch（真网络）。
    // VM 里必须把 fetch 绑到夹具上，否则测试会真的去访问 cnmeme.wiki。
    createMemeClient: (options = {}) => memeWiki.createMemeClient({ fetchImpl: effectiveFetch, ...options }),
    // GitHub 卡片处理器默认关闭外网抓取，防止测试消息里带 github.com 链接时真打 API/起浏览器。
    createGitHubCardHandler: (options = {}) => githubCard.createGitHubCardHandler({
      ...options,
      fetchRepo: options.fetchRepo ?? (async () => { throw Object.assign(new Error('offline stub'), { status: 404 }); }),
      renderPng: options.renderPng ?? (async () => { throw new Error('offline stub'); }),
    }),
    // 桥接的出图出口会调归一化（体积/动图抽帧）：VM 里必须能拿到这几个函数。
    normalizeImageForModel: mediaNormalize.normalizeImageForModel,
    probeFfmpegWrite: mediaNormalize.probeFfmpegWrite,
    sniffImage: mediaNormalize.sniffImage,
    planNormalization: mediaNormalize.planNormalization,
    planAnimation: mediaNormalize.planAnimation,
    // ACL 收紧会 spawn icacls 去改**真实**文件系统；测试不该做这件事（同理见下面的
    // cleanupTemp / processAudioVolume 桩）。桩成成功，让 hardenStateDirAcl 走正常分支。
    hardenDir: () => ({ ok: true, detail: 'stub' }),
    // 音量靠 ffmpeg；测试环境不该真跑 ffmpeg（也不该在沙箱里 spawn）。
    // 默认桩成"按倍数记账但不转码"，调用方可用 globals 覆盖来断言真实行为。
    processAudioVolume: async (file, { volume = 1, normalize = false, loudness = 'normal' } = {}) => {
      const v = Number(volume);
      const changed = normalize === true || Math.abs(v - 1) > 1e-9;
      return {
        path: changed ? `${file}.vol` : file,
        converted: changed,
        applied: changed,
        volume: normalize ? 1 : v,
        loudness: normalize ? -16 : null,
        mode: normalize ? 'loudnorm' : (changed ? 'volume' : 'original'),
        detail: normalize ? `智能音量（响度归一 ${loudness === 'loud' ? -13 : loudness === 'quiet' ? -20 : -16} LUFS）`
          : (changed ? `音量 ${Math.round(v * 100)}%` : '原始音量')
      };
    },
    cleanupTemp: () => {},
    ...globals,
  });
  // Execute the pure model view in the bridge realm. Its plain-object checks
  // should see the same prototypes as real bridge messages, just as in Node.
  const modelViewSource = fs.readFileSync(path.join(root, 'src/qq-model-view.js'), 'utf8').replace(/^export /gm, '');
  vm.runInContext(`Object.assign(globalThis, (() => { ${modelViewSource}\nreturn { compactModelMessage, compactModelData, serializeModelData, describeAge, sanitizeUntrustedText }; })());`, context);
  // 严格模式：bridge.js 在生产里是 ESM（严格），而 vm 默认是 sloppy —— 后者会把
  // 「赋值给未声明变量」变成隐式全局，把 ReferenceError 藏起来（真的因此漏过一个：
  // #83 把模块级 sendChain 换成按会话 Map 后，语音/表情发送里的两处赋值没写 let，
  // 测试全绿、生产必炸）。夹具必须与生产同模式。
  vm.runInContext('"use strict";\n' + source + '\nglobalThis.auditReady = main();', context);
  const bridge = await context.auditReady;
  bridge.setPresets(['standard', 'qq-chat', 'qq-chat-v2']);
  bridge.setReady(true);
  return { ...bridge, calls, temp, async close() {
    for (const timer of timers) clearTimeout(timer);
    fs.rmSync(temp, { recursive: true, force: true });
  } };
}
