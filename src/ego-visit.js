// 用 ego-lite 的无头 Chromium 打开一个公开网页，返回渲染后的正文。
//
// 给 web-search-safe MCP 的 web_visit 工具用，专治「HTML 静态抓取读不到 JS 页面」。
//
// 安全边界（与 safe-fetch.js 同等重要）：
// - 入口先走 validateFetchUrl：只准 http/https、公网地址、80/443。
// - 每次访问都用全新的临时 profile / LOCALAPPDATA，不复用用户浏览器登录态；
// - Chromium 强制走本进程起的校验代理（EGO_LINUX_PROXY_STRICT=1 去掉全部 bypass），
//   代理对每个 HTTP 请求 / CONNECT 隧道都重新解析并校验目标地址，堵住页面跳转、
//   子资源、WebSocket 等绕过入口检查的路径；同时禁用 QUIC / 非代理解析 DNS /
//   直连 WebRTC UDP，避免浏览器自己绕开代理。
// - 访问结束（无论成败）都停掉浏览器并删除临时 profile。
// - 页面文字只是不可信数据，由 MCP 层套外壳后再交给模型。
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { connect as netConnect } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { validateFetchUrl } from './safe-fetch.js';
import { parseYouTubeTarget, fetchYouTubeTarget } from './youtube.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_BIN = path.join(ROOT, 'vendor', 'ego-lite', 'ego-linux', 'bin', 'ego-browser.mjs');

export const EGO_VISIT_TEXT_MAX_CHARS = 12000;
// 运行时一次性取回的正文上限：要比单页上限大，翻页时不用反复开浏览器。
const EGO_VISIT_TEXT_CAP = 80000;
export const EGO_VISIT_LINKS_MAX = 10;

const RUN_TIMEOUT_MS = 40000;
const STOP_TIMEOUT_MS = 8000;
const OUTPUT_CAP = 1_000_000;
const NAVIGATION_TIMEOUT_MS = 20000;

// 不在 DSH 沙箱里运行时的 Chrome/Edge 常见位置。运行时自己的 BINARY_CANDIDATES
// 只管 Linux 命令名；Windows 上必须显式给 EGO_LINUX_CHROME。
function findChrome() {
  const fromEnv = String(process.env.EGO_LINUX_CHROME ?? '').trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return '';
}

function sendSocketError(socket, status, message) {
  const body = Buffer.from(message || '');
  try {
    socket.end(
      `HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : status === 400 ? 'Bad Request' : 'Bad Gateway'}\r\n`
      + 'Connection: close\r\n'
      + 'Content-Type: text/plain; charset=utf-8\r\n'
      + `Content-Length: ${body.length}\r\n\r\n`
      + body
    );
  } catch {}
}

function connectAny(addresses, port, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    let index = 0;
    let lastError = null;
    const next = (error) => {
      if (error) lastError = error;
      if (index >= addresses.length) {
        reject(lastError || new Error('连接目标失败'));
        return;
      }
      const host = addresses[index++];
      const socket = netConnect({ host, port });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.destroy();
        next(new Error('连接目标超时'));
      }, timeoutMs);
      const onError = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        next(err);
      };
      socket.once('error', onError);
      socket.once('connect', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.removeListener('error', onError);
        resolve(socket);
      });
    };
    next();
  });
}

