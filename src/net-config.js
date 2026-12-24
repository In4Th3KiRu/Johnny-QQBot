// 联网抓取的显式上游代理配置（config.json 的 webFetch 段 / 环境变量覆盖）。
//
// 为什么需要：web_fetch / web_visit 为了 SSRF 防护，都是「本地解析 DNS → 得到公网 IP
// → 直连该 IP」，完全绕开系统代理、也绕开 Clash 的 fake-ip。于是需要代理才能访问的
// 站点（典型如 YouTube / Google）即使本机代理软件在跑也打不开。这里给抓取链路加一个
// 显式、按域名白名单启用的上游 HTTP 代理；SSRF 校验本身不变（仍然先校验解析结果）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'config.json');

let cache = { mtimeMs: -1, key: '', section: null };
let cacheKey = '';

function readSection() {
  const envKey = [
    process.env.QQ_BRIDGE_WEB_PROXY ?? '',
    process.env.QQ_BRIDGE_WEB_PROXY_DOMAINS ?? '',
  ].join('|');
  try {
    const st = fs.statSync(CONFIG_PATH);
    if (cache.mtimeMs === st.mtimeMs && envKey === cacheKey) return cache.section;
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    const section = raw && typeof raw.webFetch === 'object' && raw.webFetch ? raw.webFetch : {};
    cache = { mtimeMs: st.mtimeMs, key: envKey, section };
    cacheKey = envKey;
    return section;
  } catch {
    return null;
  }
}

export function hostMatchesDomains(hostname, domains) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  return (domains || []).some((item) => {
    const dom = String(item || '').toLowerCase().replace(/^\.+|\.+$/g, '');
    return Boolean(dom) && (host === dom || host.endsWith(`.${dom}`));
  });
}

/** 解析上游 HTTP 代理地址；只接受 http://（Clash mixed 端口即 HTTP 代理）。 */
export function parseProxyUrl(proxy) {
  try {
    const url = new URL(String(proxy ?? '').trim());
    if (url.protocol !== 'http:') return null;
    if (!url.hostname) return null;
    const port = url.port ? Number(url.port) : 80;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    const username = decodeURIComponent(url.username || '');
    const password = decodeURIComponent(url.password || '');
    const auth = username || password
      ? `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
      : '';
    return { host: url.hostname, port, auth };
  } catch {
    return null;
  }
}

function configuredProxy() {
  const section = readSection() || {};
  const proxy = parseProxyUrl(process.env.QQ_BRIDGE_WEB_PROXY ?? section.proxy ?? '');
  if (!proxy) return null;
  const rawDomains = process.env.QQ_BRIDGE_WEB_PROXY_DOMAINS ?? section.proxyDomains ?? [];
  const domains = Array.isArray(rawDomains) ? rawDomains : String(rawDomains).split(',');
  return { proxy, domains };
}

/** 该主机是否应走显式上游代理；没有配置或不在白名单时返回 null。 */
export function getProxyForHost(hostname) {
  const cfg = configuredProxy();
  if (!cfg) return null;
  if (!hostMatchesDomains(hostname, cfg.domains)) return null;
  return cfg.proxy;
}
