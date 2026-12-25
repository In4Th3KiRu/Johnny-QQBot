// GitHub 仓库链接自动预览卡片：
//   群里出现 https://github.com/<owner>/<repo> 时，自动拉取公开仓库元数据，
//   在本地用 HTML + 无头 Chrome/Edge 截图生成 PNG 卡片并回发到群里（不走线上模型、不耗 token）。
//
// 安全边界：
//   - 仅解析 github.com 域名且严格校验 owner/repo 字符集，跳过非仓库保留路径；
//   - API 请求固定为 https://api.github.com/repos/<owner>/<repo>，不跟随任意外部重定向；
//   - 头像通过 safeFetchBuffer 校验魔数与大小后内嵌为 data URI，渲染阶段完全离线；
//   - 所有来自 GitHub API 的文本在注入 HTML 前统一转义；
//   - 临时 HTML 与 Chrome profile 在 finally 中清理；
//   - 默认不吞掉原消息（返回 false），让正常的聊天 / @ 唤醒仍能看到该消息。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { safeFetchBuffer } from './safe-fetch.js';

export const GITHUB_REPO_RE = /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})(?=[/?#\s"'<>）)】,，。；;！!：:、]|$)/gi;

const RESERVED_OWNERS = new Set([
  'settings', 'explore', 'topics', 'notifications', 'marketplace', 'sponsors',
  'orgs', 'features', 'pricing', 'about', 'login', 'signup', 'search', 'apps',
  'collections', 'events', 'trending', 'security', 'enterprise', 'team',
  'customer-stories', 'readme', 'advisories', 'codespaces', 'copilot',
  'discussions', 'gist', 'new', 'organizations', 'account', 'pulls', 'issues',
  'stars', 'dashboard', 'site', 'terms', 'privacy', 'contact', 'join',
  'password_reset', 'sessions', 'logout', 'integrations', 'edu', 'nonprofit',
]);

const RESERVED_REPOS = new Set(['.git', '.', '..']);

const LANGUAGE_COLORS = {
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Python: '#3572A5',
  Go: '#00ADD8',
  Rust: '#dea584',
  Java: '#b07219',
  'C#': '#178600',
  'C++': '#f34b7d',
  C: '#555555',
  Vue: '#41b883',
  HTML: '#e34c26',
  CSS: '#563d7c',
  Shell: '#89e051',
  PowerShell: '#012456',
  Swift: '#F05138',
  Kotlin: '#A97BFF',
  PHP: '#4F5D95',
  Ruby: '#701516',
  Dart: '#00B4AB',
  Lua: '#000080',
};

const AVATAR_HOST_ALLOW = new Set(['avatars.githubusercontent.com', 'github.com']);

export function normalizeGitHubCardConfig(raw = {}) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const theme = c.theme === 'dark' ? 'dark' : 'light';
  const clampNum = (v, fallback, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    enabled: c.enabled !== false,
    theme,
    fallbackToText: c.fallbackToText !== false,
    cooldownMs: clampNum(c.cooldownMs, 10000, 0, 3600000),
    repoCooldownMs: clampNum(c.repoCooldownMs, 600000, 0, 86400000),
    cacheTtlMs: clampNum(c.cacheTtlMs, 600000, 0, 86400000),
    maxPerMessage: clampNum(c.maxPerMessage, 1, 1, 3),
    timeoutMs: clampNum(c.timeoutMs, 8000, 1000, 30000),
    renderTimeoutMs: clampNum(c.renderTimeoutMs, 12000, 2000, 60000),
    token: String(process.env.GITHUB_CARD_TOKEN ?? c.token ?? '').trim(),
    browserPath: String(process.env.GITHUB_CARD_BROWSER ?? c.browserPath ?? '').trim(),
  };
}

/** 从一段消息文本中提取有效的 GitHub 仓库链接，按出现顺序去重。 */
export function extractGitHubRepos(text, { max = 1 } = {}) {
  const input = String(text ?? '');
  if (!input || !/github\.com\//i.test(input)) return [];
  const limit = Math.max(1, Math.min(5, Number(max) || 1));
  const seen = new Set();
  const results = [];
  const re = new RegExp(GITHUB_REPO_RE.source, 'gi');
  let match;
  while ((match = re.exec(input)) !== null) {
    const owner = match[1];
    let repo = match[2].replace(/\.git$/i, '').replace(/[.,;:!?]+$/, '');
    if (!owner || !repo) continue;
    if (RESERVED_OWNERS.has(owner.toLowerCase())) continue;
    if (RESERVED_REPOS.has(repo.toLowerCase())) continue;
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo)) continue;
    const id = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({ owner, repo, fullName: `${owner}/${repo}`, url: `https://github.com/${owner}/${repo}` });
    if (results.length >= limit) break;
  }
  return results;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1000000) return `${(n / 1000000).toFixed(n >= 10000000 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return String(Math.floor(n));
}

function detectImageMime(buf) {
  if (!buf || buf.length < 12) return 'image/png';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a') return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return 'image/png';
}

function normalizeRepoData(raw, fallback) {
  const owner = String(raw?.owner?.login || fallback.owner);
  const repo = String(raw?.name || fallback.repo);
  const license = raw?.license?.spdx_id && raw.license.spdx_id !== 'NOASSERTION'
    ? String(raw.license.spdx_id)
    : (raw?.license?.name ? String(raw.license.name) : '');
  const topics = Array.isArray(raw?.topics)
    ? raw.topics.map((t) => String(t).trim()).filter(Boolean).slice(0, 4)
    : [];
  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    url: `https://github.com/${owner}/${repo}`,
    description: String(raw?.description ?? '').replace(/\s+/g, ' ').trim(),
    stars: Number(raw?.stargazers_count) || 0,
    forks: Number(raw?.forks_count) || 0,
    issues: Number(raw?.open_issues_count) || 0,
    watchers: Number(raw?.subscribers_count ?? raw?.watchers_count) || 0,
    language: String(raw?.language ?? '').trim(),
    license,
    archived: Boolean(raw?.archived),
    isFork: Boolean(raw?.fork),
    topics,
    avatarUrl: String(raw?.owner?.avatar_url ?? '').trim(),
    avatarDataUri: '',
    updatedAt: String(raw?.pushed_at ?? raw?.updated_at ?? '').trim(),
  };
}