// 校验代理：绑定 127.0.0.1 临时端口；每个请求都按当前目标重新解析并校验。
// 即便 Chrome 被页面诱导去访问内网，也会在这里被 403 挡住。
async function startValidatingProxy() {
  const sockets = new Set();
  let closed = false;

  const track = (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };
  const guard = async (targetUrl, allowPorts) => {
    const safe = await validateFetchUrl(targetUrl, { allowPorts });
    return safe;
  };

  const server = createServer();
  server.on('connection', (socket) => {
    track(socket);
    socket.on('error', () => {});
  });

  // 明文 HTTP：Chrome 对 HTTP 代理发送 absolute-form 请求。
  server.on('request', async (req, res) => {
    res.on('error', () => {});
    let target;
    try {
      target = new URL(String(req.url ?? ''));
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      res.end('bad proxy request');
      return;
    }
    if (target.protocol !== 'http:' || target.username || target.password) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      res.end('blocked');
      return;
    }
    let safe;
    try {
      safe = await guard(target.href, [80, 443]);
    } catch {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      res.end('blocked');
      return;
    }
    const port = target.port ? Number(target.port) : 80;
    const headers = { ...req.headers, host: target.host, connection: 'close' };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    let lastError = null;
    for (const ip of safe.addresses.slice(0, 4)) {
      if (res.headersSent || res.destroyed) return;
      try {
        await new Promise((resolve, reject) => {
          let responded = false;
          const upstream = httpRequest({
            host: ip,
            port,
            method: req.method,
            path: `${target.pathname}${target.search}`,
            headers,
            agent: false,
            timeout: 15000,
          });
          const fail = (err) => {
            if (responded) {
              res.destroy();
              resolve();
            } else {
              reject(err);
            }
          };
          upstream.on('response', (upstreamRes) => {
            responded = true;
            try {
              res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
            } catch (err) {
              upstreamRes.destroy();
              reject(err);
              return;
            }
            upstreamRes.on('error', () => res.destroy());
            upstreamRes.on('end', () => resolve());
            upstreamRes.pipe(res);
          });
          upstream.on('error', fail);
          upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')));
          req.on('aborted', () => upstream.destroy());
          req.pipe(upstream);
        });
        return;
      } catch (err) {
        lastError = err;
      }
    }
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      res.end(lastError ? 'upstream failed' : 'blocked');
    } else if (!res.destroyed) {
      res.destroy();
    }
  });

  // HTTPS / WSS：Chrome 先发 CONNECT 建隧道，只允许 443 且目标必须是公网地址。
  server.on('connect', async (req, clientSocket, head) => {
    track(clientSocket);
    clientSocket.on('error', () => {});
    const authority = String(req.url ?? '');
    if (!authority || /[\s/?#@]/.test(authority)) {
      sendSocketError(clientSocket, 400, 'bad connect target');
      return;
    }
    let target;
    try {
      target = new URL(`https://${authority}`);
    } catch {
      sendSocketError(clientSocket, 400, 'bad connect target');
      return;
    }
    let safe;
    try {
      safe = await guard(target.href, [443]);
    } catch {
      sendSocketError(clientSocket, 403, 'blocked');
      return;
    }
    let upstream;
    try {
      upstream = await connectAny(safe.addresses.slice(0, 4), 443);
    } catch {
      sendSocketError(clientSocket, 502, 'upstream failed');
      return;
    }
    track(upstream);
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
    clientSocket.on('close', () => upstream.destroy());
    upstream.on('close', () => clientSocket.destroy());
    try {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) upstream.write(head);
      clientSocket.pipe(upstream);
      upstream.pipe(clientSocket);
    } catch {
      clientSocket.destroy();
      upstream.destroy();
    }
  });

  // ws:// 不经 CONNECT；不打算给页面开明文 WebSocket 转发。
  server.on('upgrade', (req, socket) => {
    track(socket);
    sendSocketError(socket, 403, 'upgrade blocked');
  });

  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  if (!port) throw new Error('无法启动校验代理');

  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      if (closed) {
        resolve();
        return;
      }
      closed = true;
      for (const socket of sockets) {
        try { socket.destroy(); } catch {}
      }
      server.close(() => resolve());
      // server.close 在仍有半开连接时可能不回调；保险丝。
      setTimeout(resolve, 1500).unref();
    }),
  };
}

