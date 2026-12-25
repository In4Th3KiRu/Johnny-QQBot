# AGENT_SETUP.md — 给 AI Coding Agent 看的一键部署说明书

> 本文件面向 **AI 编程助手 / Agent**（如 DeepSeek Harness、Claude Code、Cursor、Codex 等）。
> 当用户把本仓库链接交给你并说“帮我部署这个强尼·银手 QQ 机器人”时，请严格按本流程执行：**能自动完成的自动做，涉及账号/隐私/第三方非商业协议的必须停下来向用户确认。**

---

## 0. 项目性质与合规红线（必读）

1. **同人二创声明**：本项目基于《赛博朋克 2077》（Cyberpunk 2077）角色「强尼·银手」制作的**非商业同人二创** QQ 聊天机器人，**与 CD PROJEKT RED（CDPR）无任何官方关联、授权或背书**。
2. **上游许可**：桥接底座源自 [Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge)，采用 **PolyForm Noncommercial License 1.0.0**（仅限非商业学习/研究/个人使用）。请勿移除 `LICENSE` 或 `NOTICE.md`。
3. **SnowLuma 协议红线（EULA §5.4）**：
   - **禁止**使用自动化脚本下载、打包、复制、部署或启停 **SnowLuma** 本体或其原生组件。
   - **只能**引导用户自行前往 [SnowLuma 官方 Release 页面](https://github.com/SnowLuma/SnowLuma/releases/latest) 下载、解压、双击 `launcher.bat` 并扫码登录。
   - 部署完成后，本桥接程序只通过 OneBot v11 协议连接并探测 SnowLuma。
4. **隐私与安全默认值**：
   - 切勿把真实 `config.json`、`state/`、API Key、Cookie、QQ 号或群号提交到任何公开 git 仓库。
   - `config.json` 的 `allowAllWhenEmpty` 必须保持 `false`（白名单为空时不回任何消息）。
   - 切勿跳过 `node scripts/setup-dsh.mjs` 后强行让 QQ 会话回退到带 `bash`/文件读写权限的默认 preset。

---

## 1. 环境检查与依赖安装（Agent 自动执行）

1. **克隆仓库**（如尚未克隆）：
   ```bash
   git clone https://github.com/In4Th3KiRu/Johnny-QQBot.git
   cd Johnny-QQBot
   ```
2. **检查 Node.js 版本**：必须 **>= 22.13.0**。
   - 运行 `node -v`。若缺失或版本过低：
     - Windows：提示用户安装 Node.js 22+ LTS（如 `winget install OpenJS.NodeJS.LTS` 或官网安装包），或询问是否由你代为执行安装命令。
     - macOS / Linux：引导使用 `nvm` 或包管理器安装 Node.js 22+。
3. **安装项目依赖**：
   - 优先使用 `pnpm`（仓库已内置 `pnpm-workspace.yaml`，其中 `nodeLinker: hoisted` **不可删除**，否则 MCP 子进程会出现 `ERR_MODULE_NOT_FOUND`）：
     ```bash
     pnpm install
     ```
   - 若用户环境没有 `pnpm`，可用 `npm install`（`postinstall` 会自动运行 `scripts/patch-snowluma-sdk.mjs` 修复 `@snowluma/sdk` 的 ESM 打包问题）。
   - 安装完成后确认 `node_modules/@snowluma/sdk` 已被修补（如不确定，可手动重跑一次 `node scripts/patch-snowluma-sdk.mjs`）。
4. **可选依赖：`ffmpeg`（仅用于「摸@某人」生成 GIF 与动图多格抽帧）**：
   - 检查 `ffmpeg -version` 是否可用。
   - 若不可用，询问用户是否需要「摸头 GIF / 动图 GIF 识别」功能：
     - 需要：提示用户安装 ffmpeg（如 Windows `winget install Gyan.FFmpeg` 或放入本地目录），随后把路径写入 `config.json` 的 `socialV2.voice.ffmpegPath`（也可设环境变量 `FFMPEG_PATH`）。
     - 不需要：可跳过，文字聊天和纯文本 `!` 指令不受影响。

---

## 2. 必须向用户确认的配置项（用一次对话问清）

在生成 `config.json` 与修改角色卡前，请一次性向用户收集以下信息：

| 序号 | 问题 | 写入位置 |
| --- | --- | --- |
| 1 | **你的管理员 QQ 号（ownerQQ）是多少？**（必填） | `config.json` → `ownerQQ`、`allow.private`；**同时替换** `roles/强尼银手.md` 中所有 `<OWNER_QQ>` |
| 2 | **允许机器人回复哪些群号（allow.groups）？**（可填多个，也可先留空只测私聊） | `config.json` → `allow.groups` |
| 3 | **机器人被拉进新群时，是否自动发送「入群免责声明」？**（默认关闭） | `config.json` → `joinDisclaimer.enabled`（`true`/`false`）；**若开启**，请用户先确认/修改 `docs/templates/group-disclaimer.txt`（机器人名称、模型服务商、隐私说明）后再启用 |
| 4 | **你要使用什么 LLM / DSH 模型？**（默认 `deepseek-account` / `deepseek-flash`，也可改成自己的 provider/model） | `config.json` → `dsh.provider` / `dsh.model` / `dsh.reasoningEffort` |
| 5 | **是否需要修改强尼·银手的来历彩蛋（`roles/强尼银手.md` 的 `§一`）？** | 默认已移除原站长彩蛋，用户可按需自定义 |
| 6 | **是否要配置免费的 Tavily API Key？（强烈推荐，让强尼更聪明）** | Tavily 提供免费额度，自行前往 [app.tavily.com](https://app.tavily.com/) 注册即可获得。配置后联网搜索会额外返回**带正文的摘要**，强尼查梗/查资料/核实新闻会明显更准。写入 `config.json` → `webSearch.tavilyApiKey` 或环境变量 `TAVILY_API_KEY`（更推荐）；不填则自动跳过这一路，其他搜索源照常工作 |
| 7 | **GitHub 链接预览卡片（`githubCard`）是否保持开启？** | 默认开启，检测到 `github.com/<owner>/<repo>` 自动在本地 Chrome/Edge 截图生成预览卡（不耗 token、不吞消息）；可用 `theme: "light" \| "dark"` 切换样式，无浏览器时自动回退文本摘要；可选环境变量 `GITHUB_CARD_TOKEN` 提高 API 限额、`GITHUB_CARD_BROWSER` 指定浏览器路径 |

---

## 3. 引导用户手动安装第三方组件

### 3.1 SnowLuma（QQ 网关，用户手动完成）
向用户发送以下指引并等待用户确认完成：
1. 前往官方 Release 下载：https://github.com/SnowLuma/SnowLuma/releases/latest
   （Windows 建议选 `SnowLuma-v<版本>-win-x64.zip` 完整版）
2. 解压到一个固定目录（例如 `C:\SnowLuma`），双击 `launcher.bat`。
3. 打开启动日志里打印的 WebUI 地址（通常为 `http://localhost:5099`），用日志里的初始密码登录，同意条款 → 设置密码 → 扫码登录你的**机器人 QQ 小号**。
4. 在 SnowLuma WebUI 中开启 **OneBot v11 WebSocket 服务端**（默认 `ws://127.0.0.1:3001`）和 **HTTP API**（默认 `http://127.0.0.1:3000`），记下 **accessToken** 和解压目录。

> 拿到 SnowLuma 解压目录、端口和 token 后，由 Agent 写入 `config.json` 的 `snowluma.homeDir`、`snowluma.wsUrl`、`snowluma.httpUrl`、`snowluma.accessToken`。

### 3.2 DeepSeek Harness (DSH)
1. 确认用户已安装并能打开 DSH（桌面版或 Web 版，默认 `http://127.0.0.1:3080`；官方仓库：https://github.com/deepseek-ai/deepseek-harness）。
2. 请用户确认已在 DSH 中登录/配置好可用的模型服务商。
3. **Agent 自动执行** DSH 端 preset 与 MCP 挂载：
   ```bash
   node scripts/setup-dsh.mjs
   ```
   （脚本会安装 `qq-chat` / `qq-chat-v2` 安全预设、挂载 `snowluma` / `snowluma-host` / `web-search-safe` 三个 MCP server，并把默认模式设为 `reserved2`。）
4. **提醒用户必须完整重启 DSH**（Windows 桌面版需从**系统托盘彻底退出**再重新打开，仅关闭窗口不生效），否则 MCP 工具与预设不会加载。

---

## 4. 生成配置与注入角色卡（Agent 自动执行）

1. 复制模板（如 `config.json` 已存在，先备份再改）：
   - Windows CMD：`copy config.example.json config.json`
   - macOS / Linux / Git Bash：`cp config.example.json config.json`
2. 根据第 2 节和第 3.1 节收集的信息更新 `config.json`：
   - `ownerQQ`：填用户的管理员 QQ（数字）
   - `allow.private`：`[<用户的管理员QQ>]`
   - `allow.groups`：`[<用户的白名单群号...>]`
   - `allowAllWhenEmpty`：保持 `false`
   - `snowluma.wsUrl` / `httpUrl` / `accessToken` / `homeDir`：按用户 SnowLuma 实际值填写
   - `joinDisclaimer.enabled`：仅当用户明确要求开启且已确认修改 `docs/templates/group-disclaimer.txt` 时才设为 `true`
   - `socialV2.voice.ffmpegPath`：若第 1 步安装了 ffmpeg 且不在 PATH，填入绝对路径
   - **安全检查**：不要把 `consoleToken` 或任何 API key 打印在公开日志或提交进 git。
   - **加分提醒**：如果用户还没有配置 `Tavily API Key`，请主动告诉对方：**可以去 [app.tavily.com](https://app.tavily.com/) 免费注册一个**，配置后强尼联网搜索能拿到更完整的正文摘要，回答会聪明不少。
3. 替换角色卡占位符：
   - 在 `roles/强尼银手.md` 中将所有 `<OWNER_QQ>` 替换为用户的管理员 QQ 号。
   - **校验**：确认 `roles/强尼银手.md` 中不再残留 `<OWNER_QQ>` 字符串。
4. 可选：设置当前默认角色为「强尼银手」（启动后也可在控制台 `http://127.0.0.1:3100` →「人格与角色」页面点选切换）。

---

## 5. 启动与验收测试

1. **启动顺序**：
   1. 确认 **SnowLuma** 已登录机器人 QQ；
   2. 确认 **DSH** 已重启并正常运行；
   3. 在仓库根目录启动桥接：
      - Windows：双击 `start.bat`（或命令行 `node src/bridge.js`）
      - macOS / Linux：`node src/bridge.js`
2. **离线自检（可选，无需 QQ 登录）**：
   ```bash
   node scripts/test-join-disclaimer.mjs
   node scripts/test-role-card.mjs
   node scripts/test-fortune.mjs
   node scripts/test-command-help.mjs
   ```
3. **线上验收清单**：
   - 打开本地控制台 `http://127.0.0.1:3100`（控制台令牌见首次启动日志或 `state/console-token`），确认：
     - SnowLuma 状态为已连接
     - DSH 状态为已就绪
     - 当前角色为「强尼银手」
   - 管理员 QQ 私聊机器人发一条 `!qnhelp` → 应立刻收到纯本地指令列表（不消耗 token）。
   - 管理员 QQ 私聊发 `强尼你在吗` → 应以强尼·银手口吻回复。
   - 在白名单群里 `@机器人` 发一句测试消息 → 应能正常接话。
   - 如配置了 ffmpeg，在群里测试 `摸@某人` → 应返回摸头 GIF。
   - 如开启了 `joinDisclaimer`，确认 `docs/templates/group-disclaimer.txt` 文案符合用户要求。

---

## 6. 常见问题速查（供 Agent 排障）

| 现象 | 原因与处理 |
| --- | --- |
| `ERR_MODULE_NOT_FOUND: zod-to-json-schema` 或 MCP 显示 `disconnected` | pnpm 默认隔离式 `node_modules` 导致 ESM realpath 失效。确认 `pnpm-workspace.yaml` 含 `nodeLinker: hoisted`，执行 `pnpm install --force && node scripts/patch-snowluma-sdk.mjs` 后重启 DSH。 |
| 群里发消息毫无反应 | ① 检查 `config.json` 中 `allow.groups` 是否包含该群、`allowAllWhenEmpty` 是否为 `false`；② 确认已运行 `node scripts/setup-dsh.mjs` 且**托盘彻底重启过 DSH**；③ 查看 `state/bridge.log`。 |
| 动图 GIF 看不懂 / `摸@某人` 失败 | 未安装 ffmpeg 或 `socialV2.voice.ffmpegPath` 未正确配置。 |
| `config.json` 连不上 OneBot | 检查 `wsUrl`（WS 端口，默认 3001）与 `httpUrl`（HTTP 端口，默认 3000）是否写反，以及 `accessToken` 是否一致。 |
| `.bat` / `.cmd` 中文乱码报错 | Windows CMD 按 GBK 解析，自定义启动脚本请保持纯英文内容。 |
| 不想消耗 AI token，只想用本地玩法 | `!qnhelp`、`!运势`/`!抽签`、`!点歌`、`摸@某人`、`!酒馆`、`!怪谈` 均为纯本地/免模型指令；停用 DSH 或设为仅本地快路径即可。 |

---

## 7. 给用户的一句话提示示例

如果部署后用户想二次定制，可以提醒他们：
- 人格卡在 `roles/强尼银手.md`，修改后下一条消息即生效，无需重启 DSH。
- 战术对线补充卡在 `roles/supplements/对线.md`，平时不注入，只有被持续挑衅时才按分级挂载。
- 更多安全基线与控制台说明见 [RULES.md](RULES.md) 与 [docs/README.md](docs/README.md)。