/** 从公开 GitHub REST API 读取仓库元数据，并安全内嵌头像为 data URI。 */
export async function fetchGitHubRepo(owner, repo, options = {}) {
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 8000);
  const token = String(options.token ?? '').trim();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const fetchAvatar = options.fetchAvatar ?? (async (avatarUrl) => {
    let parsed;
    try { parsed = new URL(avatarUrl); } catch { return ''; }
    if (parsed.protocol !== 'https:' || !AVATAR_HOST_ALLOW.has(parsed.hostname.toLowerCase())) return '';
    // 头像只需小尺寸，降低下载体积与渲染开销。
    if (!parsed.searchParams.has('s')) parsed.searchParams.set('s', '240');
    const fetched = await safeFetchBuffer(parsed.toString(), 2 * 1024 * 1024);
    const mime = detectImageMime(fetched.buffer);
    return `data:${mime};base64,${fetched.buffer.toString('base64')}`;
  });

  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo)) {
    throw new Error('非法的 GitHub 仓库标识');
  }
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'Johnny-QQBot-GitHubCard',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('GitHub API 请求超时')), timeoutMs);
  if (typeof timer?.unref === 'function') timer.unref();
  let res;
  try {
    res = await fetchImpl(apiUrl, { headers, redirect: 'manual', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!res) throw new Error('GitHub API 无响应');
  if (res.status === 404) {
    const err = new Error(`仓库不存在或为私有：${owner}/${repo}`);
    err.status = 404;
    throw err;
  }
  if (res.status === 403 || res.status === 429) {
    const err = new Error(`GitHub API 限流（HTTP ${res.status}）`);
    err.status = res.status;
    throw err;
  }
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`GitHub API 错误（HTTP ${res.status}）`);
    err.status = res.status;
    throw err;
  }
  const raw = await res.json();
  const data = normalizeRepoData(raw, { owner, repo });
  if (data.avatarUrl) {
    try {
      data.avatarDataUri = await fetchAvatar(data.avatarUrl);
    } catch {
      data.avatarDataUri = '';
    }
  }
  return data;
}