function runRuntime(args, input, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };
    try {
      child = spawn(process.execPath, [RUNTIME_BIN, ...args], {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      reject(err);
      return;
    }
    const append = (current, chunk) => {
      if (current.length >= OUTPUT_CAP) return current;
      return (current + chunk.toString('utf8')).slice(0, OUTPUT_CAP);
    };
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (err) => finish(reject, err));
    child.on('close', (code) => finish(resolve, { code, stdout, stderr }));
    child.stdin.on('error', () => {});
    timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(reject, Object.assign(new Error('浏览器启动超时'), { code: 'TIMEOUT' }));
    }, timeoutMs);
    try {
      child.stdin.end(input ?? '');
    } catch {}
  });
}

function runtimeScript(url) {
  // 注意：这段代码在 ego-browser 的 AsyncFunction 里执行，page/browser/taskSpaces
  // 是运行时注入的顶层变量，不是 Node 侧变量。page.evaluate 接收的函数会被
  // source 化后送进页面执行，所以 clean 必须写在函数内部。
  return `
try {
  await taskSpaces.useOrCreate('web-visit');
  await browser.openOrReuseTab(${JSON.stringify(url)}, {
    wait: true,
    timeout: ${NAVIGATION_TIMEOUT_MS},
    settle: 500
  });
  await page.waitForTimeout(800);
  const info = await page.info();
  const data = await page.evaluate(() => {
    const clean = (value) => String(value || '')
      .replace(/\\r/g, '')
      .replace(/[\\t ]+/g, ' ')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();
    const title = clean(document.title).slice(0, 300);
    const meta = (name) => {
      const element = document.querySelector('meta[name="' + name + '"],meta[property="' + name + '"]');
      return element ? clean(element.getAttribute('content')).slice(0, 500) : '';
    };
    const description = meta('description') || meta('og:description');
    const bodyText = document.body ? clean(document.body.innerText || '') : '';
    const links = [];
    const anchors = document.querySelectorAll('a[href]');
    for (const anchor of anchors) {
      if (links.length >= ${EGO_VISIT_LINKS_MAX + 5}) break;
      const href = String(anchor.href || '');
      if (!/^https?:\\/\\//i.test(href)) continue;
      const label = clean(anchor.innerText || anchor.getAttribute('aria-label') || anchor.title).slice(0, 120);
      if (!label && !href) continue;
      links.push({ text: label, href: href.slice(0, 500) });
    }
    return {
      url: location.href,
      title,
      description,
      text: bodyText.slice(0, ${EGO_VISIT_TEXT_CAP}),
      textTotalChars: bodyText.length,
      textTruncated: bodyText.length > ${EGO_VISIT_TEXT_CAP},
      links: links.slice(0, ${EGO_VISIT_LINKS_MAX}),
    };
  });
  console.log(JSON.stringify({
    __egoVisit: true,
    ok: true,
    url: (data && data.url) || info.url || '',
    data,
  }));
} catch (error) {
  console.log(JSON.stringify({
    __egoVisit: true,
    ok: false,
    error: String((error && error.message) || error).slice(0, 600),
  }));
}
`;
}

function parseRuntimeResult(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && parsed.__egoVisit === true) return parsed;
    } catch {}
  }
  return null;
}

function genericRuntimeError(error) {
  const text = String(error?.message ?? error ?? '');
  if (error?.code === 'TIMEOUT' || /timeout|timed out/i.test(text)) {
    return '浏览器打开页面超时（网站可能响应慢或拦截了无头浏览器）';
  }
  return '浏览器打不开这个页面';
}

async function stopRuntime(env) {
  try {
    await runRuntime(['--stop'], '', env, STOP_TIMEOUT_MS);
  } catch {}
}

/**
 * 打开一个公开 http(s) 网页并读取渲染后的正文。失败时抛出可展示给模型的错误。
 * @param {string} rawUrl
 * @param {{offset?:number,maxChars?:number}} [options]
 * @returns {Promise<{url:string,title:string,description:string,text:string,textTruncated:boolean,totalChars:number,offset:number,nextOffset:number|null,links:{text:string,href:string}[]}>}
 */
