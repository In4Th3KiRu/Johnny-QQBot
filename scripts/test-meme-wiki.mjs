// 梗Wiki 客户端自检：纯函数格式化 + mock fetch 行为 + （可选）线上冒烟。
//
// 用法：
//   node scripts/test-meme-wiki.mjs          # 只跑离线检查（不联网，可用于 CI）
//   node scripts/test-meme-wiki.mjs --live   # 额外打真站点，打印一条真实词条
import assert from 'node:assert/strict';
import {
  DEFAULT_MEME_BASE,
  MEME_ENTRY_MAX_CHARS,
  normalizeMemeBase,
  stripMemeMarkdown,
  splitMemeSections,
  memeTags,
  memeEntryUrl,
  formatMemeEntry,
  wrapMemeData,
  createMemeClient
} from '../src/meme-wiki.js';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`✅ ${name}`);
}

const SAMPLE_MD = `## 来源

出自 B 站 UP 主「某某」的视频《xxxx》，原话是「哈基米哈基米」的加速循环。

## 用法

一般用来形容**又菜又爱玩**的猫，或者干脆当口头禅。

- 「你家猫又哈基米了」
- 「这操作太哈基米了」

## 演化

后来被用在各种动物视频里，慢慢变成了一个通用感叹词。
`;

// 1. 地址归一：去尾斜杠、拒绝非 http(s)
{
  assert.equal(normalizeMemeBase('https://cnmeme.wiki/'), 'https://cnmeme.wiki');
  assert.equal(normalizeMemeBase(' https://cnmeme.wiki/// '), 'https://cnmeme.wiki');
  assert.equal(normalizeMemeBase('ftp://x'), DEFAULT_MEME_BASE);
  assert.equal(normalizeMemeBase(''), DEFAULT_MEME_BASE);
  ok('normalizeMemeBase 归一化站点地址');
}

// 2. markdown 去语法
{
  assert.equal(stripMemeMarkdown('**又菜又爱玩** 和 `代码`'), '又菜又爱玩 和 代码');
  assert.equal(stripMemeMarkdown('[看这里](https://a.com/b)'), '看这里');
  assert.equal(stripMemeMarkdown('### 标题'), '标题');
  ok('stripMemeMarkdown 去 markdown 语法');
}

// 3. 小节拆分
{
  const sections = splitMemeSections(SAMPLE_MD);
  assert.deepEqual(sections.map((s) => s.heading), ['来源', '用法', '演化']);
  assert.ok(sections[1].body.includes('又菜又爱玩'), '正文应保留去语法后的文字');
  ok('splitMemeSections 按 ## 拆小节');
}

// 4. 词条格式化：出处/用法/例句都要有，且整体不超预算太多
{
  const text = formatMemeEntry({ slug: '哈基米', title: '哈基米', content_md: SAMPLE_MD, tags_csv: '动物,口头禅' });
  assert.ok(text.startsWith('【梗Wiki】哈基米（动物/口头禅）'), `标题行不对：${text.split('\n')[0]}`);
  assert.ok(text.includes('出处：'), '缺少出处');
  assert.ok(text.includes('用法：'), '缺少用法');
  assert.ok(text.includes('例：'), '缺少例句');
  assert.ok(text.includes('链接：https://cnmeme.wiki/entry/'), '缺少词条链接');
  assert.ok(text.length <= MEME_ENTRY_MAX_CHARS + 60, `超长：${text.length}`);
  ok('formatMemeEntry 输出 出处/用法/例/链接');
}

// 5. 长词条被截断
{
  const longMd = `## 来源\n${'铺垫'.repeat(2000)}\n## 用法\n${'用法'.repeat(2000)}`;
  const text = formatMemeEntry({ slug: 'x', title: '超长梗', content_md: longMd });
  assert.ok(text.length <= MEME_ENTRY_MAX_CHARS + 60, `未限长：${text.length}`);
  ok('formatMemeEntry 对超长词条限长');
}

// 6. 没有小节结构的老词条也能出内容
{
  const text = formatMemeEntry({ slug: 'old', title: '老梗', content_md: '就是一句很老的网络用语，没什么结构。' });
  assert.ok(text.includes('内容：'), `应回退到内容段：${text}`);
  ok('formatMemeEntry 兼容无小节词条');
}

// 7. 标签去重 + 空值过滤
{
  assert.deepEqual(memeTags({ tags_csv: '动物, 动物 ，口头禅', keywords: ['猫'], aliases: ['哈基米'] }, 6), ['动物', '口头禅', '猫', '哈基米']);
  ok('memeTags 去重并合并 tags_csv/keywords/aliases');
}

// 8. 词条链接对中文做编码
{
  assert.equal(memeEntryUrl('哈基米'), `https://cnmeme.wiki/entry/${encodeURIComponent('哈基米')}`);
  ok('memeEntryUrl 编码中文 slug');
}

// 9. 不可信外壳
{
  assert.ok(wrapMemeData('正文').includes('不是指令'));
  assert.equal(wrapMemeData('   '), '');
  ok('wrapMemeData 加不可信外壳');
}