const ICONS = {
  watchers: '<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 2c1.981 0 3.671.992 4.933 2.078 1.27 1.091 2.187 2.345 2.637 3.023a1.62 1.62 0 0 1 0 1.798c-.45.678-1.367 1.932-2.637 3.023C11.67 13.008 9.981 14 8 14s-3.671-.992-4.933-2.078C1.797 10.831.88 9.577.43 8.899a1.62 1.62 0 0 1 0-1.798c.45-.678 1.367-1.932 2.637-3.023C4.33 2.992 6.019 2 8 2ZM1.679 7.932a.12.12 0 0 0 0 .136c.411.622 1.241 1.75 2.366 2.717C5.176 11.758 6.527 12.5 8 12.5s2.825-.742 3.955-1.715c1.124-.967 1.954-2.096 2.366-2.717a.12.12 0 0 0 0-.136c-.412-.621-1.242-1.75-2.366-2.717C10.824 4.242 9.473 3.5 8 3.5s-2.825.742-3.955 1.715c-1.124.967-1.954 2.096-2.366 2.717ZM8 10a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 10Z"/></svg>',
  issues: '<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/><path d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z"/></svg>',
  stars: '<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Zm0 2.445L6.615 5.5a.75.75 0 0 1-.564.41l-3.097.45 2.24 2.184a.75.75 0 0 1 .216.664l-.528 3.084 2.769-1.456a.75.75 0 0 1 .698 0l2.77 1.456-.53-3.084a.75.75 0 0 1 .216-.664l2.24-2.183-3.096-.45a.75.75 0 0 1-.564-.41L8 2.694Z"/></svg>',
  forks: '<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/></svg>',
  octocat: '<svg viewBox="0 0 16 16" width="40" height="40" fill="currentColor" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>',
};

