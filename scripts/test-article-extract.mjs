// 离线回归：B 站专栏正文提取、限流重试、分页（不连网、不依赖 DSH/QQ）。
// 背景：模型点开 cv 链接只看到 JS 壳，或 JSON 接口 -509 时只看标题就评内容；
// 这里保证「拿到正文/明确说没拿到」两条路都走通。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArticleTarget,
  articleJsonToPage,
  ArticleFetchError,
} from '../src/article-extract.js';
import {
  fetchReadablePage,
  clearReadableCache,
  FETCH_TEXT_MAX_CHARS,
} from '../src/web-fetch-text.js';

const ARTICLE_JSON = (text) => JSON.stringify({
  code: 0,
  data: {
    title: '未落之笔',
    author: { name: '某作者' },
    content: `<p>${text.slice(0, 12)}</p><p>${text.slice(12)}</p>`,
  },
});

test('parseArticleTarget 识别 B 站专栏与文章接口链接', () => {
  for (const url of [
    'https://www.bilibili.com/read/cv54240324',
    'https://www.bilibili.com/read/cv54240324/?spm_id_from=333',
    'https://bilibili.com/read/cv54240324',
    'https://m.bilibili.com/read/cv54240324',
    'https://www.bilibili.com/read/mobile/cv54240324',
    'https://www.bilibili.com/read/mobile?id=54240324',
    'https://api.bilibili.com/x/article/view?id=54240324',
  ]) {
    assert.deepEqual(parseArticleTarget(url), {
      kind: 'bilibili-article',
      id: '54240324',
      apiUrl: 'https://api.bilibili.com/x/article/view?id=54240324',
      canonicalUrl: 'https://www.bilibili.com/read/cv54240324',
    }, url);
  }
  assert.equal(parseArticleTarget('https://www.bilibili.com/video/BV1xx'), null);
  assert.equal(parseArticleTarget('https://example.com/read/cv54240324'), null);
  assert.equal(parseArticleTarget('javascript:alert(1)'), null);
  assert.equal(parseArticleTarget('https://www.bilibili.com/read/cvabc'), null);
});

test('articleJsonToPage 去掉 HTML 标签并保留标题/作者/正文', () => {
  const page = articleJsonToPage(JSON.parse(ARTICLE_JSON('第一段正文内容，后面还有第二段正文内容，加起来够长。')));
  assert.equal(page.title, '未落之笔');
  assert.equal(page.author, '某作者');
  assert.ok(page.text.includes('第一段正文内容'));
  assert.ok(page.text.includes('第二段正文内容'));
  assert.equal(page.text.includes('<p>'), false);
  assert.equal(page.totalChars, page.text.length);
});

test('articleJsonToPage 对限流/不存在/空正文给出明确且可区分的错误', () => {
  assert.throws(
    () => articleJsonToPage({ code: -509, message: '请求过于频繁，请稍后再试' }),
    (e) => e instanceof ArticleFetchError && e.code === -509 && e.retryable === true && /-509/.test(e.message),
  );
  assert.throws(
    () => articleJsonToPage({ code: -404 }),
    (e) => e instanceof ArticleFetchError && e.code === -404 && e.retryable === false,
  );
  assert.throws(
    () => articleJsonToPage({ code: 0, data: { title: 'x', content: '' } }),
    (e) => e instanceof ArticleFetchError && /没有正文内容/.test(e.message),
  );
  assert.throws(
    () => articleJsonToPage({ code: 0, data: { title: 'x', content: '<script>1</script>' } }),
    (e) => e instanceof ArticleFetchError && /正文解析为空/.test(e.message),
  );
});

