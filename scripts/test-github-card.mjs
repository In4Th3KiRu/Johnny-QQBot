// GitHub 仓库预览卡片离线单测：不连外网、不起真实浏览器。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGitHubCardHtml,
  createGitHubCardHandler,
  escapeHtml,
  extractGitHubRepos,
  fetchGitHubRepo,
  formatCount,
  formatGitHubCardText,
  normalizeGitHubCardConfig,
} from '../src/github-card.js';

test('extractGitHubRepos 解析常见链接、去重并过滤保留路径', () => {
  assert.deepEqual(
    extractGitHubRepos('看这个 https://github.com/In4Th3KiRu/Johnny-QQBot，挺好玩的'),
    [{ owner: 'In4Th3KiRu', repo: 'Johnny-QQBot', fullName: 'In4Th3KiRu/Johnny-QQBot', url: 'https://github.com/In4Th3KiRu/Johnny-QQBot' }],
  );
  assert.deepEqual(
    extractGitHubRepos('http://www.github.com/owner/repo.git/tree/main?tab=readme#top'),
    [{ owner: 'owner', repo: 'repo', fullName: 'owner/repo', url: 'https://github.com/owner/repo' }],
  );
  assert.deepEqual(
    extractGitHubRepos('https://github.com/explore https://github.com/topics/ai https://github.com/settings/tokens'),
    [],
  );
  assert.deepEqual(
    extractGitHubRepos('https://example.com/a/b https://github.com/only-owner'),
    [],
  );
  const multi = extractGitHubRepos('https://github.com/a/b https://github.com/A/B https://github.com/c/d', { max: 2 });
  assert.equal(multi.length, 2);
  assert.equal(multi[0].fullName, 'a/b');
  assert.equal(multi[1].fullName, 'c/d');
  assert.equal(
    extractGitHubRepos('https://github.com/a/b https://github.com/c/d', { max: 1 }).length,
    1,
  );
});

test('formatCount 与 escapeHtml', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(-5), '0');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1234), '1.2k');
  assert.equal(formatCount(12500), '13k');
  assert.equal(formatCount(1200000), '1.2M');
  assert.equal(escapeHtml('<script>"x"&\'y\'</script>'), '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;');
});

test('buildGitHubCardHtml 转义不可信字段且不含外链图片请求', () => {
  const html = buildGitHubCardHtml({
    owner: 'alice',
    repo: 'demo<xss>',
    fullName: 'alice/demo<xss>',
    url: 'https://github.com/alice/demo',
    description: '<img src=x onerror=alert(1)> 简介内容',
    stars: 4200,
    forks: 120,
    issues: 8,
    watchers: 35,
    language: 'JavaScript',
    license: 'MIT',
    archived: true,
    isFork: false,
    avatarDataUri: '',
  }, { theme: 'light' });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('demo&lt;xss&gt;'));
  assert.ok(html.includes('4.2k'));
  assert.ok(html.includes('Archived'));
  assert.ok(html.includes('JavaScript'));
  assert.ok(html.includes('MIT'));
  assert.ok(html.includes('fallback'));
  assert.ok(!/src="https?:\/\//i.test(html), 'HTML 不应直接请求外链图片');

  const dark = buildGitHubCardHtml({
    owner: 'alice',
    repo: 'dark-demo',
    fullName: 'alice/dark-demo',
    url: 'https://github.com/alice/dark-demo',
    description: '暗色主题',
    stars: 1, forks: 2, issues: 3, watchers: 4,
    language: '', license: '', archived: false, isFork: true,
    avatarDataUri: 'data:image/png;base64,AAAA',
  }, { theme: 'dark' });
  assert.ok(dark.includes('#0d1117'));
  assert.ok(dark.includes('Fork'));
  assert.ok(dark.includes('data:image/png;base64,AAAA'));
});

