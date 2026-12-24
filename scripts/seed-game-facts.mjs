// 预热共享游戏资讯库：把模块内置的已核实口径写入 state/game-facts.json（幂等，可重复运行）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGameFacts, saveGameFacts, upsertGameFact, SEED_GAME_FACTS } from '../src/game-facts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(__dirname, '..', 'state', 'game-facts.json');

let entries = fs.existsSync(file) ? loadGameFacts(file) : [];
for (const fact of SEED_GAME_FACTS) {
  const r = upsertGameFact(entries, fact);
  entries = r.entries;
  console.log(`${r.created ? '新增' : '更新'}：${r.fact.game} · ${r.fact.event}（${r.fact.platform}）`);
}
saveGameFacts(file, entries);
console.log(`已写入 ${entries.length} 条到 ${file}`);