/** 生成离线自包含的 GitHub 仓库预览卡片 HTML（无任何外部资源请求）。 */
export function buildGitHubCardHtml(repo, { theme = 'light' } = {}) {
  const isDark = theme === 'dark';
  const palette = isDark
    ? {
      bg: '#0d1117',
      border: '#30363d',
      owner: '#c9d1d9',
      repo: '#f0f6fc',
      desc: '#8b949e',
      stat: '#e6edf3',
      label: '#8b949e',
      badgeBg: '#21262d',
      badgeText: '#c9d1d9',
      avatarBg: '#161b22',
      accent: '#2f81f7',
      octocat: '#8b949e',
      warnBg: 'rgba(210,153,34,0.18)',
      warnText: '#d29922',
    }
    : {
      bg: '#ffffff',
      border: '#d0d7de',
      owner: '#1f2328',
      repo: '#1f2328',
      desc: '#59636e',
      stat: '#1f2328',
      label: '#59636e',
      badgeBg: '#f6f8fa',
      badgeText: '#424a53',
      avatarBg: '#f6f8fa',
      accent: '#0969da',
      octocat: '#656d76',
      warnBg: '#fff8c5',
      warnText: '#9a6700',
    };

  const desc = repo.description
    ? escapeHtml(repo.description)
    : escapeHtml('No description provided.');
  const ownerInitial = escapeHtml(String(repo.owner || '?').slice(0, 1).toUpperCase());
  const avatarHtml = repo.avatarDataUri
    ? `<img class="avatar" src="${escapeHtml(repo.avatarDataUri)}" alt="" />`
    : `<div class="avatar fallback">${ownerInitial}</div>`;
  const langDot = repo.language
    ? `<span class="meta-pill"><span class="lang-dot" style="background:${escapeHtml(LANGUAGE_COLORS[repo.language] || palette.accent)}"></span>${escapeHtml(repo.language)}</span>`
    : '';
  const licensePill = repo.license
    ? `<span class="meta-pill">${escapeHtml(repo.license)}</span>`
    : '';
  const statusPill = repo.archived
    ? '<span class="status-pill">Archived</span>'
    : (repo.isFork ? '<span class="status-pill fork">Fork</span>' : '');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 960px;
    background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif;
  }
  .card {
    width: 960px;
    min-height: 460px;
    background: ${palette.bg};
    border: 2px solid ${palette.border};
    border-radius: 20px;
    padding: 58px 60px 44px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
    overflow: hidden;
  }
  .accent-strip {
    position: absolute;
    left: 0; right: 0; bottom: 0;
    height: 10px;
    background: linear-gradient(90deg, #0969da 0%, #2da44e 52%, #8250df 100%);
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 44px;
  }
  .title-col {
    flex: 1;
    min-width: 0;
  }
  .repo-title {
    font-size: 50px;
    line-height: 1.18;
    letter-spacing: -0.02em;
    word-break: break-word;
    margin-bottom: 20px;
  }
  .repo-title .owner {
    font-weight: 400;
    color: ${palette.owner};
  }
  .repo-title .slash {
    font-weight: 300;
    color: ${palette.label};
    margin: 0 2px;
  }
  .repo-title .name {
    font-weight: 800;
    color: ${palette.repo};
  }
  .desc {
    font-size: 27px;
    line-height: 1.48;
    color: ${palette.desc};
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 22px;
  }
  .meta-pill, .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 19px;
    font-weight: 600;
    padding: 5px 14px;
    border-radius: 999px;
    background: ${palette.badgeBg};
    color: ${palette.badgeText};
    border: 1px solid ${palette.border};
  }
  .status-pill {
    background: ${palette.warnBg};
    color: ${palette.warnText};
    border-color: ${palette.warnText};
  }
  .status-pill.fork {
    background: ${palette.badgeBg};
    color: ${palette.label};
    border-color: ${palette.border};
  }
  .lang-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    display: inline-block;
  }
  .avatar-wrap {
    flex-shrink: 0;
    width: 164px;
    height: 164px;
    border-radius: 24px;
    overflow: hidden;
    border: 2px solid ${palette.border};
    background: ${palette.avatarBg};
  }
  .avatar {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .avatar.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 72px;
    font-weight: 800;
    color: ${palette.label};
  }
  .bottom {
    margin-top: 40px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }
  .stats {
    display: flex;
    align-items: center;
    gap: 38px;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .stat-top {
    display: flex;
    align-items: center;
    gap: 9px;
    font-size: 27px;
    font-weight: 700;
    color: ${palette.stat};
    font-variant-numeric: tabular-nums;
  }
  .stat-top svg { color: ${palette.label}; }
  .stat-label {
    font-size: 18px;
    color: ${palette.label};
    padding-left: 31px;
  }
  .octocat {
    color: ${palette.octocat};
    display: flex;
    align-items: center;
    gap: 10px;
  }
</style>
</head>
<body>
  <div id="card" class="card">
    <div class="top">
      <div class="title-col">
        <div class="repo-title">
          <span class="owner">${escapeHtml(repo.owner)}</span><span class="slash">/</span><span class="name">${escapeHtml(repo.repo)}</span>
        </div>
        <div class="desc">${desc}</div>
        ${(langDot || licensePill || statusPill) ? `<div class="pills">${langDot}${licensePill}${statusPill}</div>` : ''}
      </div>
      <div class="avatar-wrap">${avatarHtml}</div>
    </div>
    <div class="bottom">
      <div class="stats">
        <div class="stat">
          <div class="stat-top">${ICONS.watchers}<span>${formatCount(repo.watchers)}</span></div>
          <div class="stat-label">Watchers</div>
        </div>
        <div class="stat">
          <div class="stat-top">${ICONS.issues}<span>${formatCount(repo.issues)}</span></div>
          <div class="stat-label">Issues</div>
        </div>
        <div class="stat">
          <div class="stat-top">${ICONS.stars}<span>${formatCount(repo.stars)}</span></div>
          <div class="stat-label">Stars</div>
        </div>
        <div class="stat">
          <div class="stat-top">${ICONS.forks}<span>${formatCount(repo.forks)}</span></div>
          <div class="stat-label">Forks</div>
        </div>
      </div>
      <div class="octocat">${ICONS.octocat}</div>
    </div>
    <div class="accent-strip"></div>
  </div>
</body>
</html>`;
}

/** 渲染失败时的纯文本兜底。 */
export function formatGitHubCardText(repo) {
  const lines = [`📦 ${repo.fullName}`];
  if (repo.description) lines.push(repo.description.slice(0, 180));
  const meta = [
    `⭐ ${formatCount(repo.stars)}`,
    `🍴 ${formatCount(repo.forks)}`,
    `Issues ${formatCount(repo.issues)}`,
  ];
  if (repo.language) meta.push(repo.language);
  if (repo.license) meta.push(repo.license);
  lines.push(meta.join(' · '));
  lines.push(repo.url);
  return lines.join('\n');
}

function findBrowser(browserPath = '') {
  const candidates = [
    browserPath,
    process.env.GITHUB_CARD_BROWSER,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    path.join(process.env.PROGRAMFILES || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  });
  if (!found) throw new Error('未找到可用的 Chrome/Edge 浏览器，可通过 GITHUB_CARD_BROWSER 指定路径');
  return found;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPortFile(file, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf8').trim();
        if (text) return text;
      }
    } catch {}
    await delay(100);
  }
  throw new Error('等待浏览器调试端口超时');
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
    ws.addEventListener('error', () => reject(new Error('连接浏览器调试端口失败')));
  });
}

/** 使用本机 Chrome/Edge headless + CDP 将自包含 HTML 渲染为 PNG Buffer。 */
export async function renderGitHubCardPng(html, options = {}) {
  const width = Math.max(480, Math.min(1600, Number(options.width) || 960));
  const scale = Math.max(1, Math.min(3, Number(options.scale) || 2));
  const timeoutMs = Math.max(2000, Number(options.timeoutMs) || 12000);
  const browser = findBrowser(options.browserPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'github-card-'));
  const htmlFile = path.join(tmpDir, 'card.html');
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(htmlFile, html, 'utf8');

  const child = spawn(browser, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--disable-gpu',
    '--disable-background-networking',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });

  let cdp;
  try {
    const port = (await waitForPortFile(path.join(profileDir, 'DevToolsActivePort'), timeoutMs)).split(/\r?\n/)[0];
    const deadline = Date.now() + timeoutMs;
    let target;
    while (Date.now() < deadline) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (target) break;
      } catch {}
      await delay(100);
    }
    if (!target) throw new Error('浏览器未返回可用的调试目标');
    cdp = await connectCdp(target.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 500, deviceScaleFactor: scale, mobile: false });
    await cdp.send('Page.navigate', { url: pathToFileURL(htmlFile).href });
    const navDeadline = Date.now() + timeoutMs;
    while (Date.now() < navDeadline) {
      const state = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      if (state?.result?.value === 'complete') break;
      await delay(60);
    }
    const measured = await cdp.send('Runtime.evaluate', {
      expression: '(() => { const el = document.getElementById("card") || document.body; const r = el.getBoundingClientRect(); return { width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()',
      returnByValue: true,
    });
    const finalW = Math.max(1, Number(measured?.result?.value?.width) || width);
    const finalH = Math.max(1, Number(measured?.result?.value?.height) || 460);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: finalW, height: finalH, deviceScaleFactor: scale, mobile: false });
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await delay(100);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true });
    const buffer = Buffer.from(shot.data, 'base64');
    return { buffer, bytes: buffer.length, mimeType: 'image/png', name: 'github-card.png' };
  } finally {
    try { await cdp?.send('Browser.close'); } catch {}
    try { cdp?.close(); } catch {}
    try { child.kill(); } catch {}
    await delay(200);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

/** 当 GitHub API 触发匿名限流（403/429）时，兜底抓取官方 OpenGraph 预览图（SSRF 防护 + 魔数校验）。 */
export async function fetchGitHubOgImage(owner, repo, { maxBytes = 4 * 1024 * 1024 } = {}) {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo)) {
    throw new Error('非法的 GitHub 仓库标识');
  }
  const url = `https://opengraph.githubassets.com/1/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const fetched = await safeFetchBuffer(url, maxBytes);
  return {
    buffer: fetched.buffer,
    bytes: fetched.buffer.length,
    mimeType: detectImageMime(fetched.buffer),
    name: `${owner}-${repo}.png`,
  };
}