export async function visitWithEgo(rawUrl, { offset = 0, maxChars = EGO_VISIT_TEXT_MAX_CHARS } = {}) {
  const raw = String(rawUrl ?? '').trim();
  const ytPageMax = Math.min(30000, Math.max(1, Math.trunc(Number(maxChars)) || EGO_VISIT_TEXT_MAX_CHARS));
  const ytTarget = parseYouTubeTarget(raw);
  if (ytTarget) {
    // YouTube 是 JS 壳且页面体积上 MB，直接开无头浏览器既慢又容易被拦；复用视频页解析。
    const page = await fetchYouTubeTarget(ytTarget.canonicalUrl);
    const fullText = String(page?.text || '');
    const start = Math.min(Math.max(0, Math.trunc(Number(offset)) || 0), fullText.length);
    const text = fullText.slice(start, start + ytPageMax);
    const end = start + text.length;
    return {
      url: ytTarget.canonicalUrl,
      title: String(page?.title || '').slice(0, 300),
      description: '',
      text,
      textTruncated: end < fullText.length,
      totalChars: fullText.length,
      offset: start,
      nextOffset: end < fullText.length ? end : null,
      links: [],
    };
  }
  const safe = await validateFetchUrl(raw, { allowPorts: [80, 443] });
  const chrome = findChrome();
  if (!chrome) throw new Error('没有找到可用的浏览器内核（Chrome/Edge），无法进行浏览器访问');

  const tempDir = await mkdtemp(path.join(tmpdir(), `dsh-ego-visit-${randomBytes(4).toString('hex')}-`));
  let proxy = null;
  let env = null;
  try {
    proxy = await startValidatingProxy();
    const profileDir = path.join(tempDir, 'ego-lite-linux', 'profile');
    const downloadsDir = path.join(tempDir, 'downloads');
    // 把默认下载目录也放进临时目录，避免不怀好意的页面往用户下载目录里丢文件。
    await mkdir(path.join(profileDir, 'Default'), { recursive: true });
    await mkdir(downloadsDir, { recursive: true });
    await writeFile(
      path.join(profileDir, 'Default', 'Preferences'),
      JSON.stringify({ download: { default_directory: downloadsDir, prompt_for_download: false } }),
      'utf8'
    );

    env = {
      ...process.env,
      LOCALAPPDATA: tempDir,
      XDG_DATA_HOME: tempDir,
      XDG_STATE_HOME: tempDir,
      EGO_LINUX_PROFILE: profileDir,
      EGO_LINUX_HEADLESS: '1',
      EGO_LINUX_CHROME: chrome,
      EGO_LINUX_PROXY: proxy.url,
      EGO_LINUX_PROXY_STRICT: '1',
      EGO_LINUX_SPACE_IDLE_MIN: '5',
      EGO_BROWSER_NO_UPDATE_NOTIFIER: '1',
      // 强制所有网络走代理：禁 QUIC（会绕开 HTTP 代理）、禁非代理 UDP、禁 DNS 直连。
      EGO_LINUX_EXTRA_ARGS: [
        '--disable-quic',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-extensions',
        '--disable-sync',
        '--no-pings',
        '--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"',
      ].join(' '),
    };

    let run;
    try {
      run = await runRuntime(['--headless'], runtimeScript(safe.url.href), env, RUN_TIMEOUT_MS);
    } catch (error) {
      console.error(`[ego-visit] runtime failed: ${error?.stack || error}`);
      throw new Error(genericRuntimeError(error));
    }
    const result = parseRuntimeResult(run.stdout);
    if (!result) {
      console.error(`[ego-visit] no result (code=${run.code}): ${String(run.stderr).slice(-1000)}`);
      throw new Error(run.code === 0 ? '浏览器没有返回页面内容' : '浏览器打开页面失败');
    }
    if (!result.ok) {
      console.error(`[ego-visit] browser error: ${result.error}`);
      throw new Error(`浏览器打不开这个页面${result.error ? `：${String(result.error).slice(0, 240)}` : ''}`);
    }
    const data = result.data || {};
    const finalUrl = String(data.url || result.url || safe.url.href);
    try {
      await validateFetchUrl(finalUrl, { allowPorts: [80, 443] });
    } catch {
      throw new Error('页面跳转到了不允许访问的地址');
    }
    if (/^chrome-error:/i.test(finalUrl)) throw new Error('浏览器打不开这个页面');

    const fullText = String(data.text || '');
    const pageMax = Math.min(30000, Math.max(1, Math.trunc(Number(maxChars)) || EGO_VISIT_TEXT_MAX_CHARS));
    const start = Math.min(Math.max(0, Math.trunc(Number(offset)) || 0), fullText.length);
    const text = fullText.slice(start, start + pageMax);
    const end = start + text.length;
    const nextOffset = end < fullText.length ? end : null;
    const links = Array.isArray(data.links)
      ? data.links
          .filter((link) => link && typeof link === 'object')
          .slice(0, EGO_VISIT_LINKS_MAX)
          .map((link) => ({
            text: String(link.text || '').slice(0, 120),
            href: String(link.href || '').slice(0, 500),
          }))
      : [];
    return {
      url: finalUrl,
      title: String(data.title || '').slice(0, 300),
      description: String(data.description || '').slice(0, 500),
      text,
      textTruncated: Boolean(data.textTruncated) || nextOffset !== null,
      totalChars: fullText.length,
      offset: start,
      nextOffset,
      links,
    };
  } finally {
    if (env) await stopRuntime(env);
    if (proxy) await proxy.close();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        await rm(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        break;
      } catch (error) {
        if (attempt === 5) console.error(`[ego-visit] temp cleanup failed: ${error?.message || error}`);
        else await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }
}

function changelogShotScript({ url, entryIds, outputPath }) {
  const config = JSON.stringify({ url, entryIds, outputPath });
  return `
try {
  const cfg = ${config};
  await taskSpaces.useOrCreate('changelog-shot');
  await browser.openOrReuseTab('about:blank', { wait: true, timeout: ${NAVIGATION_TIMEOUT_MS} });
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 980,
    height: 1000,
    deviceScaleFactor: 2,
    mobile: false
  });
  await page.goto(cfg.url, { waitUntil: 'load', timeout: ${NAVIGATION_TIMEOUT_MS} });
  await page.waitForTimeout(300);
  const data = await page.evaluate((ids) => {
    const picked = [];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) picked.push(el);
    }
    if (!picked.length) return { ok: false, error: '更新日志里找不到要截图的条目' };
    const style = document.createElement('style');
    style.textContent = [
      'html, body { margin: 0 !important; padding: 0 !important; background: #0b0d10 !important; }',
      '#dsh-changelog-shot { display: block; max-width: 900px; background: #14171c; border: 1px solid #262c36; border-radius: 14px; padding: 24px 28px; box-sizing: border-box; }',
      '#dsh-changelog-shot .entry { display: grid; grid-template-columns: 128px 1fr; gap: 0 20px; padding: 0 0 22px !important; margin: 0 0 22px !important; border-bottom: 1px solid #262c36; }',
      '#dsh-changelog-shot .entry:last-child { padding-bottom: 0 !important; margin-bottom: 0 !important; border-bottom: 0 !important; }',
      '#dsh-changelog-shot .entry .rail { padding-top: 3px !important; padding-right: 18px !important; text-align: right !important; }',
      '#dsh-changelog-shot .entry .rail::after { display: none !important; }',
      '#dsh-changelog-shot .entry .body { padding: 0 0 0 4px !important; }',
      '#dsh-changelog-shot .entry h2 { font-size: 19px !important; margin: 0 0 10px !important; color: #e6e9ef !important; line-height: 1.4 !important; }',
      '#dsh-changelog-shot .entry ul { margin: 0 !important; padding-left: 20px !important; color: #d7dde7 !important; }',
      '#dsh-changelog-shot .entry li { margin: 5px 0 !important; }',
      '#dsh-changelog-shot .chips { margin-top: 10px !important; }',
      '#dsh-changelog-shot .chip { font-size: 11px !important; padding: 4px 7px !important; }',
    ].join('\\n');
    document.head.appendChild(style);
    const card = document.createElement('div');
    card.id = 'dsh-changelog-shot';
    for (const el of picked) card.appendChild(el.cloneNode(true));
    document.body.innerHTML = '';
    document.body.appendChild(card);
    return { ok: true, count: picked.length };
  }, cfg.entryIds);
  if (!data || !data.ok) throw new Error((data && data.error) || '准备截图的页面失败');
  await page.waitForTimeout(150);
  const locator = page.locator('#dsh-changelog-shot').first();
  const box = await locator.boundingBox();
  if (!box) throw new Error('截图区域为空');
  await locator.screenshot({ path: cfg.outputPath });
  console.log(JSON.stringify({
    __egoVisit: true,
    ok: true,
    path: cfg.outputPath,
    ids: cfg.entryIds,
    box
  }));
} catch (error) {
  console.log(JSON.stringify({
    __egoVisit: true,
    ok: false,
    error: String((error && error.message) || error).slice(0, 800)
  }));
}
`;
}

/**
 * 用本地无头 Chromium 打开更新日志 HTML，把指定条目合成一张卡片截图写到 outputPath。
 * 只读本地文件，不访问网络，使用临时 profile，结束即停浏览器并清理。
 */
export async function screenshotChangelogEntries({ htmlPath, entryIds, outputPath, timeoutMs = 45000 }) {
  const ids = (Array.isArray(entryIds) ? entryIds : [entryIds])
    .map((id) => String(id ?? '').trim())
    .filter((id) => /^[A-Za-z0-9_-]+$/.test(id));
  if (!ids.length) throw new Error('没有可截图的更新日志条目');
  if (!outputPath) throw new Error('缺少截图输出路径');
  const chrome = findChrome();
  if (!chrome) throw new Error('没有找到可用的浏览器内核（Chrome/Edge），无法截图更新日志');

  const url = pathToFileURL(path.resolve(htmlPath)).href;
  await mkdir(path.dirname(outputPath), { recursive: true });
  const tempDir = await mkdtemp(path.join(tmpdir(), `dsh-changelog-shot-${randomBytes(4).toString('hex')}-`));
  let env = null;
  try {
    const profileDir = path.join(tempDir, 'ego-lite-linux', 'profile');
    await mkdir(path.join(profileDir, 'Default'), { recursive: true });
    env = {
      ...process.env,
      LOCALAPPDATA: tempDir,
      XDG_DATA_HOME: tempDir,
      XDG_STATE_HOME: tempDir,
      EGO_LINUX_PROFILE: profileDir,
      EGO_LINUX_HEADLESS: '1',
      EGO_LINUX_CHROME: chrome,
      EGO_LINUX_SPACE_IDLE_MIN: '5',
      EGO_BROWSER_NO_UPDATE_NOTIFIER: '1',
      EGO_LINUX_EXTRA_ARGS: [
        '--allow-file-access-from-files',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-extensions',
        '--disable-sync',
        '--no-pings',
      ].join(' '),
    };
    let run;
    try {
      run = await runRuntime(['--headless'], changelogShotScript({ url, entryIds: ids, outputPath }), env, timeoutMs);
    } catch (error) {
      throw new Error(`更新日志截图超时或浏览器启动失败：${error?.message || error}`);
    }
    const result = parseRuntimeResult(run.stdout);
    if (!result) {
      throw new Error(`浏览器没有返回截图结果（code=${run.code}）：${String(run.stderr || '').slice(-500)}`);
    }
    if (!result.ok) throw new Error(`更新日志截图失败：${result.error || '未知错误'}`);
    if (!existsSync(outputPath)) throw new Error('更新日志截图文件没有生成');
    return { path: outputPath, ids, box: result.box };
  } finally {
    if (env) await stopRuntime(env);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        await rm(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        break;
      } catch {
        if (attempt === 5) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }
}