test('fetchReadablePage 对 -509 重试后成功，并按 offset 分页', async () => {
  clearReadableCache();
  const text = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸';
  let calls = 0;
  const delays = [];
  const fakeFetch = async () => {
    calls += 1;
    if (calls === 1) return { statusCode: 200, body: JSON.stringify({ code: -509, message: '请求过于频繁' }) };
    return { statusCode: 200, body: ARTICLE_JSON(text) };
  };
  const first = await fetchReadablePage('https://www.bilibili.com/read/cv1', {
    fetchImpl: fakeFetch,
    retryDelayMs: [10, 20],
    sleep: async (ms) => delays.push(ms),
    maxChars: 6,
  });
  assert.equal(calls, 2);
  assert.deepEqual(delays, [10]);
  assert.equal(first.kind, 'bilibili-article');
  assert.equal(first.offset, 0);
  assert.equal(first.nextOffset, 6);
  assert.equal(first.text.length, 6);
  assert.equal(first.totalChars, text.length + 1); // 两段之间 htmlToText 会留一个换行
  assert.equal(first.truncated, true);

  const second = await fetchReadablePage('https://www.bilibili.com/read/cv1', {
    fetchImpl: fakeFetch,
    offset: first.nextOffset,
    maxChars: 6,
  });
  assert.equal(second.offset, 6);
  assert.equal(second.text.length, 6);
  assert.equal(second.nextOffset, 12);

  const total = first.totalChars;
  const tail = await fetchReadablePage('https://www.bilibili.com/read/cv1', {
    fetchImpl: fakeFetch,
    offset: total - 4,
    maxChars: 6,
  });
  assert.equal(tail.offset, total - 4);
  assert.equal(tail.text.length, 4);
  assert.equal(tail.nextOffset, null);
});

test('fetchReadablePage 限流最终失败时明确说正文没拿到，不伪装成功', async () => {
  clearReadableCache();
  const delays = [];
  let calls = 0;
  const fakeFetch = async () => {
    calls += 1;
    return { statusCode: 200, body: JSON.stringify({ code: -509, message: '请求过于频繁' }) };
  };
  await assert.rejects(
    () => fetchReadablePage('https://www.bilibili.com/read/cv2', {
      fetchImpl: fakeFetch,
      retryDelayMs: [5, 15],
      sleep: async (ms) => delays.push(ms),
    }),
    (e) => e.code === -509 && /正文没拿到/.test(e.message) && /不能评价文章内容/.test(e.message),
  );
  assert.equal(calls, 3);
  assert.deepEqual(delays, [5, 15]);
});

test('普通 HTML 长页按 offset/maxChars 分页，maxChars 有硬上限', async () => {
  const body = `<html><head><title>长页</title></head><body><p>${'正文'.repeat(100)}</p></body></html>`;
  const fakeFetch = async () => ({ url: 'https://example.com/a', statusCode: 200, body });
  const first = await fetchReadablePage('https://example.com/a', {
    fetchImpl: fakeFetch,
    maxChars: 10000,
  });
  assert.equal(first.title, '长页');
  assert.equal(first.totalChars, 200);
  assert.equal(first.nextOffset, null);
  assert.equal(first.truncated, false);

  const page = await fetchReadablePage('https://example.com/a', {
    fetchImpl: fakeFetch,
    offset: 10,
    maxChars: 10,
  });
  assert.equal(page.offset, 10);
  assert.equal(page.nextOffset, 20);
  assert.equal(page.text.length, 10);
  assert.equal(page.truncated, true);

  // 默认分页上限为 12000，显式要求更大也最多 30000。
  assert.equal(FETCH_TEXT_MAX_CHARS, 12000);
  const giantBody = `<html><body><p>${'字'.repeat(40000)}</p></body></html>`;
  const giant = await fetchReadablePage('https://example.com/giant', {
    fetchImpl: async () => ({ url: 'https://example.com/giant', statusCode: 200, body: giantBody }),
    maxChars: 999999,
  });
  assert.equal(giant.text.length, 30000);
  assert.equal(giant.nextOffset, 30000);
  assert.equal(giant.totalChars, 40000);
});
