// 黑话学习模块新增功能自检：sources 字段、深度研究 prompt、解析。
import assert from 'node:assert/strict';
import {
  normalizeSlangEntry,
  createSlangEntry,
  parseResearchJson,
  buildResearchPrompt,
  buildSlangContext,
  promoteResearchedSlang,
  searchSlangEntries,
  SLANG_STATUS,
} from '../src/slang-learner.js';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`✅ ${name}`);
}

// 1. normalize 保留合法 sources，过滤空串并限长
{
  const e = normalizeSlangEntry({
    content: 'yyds',
    sources: ['https://example.com/a', '', ' https://example.com/b '],
  });
  assert.deepEqual(e.sources, ['https://example.com/a', 'https://example.com/b']);
  ok('normalizeSlangEntry 保留/清洗 sources');
}

// 2. createSlangEntry 支持 sources
{
  const e = createSlangEntry({ content: 'xswl', sources: ['https://example.com'] });
  assert.deepEqual(e.sources, ['https://example.com']);
  ok('createSlangEntry 支持 sources');
}

// 3. parseResearchJson 解析 sources
{
  const out = parseResearchJson('[{"content":"yyds","meaning":"永远的神","sources":["https://a",""]}]');
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].sources, ['https://a']);
  ok('parseResearchJson 解析 sources');
}

// 4. buildResearchPrompt 要求深度联网与 sources
{
  const prompt = buildResearchPrompt([{ content: 'yyds', evidence: [{ text: '这波 yyds' }] }]);
  assert.ok(prompt.includes('web_fetch'), 'prompt 应要求 web_fetch 抓正文');
  assert.ok(prompt.includes('"sources"'), 'prompt 应要求输出 sources');
  assert.ok(prompt.includes('深度联网考究'), 'prompt 应强调深度联网考究');
  ok('buildResearchPrompt 深度研究指令');
}

// 5. buildSlangContext 只注入已确认且有含义的词条
{
  const ctx = buildSlangContext([
    { content: 'a', meaning: '甲', status: SLANG_STATUS.CONFIRMED, count: 2 },
    { content: 'b', meaning: '', status: SLANG_STATUS.CONFIRMED, count: 1 },
    { content: 'c', meaning: '丙', status: SLANG_STATUS.CANDIDATE, count: 9 },
  ], 8);
  assert.ok(ctx.includes('a：甲'));
  assert.ok(!ctx.includes('b：'));
  assert.ok(!ctx.includes('c：丙'));
  ok('buildSlangContext 只注入已确认且有含义词条');
}

// 6. promoteResearchedSlang 只救“研究过且有含义”的候选
{
  const entries = [
    { content: 'old', meaning: '旧解释', status: SLANG_STATUS.CANDIDATE, lastInferenceCount: 2, count: 3 },
    { content: 'manual', meaning: '手填', status: SLANG_STATUS.CANDIDATE, lastInferenceCount: 0, count: 1 },
    { content: 'empty', meaning: '', status: SLANG_STATUS.CANDIDATE, lastInferenceCount: 2, count: 2 },
    { content: 'done', meaning: '已确认', status: SLANG_STATUS.CONFIRMED, lastInferenceCount: 1, count: 1 },
  ];
  const promoted = promoteResearchedSlang(entries);
  assert.equal(promoted, 1);
  assert.equal(entries[0].status, SLANG_STATUS.CONFIRMED);
  assert.equal(entries[1].status, SLANG_STATUS.CANDIDATE);
  assert.equal(entries[2].status, SLANG_STATUS.CANDIDATE);
  assert.equal(entries[3].status, SLANG_STATUS.CONFIRMED);
  ok('promoteResearchedSlang 只提升研究过且有含义的候选');
}

// 7. searchSlangEntries 先全库检索再截断：低 count 的冷门词也能被 q 命中
{
  const entries = [];
  for (let i = 0; i < 12; i += 1) {
    entries.push({
      content: `hot${i}`,
      meaning: `热词${i}`,
      status: SLANG_STATUS.CONFIRMED,
      count: 100 - i,
      scope: 'global',
    });
  }
  entries.push({
    content: '刘夫妻小子',
    meaning: '67 谐音梗',
    usage: '有人刷 67 时用',
    status: SLANG_STATUS.CONFIRMED,
    count: 1,
    scope: 'global',
  });
  const hit = searchSlangEntries(entries, { q: '刘夫妻', currentKey: 'group:1', max: 3 });
  assert.equal(hit.length, 1);
  assert.equal(hit[0].content, '刘夫妻小子');
  const top = searchSlangEntries(entries, { currentKey: 'group:1', max: 3 });
  assert.equal(top.length, 3);
  assert.equal(top[0].content, 'hot0');
  ok('searchSlangEntries 全库检索，低 count 冷门词可被命中');
}

// 8. searchSlangEntries 遵守 scope：群内词不串到别的群，global 词到处可见
{
  const entries = [
    { content: 'group-only', meaning: '本群口头禅', status: SLANG_STATUS.CONFIRMED, count: 1, scope: 'group:111' },
    { content: 'global-meme', meaning: '公开梗', status: SLANG_STATUS.CONFIRMED, count: 1, scope: 'global' },
  ];
  const other = searchSlangEntries(entries, { currentKey: 'group:222', max: 10 }).map((e) => e.content);
  assert.deepEqual(other, ['global-meme']);
  const own = searchSlangEntries(entries, { currentKey: 'group:111', max: 10 }).map((e) => e.content);
  assert.ok(own.includes('group-only'));
  assert.ok(own.includes('global-meme'));
  ok('searchSlangEntries 遵守 scope 隔离');
}

console.log(`\n🎉 黑话学习新增逻辑测试通过（${passed} 项）`);