test('fetchGitHubRepo 正常解析并处理 404/403/非法参数', async () => {
  let calledUrl = '';
  const data = await fetchGitHubRepo('In4Th3KiRu', 'Johnny-QQBot', {
    fetchImpl: async (url, init) => {
      calledUrl = url;
      assert.equal(init.redirect, 'manual');
      assert.ok(init.headers['user-agent']);
      return new Response(JSON.stringify({
        name: 'Johnny-QQBot',
        owner: { login: 'In4Th3KiRu', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
        description: '强尼银手 QQ 机器人',
        stargazers_count: 15,
        forks_count: 3,
        open_issues_count: 1,
        subscribers_count: 2,
        language: 'JavaScript',
        license: { spdx_id: 'PolyForm-Noncommercial-1.0.0' },
        archived: false,
        fork: false,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
    fetchAvatar: async () => 'data:image/png;base64,FAKE',
  });
  assert.equal(calledUrl, 'https://api.github.com/repos/In4Th3KiRu/Johnny-QQBot');
  assert.equal(data.fullName, 'In4Th3KiRu/Johnny-QQBot');
  assert.equal(data.stars, 15);
  assert.equal(data.license, 'PolyForm-Noncommercial-1.0.0');
  assert.equal(data.avatarDataUri, 'data:image/png;base64,FAKE');

  await assert.rejects(
    () => fetchGitHubRepo('bad/owner', 'repo', { fetchImpl: async () => new Response('{}', { status: 200 }) }),
    /非法/,
  );
  await assert.rejects(
    () => fetchGitHubRepo('nobody', 'missing', { fetchImpl: async () => new Response('{}', { status: 404 }) }),
    (err) => err.status === 404,
  );
  await assert.rejects(
    () => fetchGitHubRepo('nobody', 'limited', { fetchImpl: async () => new Response('{}', { status: 403 }) }),
    (err) => err.status === 403,
  );
});

test('createGitHubCardHandler 发送图片不吞消息、缓存、冷却、文本兜底与 404 静默', async () => {
  const sentImages = [];
  const sentTexts = [];
  let fetchCalls = 0;
  let renderCalls = 0;
  let clock = 1000000;
  let failRender = false;
  let imgEnabled = true;

  const handler = createGitHubCardHandler({
    getConfig: () => ({ enabled: true, cooldownMs: 5000, repoCooldownMs: 60000, cacheTtlMs: 60000, fallbackToText: true }),
    getImageEnabled: () => imgEnabled,
    sendImage: async (key, image, opts) => { sentImages.push({ key, image, opts }); },
    sendText: async (key, text) => { sentTexts.push({ key, text }); },
    fetchRepo: async (owner, repo) => {
      fetchCalls++;
      if (repo === 'private') {
        const err = new Error('not found');
        err.status = 404;
        throw err;
      }
      if (repo === 'limited') {
        const err = new Error('rate limited');
        err.status = 403;
        throw err;
      }
      return {
        owner, repo, fullName: `${owner}/${repo}`, url: `https://github.com/${owner}/${repo}`,
        description: '测试仓库', stars: 10, forks: 2, issues: 1, watchers: 3,
        language: 'TypeScript', license: 'MIT', archived: false, isFork: false, avatarDataUri: '',
      };
    },
    fetchOgImage: async (owner, repo) => ({
      buffer: Buffer.from(`OG:${owner}/${repo}`), bytes: 12, mimeType: 'image/png', name: `${owner}-${repo}.png`,
    }),
    renderPng: async () => {
      renderCalls++;
      if (failRender) throw new Error('no browser');
      return { buffer: Buffer.from('PNG'), bytes: 3, mimeType: 'image/png', name: 'github-card.png' };
    },
    now: () => clock,
  });

  // 1) 正常命中：发图并引用原消息，且返回 false 不吞消息
  const consumed = await handler('group:1', '看这个 https://github.com/a/b 好用吗', 42);
  assert.equal(consumed, false);
  assert.equal(sentImages.length, 1);
  assert.equal(sentImages[0].opts.replyToMessageId, 42);
  assert.equal(fetchCalls, 1);
  assert.equal(renderCalls, 1);

  // 2) 同群冷却内不重复发
  clock += 1000;
  await handler('group:1', 'https://github.com/a/b', 43);
  assert.equal(sentImages.length, 1);

  // 3) 换个群命中缓存，不再重复请求 API 和截图
  clock += 1000;
  await handler('group:2', 'https://github.com/a/b', 44);
  assert.equal(sentImages.length, 2);
  assert.equal(fetchCalls, 1);
  assert.equal(renderCalls, 1);

  // 4) 同群同仓库 repoCooldown 期内仍跳过
  clock += 10000;
  await handler('group:1', 'https://github.com/a/b', 45);
  assert.equal(sentImages.length, 2);

  // 5) 404 静默跳过，不发错误文案到群里
  clock += 10000;
  await handler('group:1', 'https://github.com/a/private', 46);
  assert.equal(sentImages.length, 2);
  assert.equal(sentTexts.length, 0);

  // 6) 渲染失败 → 文本兜底
  failRender = true;
  clock += 10000;
  await handler('group:1', 'https://github.com/a/norender', 47);
  assert.equal(sentTexts.length, 1);
  assert.ok(sentTexts[0].text.includes('a/norender'));

  // 7) 图片功能关闭 → 走文本兜底
  imgEnabled = false;
  clock += 10000;
  await handler('group:1', 'https://github.com/a/textonly', 48);
  assert.equal(sentTexts.length, 2);
  assert.ok(sentTexts[1].text.includes('a/textonly'));

  // 8) API 限流（403）→ 自动回退 OpenGraph 卡片图
  imgEnabled = true;
  clock += 10000;
  const beforeOg = sentImages.length;
  await handler('group:1', 'https://github.com/a/limited', 49);
  assert.equal(sentImages.length, beforeOg + 1);
  assert.equal(sentImages.at(-1).image.buffer.toString(), 'OG:a/limited');

  // 9) 配置归一化默认值检查
  assert.equal(normalizeGitHubCardConfig({}).theme, 'light');
  assert.equal(normalizeGitHubCardConfig({ theme: 'dark' }).theme, 'dark');
  assert.ok(formatGitHubCardText({
    fullName: 'a/b', url: 'https://github.com/a/b', description: 'hi',
    stars: 5, forks: 1, issues: 0, language: 'Go', license: 'Apache-2.0',
  }).includes('Go · Apache-2.0'));
});