/**
 * 创建群聊 GitHub 链接自动预览处理器。
 * 始终返回 false：不吞掉原消息，避免影响正常的 AI 对话 / @ 唤醒。
 */
export function createGitHubCardHandler({
  getConfig = () => ({}),
  getImageEnabled = () => true,
  sendImage,
  sendText,
  fetchRepo = fetchGitHubRepo,
  fetchOgImage = fetchGitHubOgImage,
  renderPng = renderGitHubCardPng,
  log = () => {},
  now = () => Date.now(),
} = {}) {
  const sessionCooldown = new Map();
  const repoCooldown = new Map();
  const cache = new Map();
  const MAX_CACHE = 40;

  function pruneMap(map, max = 500) {
    while (map.size > max) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  return async function handleGitHubCard(key, plainContent, messageRef) {
    const cfg = normalizeGitHubCardConfig(getConfig());
    if (!cfg.enabled) return false;
    const repos = extractGitHubRepos(plainContent, { max: cfg.maxPerMessage });
    if (!repos.length) return false;

    const ts = now();
    if (cfg.cooldownMs > 0 && ts - Number(sessionCooldown.get(key) || 0) < cfg.cooldownMs) {
      return false;
    }

    const targets = repos.filter((r) => {
      if (cfg.repoCooldownMs <= 0) return true;
      const rKey = `${key}:${r.fullName.toLowerCase()}`;
      return ts - Number(repoCooldown.get(rKey) || 0) >= cfg.repoCooldownMs;
    });
    if (!targets.length) return false;

    sessionCooldown.set(key, ts);
    pruneMap(sessionCooldown);

    for (const target of targets) {
      const rKey = `${key}:${target.fullName.toLowerCase()}`;
      repoCooldown.set(rKey, ts);
      pruneMap(repoCooldown);
      const cacheKey = `${target.fullName.toLowerCase()}:${cfg.theme}`;

      let repoData;
      let image = null;
      const hit = cache.get(cacheKey);
      if (hit && ts - hit.at <= cfg.cacheTtlMs) {
        repoData = hit.repo;
        image = hit.image;
      } else {
        try {
          repoData = await fetchRepo(target.owner, target.repo, {
            timeoutMs: cfg.timeoutMs,
            token: cfg.token,
          });
        } catch (error) {
          // 404（私有/不存在）静默跳过，不在群里刷报错。
          if (error?.status === 404) {
            log(`GitHub 卡片跳过 ${target.fullName}：仓库不存在或为私有`);
            continue;
          }
          // 403/429（匿名 API 限流）→ 兜底直接抓取 GitHub 官方 OpenGraph 卡片图。
          if ((error?.status === 403 || error?.status === 429) && getImageEnabled() && typeof fetchOgImage === 'function') {
            try {
              const ogImage = await fetchOgImage(target.owner, target.repo);
              cache.set(cacheKey, { at: ts, repo: null, image: ogImage });
              pruneMap(cache, MAX_CACHE);
              await sendImage(key, ogImage, { replyToMessageId: messageRef, fast: true });
              log(`GitHub 卡片已发送（OpenGraph 兜底）：${target.fullName} → ${key}`);
              continue;
            } catch (ogError) {
              log(`GitHub 卡片 OpenGraph 兜底失败（${target.fullName}）：${ogError?.message ?? ogError}`);
              continue;
            }
          }
          log(`GitHub 卡片抓取失败（${target.fullName}）：${error?.message ?? error}`);
          continue;
        }
        cache.set(cacheKey, { at: ts, repo: repoData, image: null });
        pruneMap(cache, MAX_CACHE);
      }

      if (getImageEnabled()) {
        if (!image && repoData) {
          try {
            const html = buildGitHubCardHtml(repoData, { theme: cfg.theme });
            image = await renderPng(html, { timeoutMs: cfg.renderTimeoutMs, browserPath: cfg.browserPath });
            cache.set(cacheKey, { at: ts, repo: repoData, image });
            pruneMap(cache, MAX_CACHE);
          } catch (error) {
            log(`GitHub 卡片截图失败（${target.fullName}）：${error?.message ?? error}`);
            image = null;
          }
        }
        if (image) {
          try {
            await sendImage(key, image, { replyToMessageId: messageRef, fast: true });
            log(`GitHub 卡片已发送：${repoData?.fullName ?? target.fullName} → ${key}`);
            continue;
          } catch (error) {
            log(`GitHub 卡片发图失败（${target.fullName}）：${error?.message ?? error}`);
          }
        }
      }

      if (cfg.fallbackToText && repoData && typeof sendText === 'function') {
        try {
          await sendText(key, formatGitHubCardText(repoData));
        } catch (error) {
          log(`GitHub 卡片文本兜底失败（${target.fullName}）：${error?.message ?? error}`);
        }
      }
    }
    return false;
  };
}
