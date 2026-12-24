#!/usr/bin/env node
// 把入群免责声明的 HTML 渲染成整页 PNG（供机器人入群时随文本一起发送）。
// 用本机 Chrome/Edge 的 headless + CDP：先量出整页高度，再按该高度截全页，避免留白或截断。
// 备注：在受限沙箱里 Node 可能无法直接 spawn 浏览器（EPERM）；需在普通终端/非受限环境运行。
// 用法：node scripts/render-join-disclaimer-image.mjs [html] [png] [宽度]，默认 ../强尼银手-群免责声明.html → ../强尼银手-群免责声明.png。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = path.resolve(process.argv[2] || path.join(ROOT, '..', '强尼银手-群免责声明.html'));
const outPath = path.resolve(process.argv[3] || path.join(ROOT, '..', '强尼银手-群免责声明.png'));
const width = Number(process.argv[4]) || 980;
const scale = 2;

function findBrowser() {
  const candidates = [
    process.env.JOIN_DISCLAIMER_BROWSER,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    path.join(process.env.PROGRAMFILES || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('未找到 Chrome/Edge，可用环境变量 JOIN_DISCLAIMER_BROWSER 指定浏览器路径');
  return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFile(file, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8').trim();
      if (content) return content;
    }
    await sleep(100);
  }
  throw new Error(`等待 Chrome 调试端口超时：${file}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let nextId = 1;
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { try { ws.close(); } catch {} },
    }));
    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (!msg.id || !pending.has(msg.id)) return;
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
      else res(msg.result);
    });
    ws.addEventListener('error', () => reject(new Error('连接 Chrome 调试端口失败')));
  });
}

if (!fs.existsSync(htmlPath)) throw new Error(`HTML 不存在：${htmlPath}`);
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'join-disclaimer-shot-'));
const child = spawn(findBrowser(), [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--disable-gpu',
  '--allow-file-access-from-files',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });

let cdp;
try {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const port = (await waitForFile(portFile)).split(/\r?\n/)[0];
  let target;
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (target) break;
    } catch {}
    await sleep(100);
  }
  if (!target) throw new Error('Chrome 未提供可用的页面调试目标');
  cdp = await connectCdp(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: scale, mobile: false });
  await cdp.send('Page.navigate', { url: pathToFileURL(htmlPath).href });
  for (let i = 0; i < 100; i++) {
    const state = await cdp.send('Runtime.evaluate', {
      expression: 'document.readyState',
      returnByValue: true,
    });
    if (state?.result?.value === 'complete') break;
    await sleep(100);
  }
  const heightResult = await cdp.send('Runtime.evaluate', {
    expression: '(async () => { if (document.fonts?.ready) await document.fonts.ready; return Math.ceil(document.documentElement.scrollHeight); })()',
    awaitPromise: true,
    returnByValue: true,
  });
  const height = Math.max(1, Number(heightResult?.result?.value) || 0);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await sleep(150);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true });
  const buffer = Buffer.from(shot.data, 'base64');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buffer);
  console.log(JSON.stringify({ ok: true, html: htmlPath, png: outPath, width, height, scale, bytes: buffer.length }));
} finally {
  try { await cdp?.send('Browser.close'); } catch {}
  try { child.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