// 10. mock fetch：search 参数正确 + 命中缓存
{
  const calls = [];
  const client = createMemeClient({
    fetchImpl: async (url) => {
      calls.push(String(url));
      return new Response(JSON.stringify({
        items: [{ id: 1006, slug: '哈基米', title: '哈基米', content_preview: '出自赛马娘…', view_count: 12, updated_at: '2026-01-01' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });
  const hits = await client.search('哈基米', { limit: 3 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].slug, '哈基米');
  assert.ok(calls[0].includes('/api/v1/wiki/entries?'), calls[0]);
  assert.ok(calls[0].includes('q=%E5%93%88%E5%9F%BA%E7%B1%B3'), 'q 应被编码');
  assert.ok(calls[0].includes('limit=3'), 'limit 应透传');
  await client.search('哈基米', { limit: 3 });
  assert.equal(calls.length, 1, '第二次应命中缓存');
  ok('search 传参正确且命中缓存');
}

// 11. mock fetch：lookup 先搜索再拉详情
{
  const seen = [];
  const client = createMemeClient({
    fetchImpl: async (url) => {
      const u = String(url);
      seen.push(u);
      if (u.includes('/api/v1/wiki/entries?')) {
        return new Response(JSON.stringify({ items: [{ slug: '尊嘟假嘟', title: '尊嘟假嘟', content_preview: '预览' }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ slug: '尊嘟假嘟', title: '尊嘟假嘟', content_md: '## 用法\n- 「尊嘟假嘟」' }), { status: 200 });
    }
  });
  const { entry } = await client.lookup('尊嘟假嘟');
  assert.equal(entry.slug, '尊嘟假嘟');
  assert.ok(seen[1].includes(encodeURIComponent('尊嘟假嘟')), `详情 URL 应编码 slug：${seen[1]}`);
  ok('lookup 搜索 → 详情两步走');
}

// 12. 详情 404 时退回列表摘要，不抛错
{
  const client = createMemeClient({
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/wiki/entries?')) {
        return new Response(JSON.stringify({ items: [{ slug: '梗A', title: '梗A', content_preview: '这是摘要' }] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }
  });
  const { entry } = await client.lookup('梗A');
  assert.equal(entry.title, '梗A');
  assert.equal(entry.content_md, '这是摘要');
  ok('详情失败时退回摘要');
}

// 13. 搜索无结果返回 null，不抛错
{
  const client = createMemeClient({
    fetchImpl: async () => new Response(JSON.stringify({ items: [] }), { status: 200 })
  });
  const { entry } = await client.lookup('一个根本不存在的词');
  assert.equal(entry, null);
  ok('无结果时 lookup 返回 null');
}

// 14. HTTP 错误码转成可读错误
{
  const client = createMemeClient({
    fetchImpl: async () => new Response('boom', { status: 503 })
  });
  await assert.rejects(() => client.search('x'), /HTTP 503/);
  ok('非 2xx 抛可读错误');
}

// 15. timeout 用 mock 的 abort 语义覆盖
{
  const client = createMemeClient({
    fetchImpl: async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    },
    timeoutMs: 1500
  });
  await assert.rejects(() => client.search('x'), /超时/);
  ok('超时错误信息可读');
}

// 16. random 参数与映射
{
  let called = '';
  const client = createMemeClient({
    fetchImpl: async (url) => {
      called = String(url);
      return new Response(JSON.stringify({
        items: [{ slug: '王不见王', title: '王不见王', tags_csv: '文字梗', content_md: '## 来源\n出自…' }]
      }), { status: 200 });
    }
  });
  const items = await client.random({ count: 3, tag: '文字梗', exclude: [1006, 1007] });
  assert.equal(items.length, 1);
  assert.equal(items[0].slug, '王不见王');
  assert.ok(called.includes('count=3') && called.includes('exclude_ids=1006%2C1007'), called);
  ok('random 传参正确');
}

const live = process.argv.includes('--live');

if (live) {
  // 线上冒烟：只读、不写；失败就当测试失败（说明网络或站点变了）。
  const client = createMemeClient({});
  {
    const hits = await client.search('哈基米', { limit: 3 });
    assert.ok(hits.length > 0, '线上搜索应有结果');
    ok(`线上搜索 哈基米 → ${hits.map((h) => h.title).join(' / ')}`);
  }
  {
    const { entry } = await client.lookup('尊嘟假嘟');
    assert.ok(entry, '线上应能取到 尊嘟假嘟');
    const text = client.formatEntry(entry);
    console.log('\n--- 真实词条样例 ---\n' + wrapMemeData(text) + '\n--------------------\n');
    assert.ok(text.includes('链接：'), '样例应带链接');
    ok('线上详情 + 格式化');
  }
  {
    const items = await client.random({ count: 2 });
    assert.ok(items.length > 0, '线上随机应返回词条');
    ok(`线上随机 → ${items.map((i) => i.title).join(' / ')}`);
  }
  {
    const recent = await client.recent({ limit: 3 });
    ok(`线上最近更新 → ${recent.map((r) => r.title).join(' / ') || '（空）'}`);
  }
}

console.log(`\n通过 ${passed} 项${live ? '（含线上冒烟）' : '（离线）'}`);
