# 强尼·银手 QQ 机器人（角色卡 & 群聊玩法合集）

**中文** | [English](README.en.md)

> **⚠️ 同人二创声明**：本项目是基于游戏《赛博朋克 2077》（Cyberpunk 2077）角色「强尼·银手」制作的**非商业同人二创产物，与 CD PROJEKT RED（CDPR）无关**（无官方关联、授权或背书）。

本项目是基于开源项目 **[Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge)** 二次定制的 **「强尼·银手」QQ 聊天机器人角色卡与公开玩法集合**，已移除个人私密配置、聊天记录、API 密钥及私人游戏服联动模块。

> **🤖 最简部署（直接丢给你的 AI 助手）**
> 本仓库内置了专门给 AI Coding Agent 看的一键部署说明书：**[`AGENT_SETUP.md`](AGENT_SETUP.md)**。
> 你只需要把本仓库链接 `https://github.com/In4Th3KiRu/Johnny-QQBot` 发给你的 AI 助手（DeepSeek Harness / Claude Code / Cursor / Codex 等），并说：
> `请阅读仓库里的 AGENT_SETUP.md，帮我在本机安装缺少的依赖并配置好强尼·银手 QQ 机器人。`
> 助手会自动帮你装好依赖、检查环境、引导你手动下载 SnowLuma 与填写配置。

> **致谢与合规声明**
> - 桥接底座来自 **[Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge)**（许可协议：**PolyForm Noncommercial License 1.0.0**，仅限非商业学习/研究/个人使用）。本仓库完整保留原项目 [`LICENSE`](LICENSE) 与 [`NOTICE.md`](NOTICE.md) 版权声明。
> - QQ 网关 **[SnowLuma](https://github.com/SnowLuma/SnowLuma)** 依其协议禁止二次分发，本仓库**不包含** SnowLuma 源码或二进制文件，请自行前往 [SnowLuma 官方页面](https://github.com/SnowLuma/SnowLuma/releases/latest) 下载并按说明启动。
> - 模型会话端 **[DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness)** 请自行前往官方渠道安装。

## 包含的角色卡与玩法

### 角色与对话系统
- **强尼·银手角色卡**（[`roles/强尼银手.md`](roles/强尼银手.md)）：包含认主规则、口吻风格、分寸边界、梗识别、认脸话术、分享卡片与歌词评论规则。
- **对线战术补充卡**（[`roles/supplements/对线.md`](roles/supplements/对线.md) + `src/role-supplement.js`）：仅在检测到被持续挑衅时按分级自动挂载，平时不占用人设。
- **二代仿真群友框架**：自主读未读消息、选择性插话、主动分享、防刷限流、上下文压缩、本地 Web 控制台与令牌统计。
- **黑话自学习 / 梗 Wiki / 游戏资讯共享事实库**：`slang-learner.js`、`meme-wiki.js`、`game-facts.js`。
- **多媒体与网页能力**：动图 GIF 多格抽帧、合并转发解析、网易云/B 站分享卡片与歌词读取、联网搜图再发、以图搜人、动态网页只读浏览（`ego-lite`）、表情包库、游戏结算接梗（`bot-riff.js`）。

### 群友可用指令（`!` / `！`）
| 指令 | 说明 | 依赖模型 |
| --- | --- | --- |
| `!qnhelp` | 列出所有群友可用指令 | 纯本地 |
| `!运势` / `!抽签` | 每日确定性运势 / 抽签 | 纯本地 |
| `!点歌 歌名` | 搜索网易云音乐并发送卡片（回复数字选歌） | 纯本地 |
| `摸@某人` / `rua@某人` | 使用对方头像生成摸头 GIF（需配置 ffmpeg） | 纯本地 |
| `!酒馆 [主题\|状态\|结束]` / `!选 1/2/3` | 纯本地群聊文字冒险 | 纯本地 |
| `!怪谈` / `!怪谈 状态` / `!怪谈 结束` | 纯本地群聊规则怪谈 | 纯本地 |
| `!嘴替 场景或原话` | 生成三份不同口气的嘴替回复 | 可选模型（可回退模板） |
| `!成分 [@某人]` | 统计最近 3 天聊天生成群友兴趣/风格报告 | 可选模型（可回退模板） |
| `!热搜` / `!热搜 状态` | 生成本群 24 小时热搜榜（含 AI 校审与本地兜底） | 可选模型（可回退本地） |
| 发 `github.com/owner/repo` | 自动识别链接并本地截图生成 GitHub 仓库预览卡（需本机 Chrome/Edge，无浏览器则回退文字；默认开启、不吞掉原消息） | 纯本地（不耗 token） |

> 本开源版已移除原作者私用模块（私人游戏服联动、个人音频库与个人更新日志自动播报）。

## 🚧 强尼·银手角色卡 v2（Work in Progress）

> **当前状态**：`强尼银手 v2` 正在作者本地 QQ 群**实测打磨中（WIP）**，**尚未合入本仓库**。
> 正式上线后，本仓库将**同时保留 v1（原版）与 v2（新版）两张角色卡**，部署或运行时可在本地控制台「人格与角色」页按需求自由选择切换。

### v2 相比 v1 的核心优化
- **大幅瘦身、提升长对话注意力权重**：角色卡从 **7,051 字符 / 176 行** 精简到 **3,219 字符 / 97 行（-54%）**，在长群聊上下文中更不容易被历史消息稀释。
- **建立统一的性格支点**：以「**嘴臭但不刻薄，狂但不蠢，真性情但不演戏**」统筹态度与分寸，替代 v1 中靠大量“不许/例外”同时踩油门和刹车的规则叠栈。
- **升级高质量日常示范**：把原本偏向“功能测试题”的示例换成 15 组更贴近 QQ 群真人节奏的短对话样本（闲聊、吐槽职场、被夸、硬件/正事答疑、晒物、认错、接烂梗、反查失败、歌卡与挑衅等）。
- **理顺底层 `qq-chat-v2` 仿真预设配合**（配套改动）：移除开局 `coding agent` 英文定位、去掉共享 preset 里写死的单一角色口癖，并解除安全/越权拒绝时的强制“礼貌客服腔”，让拒绝对话语气服从当前角色卡。

### 修补的问题
- 移除顶部会被逐字注入给模型的历史更新日志注释（白占 token 与注意力）。
- 清理早年机翻感明显的生硬黑话（`克罗姆`、`欧罗`、`小满`）。
- 去掉容易露出 AI 语C 腔的括号动作描写（如 `（冷笑）`、`（金属手指敲击桌面）`），改为纯 QQ 打字语气。
- 移除写死在常驻人设里的孤立事故补丁与具体反例，改为可泛化的判断原则（减少负向提示词过载与过拟合）。
- 降低角色卡与仿真层的规则重复与耦合（避免在角色卡里混入具体工具名或复述整套协议）。

### 新增 / 强化的特性
- **更自然的 QQ 活人感**：短句干脆、不靠高频口癖和括号动作演 NPC，闲聊点到即止，正经提问痛快展开给依据。
- **拒答不割裂**：遇到越权命令、跨会话请求等硬边界时，保持拒绝事实不变，但语气随角色卡走，不再一秒变回客服播报。
- **更清晰的分寸逻辑**：火力专对准大公司套路、品牌溢价和装腔作势；普通人自己的热爱、认真问题和管理员叫停都能干脆收放。
- **规划支持 v1 / v2 双卡切换**：正式发布后不删除 v1，用户可按群聊氛围随时在控制台热切换对比。

### v1 与 v2 对比及使用风险（上线后供选型）

| 维度 | v1（`roles/强尼银手.md`，当前默认） | v2（`roles/强尼银手v2.md`，WIP 实测中） |
| --- | --- | --- |
| **体积 / 注入开销** | 约 7,051 字符 / 176 行 | 约 3,219 字符 / 97 行（瘦身 54%） |
| **核心风格** | 补丁齐全、细则约束密、偶带语C动作括号 | 性格支点清晰、去语C化、更接近群聊活人 |
| **优点** | 历经多轮真实事故打磨，防翻车条款具体、细节稳妥，适合想“省心少出格”的群 | 上下文更省、表达更自然锋利、少 AI 模板味与客服割裂感、拒答更贴角色 |
| **缺点 / 风险** | 条文偏长、部分规则彼此牵制；容易带出括号动作、生硬黑话或“背规矩”感 | **说话可能比 v1 更冲、更直接**；因精简了大量具体反例和强制礼貌拒答词，在气氛敏感或群规较严的群里**更容易显得冒犯或顶人**；极个别超细玩法示范（如歌卡格式说明）有所浓缩，需依赖底层预设与实测微调 |

> **选型建议**：看重**稳妥、少惹事、细则兜底**优先用 **v1**；看重**活人感、锋利吐槽、角色沉浸度和更低上下文开销**，等 **v2** 正式合入后可切换体验（使用前建议先结合自己群的接受度做一轮小范围测试）。

## 使用前必做配置提醒（重要）

1. **配置管理员 QQ 号（必须）**：
   - 将 [`config.example.json`](config.example.json) 复制为 `config.json`，填写你的 `ownerQQ`、`allow.private`、`allow.groups` 与 `snowluma` 参数（**切勿提交真实 `config.json` 或 `state/`**）。
   - 打开 [`roles/强尼银手.md`](roles/强尼银手.md)，把所有 `<OWNER_QQ>` 替换为你自己的管理员 QQ 号（与 `config.json` 中 `ownerQQ` 一致）；如果你想加自己的入群来历彩蛋，也可以在 `§一` 自行编辑。
2. **确认是否启用「入群自动发送免责声明」（可选，默认关闭）**：
   - 本仓库提供了一份免责声明模板：[`docs/templates/group-disclaimer.txt`](docs/templates/group-disclaimer.txt)。
   - **部署前请先决定**：机器人被拉进新群时，是否需要自动向该群发送免责声明？
   - **需要发送**：请先根据你的机器人名称、模型服务商、隐私说明与群管理要求自行修改该模板文本，再将 `config.json` 中的 `joinDisclaimer.enabled` 设为 `true`。
   - **不需要发送**：保持 `joinDisclaimer.enabled: false` 即可。
3. **强烈推荐：自行注册免费的 Tavily API（让强尼搜得更准、更聪明）**：
   - 默认的联网搜索已能工作，但免费注册一个 [Tavily](https://app.tavily.com/) API Key 后，搜索会额外返回**带正文摘要的高质量结果**，接梗、查新游戏/新新闻/冷门资料的准确度会明显提升。
   - 填写方式：放入 `config.json` 的 `webSearch.tavilyApiKey`，或设置环境变量 `TAVILY_API_KEY`（推荐，避免密钥落盘）。不填则自动跳过这一路，不影响其他搜索源。
   - **切勿**把你的真实 API Key 提交到任何公开仓库。

---

# QQ ↔ DeepSeek Harness 桥接（上游原说明）

**English**: [README.en.md](README.en.md) | **中文**: [README.md](README.md)

> 🗂️ 文档索引（全部文档一句话说明 + 是否仍然有效）见 **[docs/README.md](docs/README.md)**；仓库目录/脚本命名约定见 **[docs/FOLDER_MAP.md](docs/FOLDER_MAP.md)**。
>
> 🔒 QQ 会话的权限边界与安全承诺见 **[RULES.md](RULES.md)**。
>
> 🎤 独立的「发语音」工具已拆到仓库上一级的 **`../voice-tool/`**（命令行 `voice-cli.mjs` / 图形界面 `voice-gui.mjs`），不再依赖 qq-bridge 运行。

把 QQ 消息接入 DSH agent：QQ 好友/群发来的消息会变成 DSH 会话里的用户消息，agent 的回复（含提问、工具审批）会发回 QQ。

> ⚠️ **当前版本 `v0.2.1-r1`，适配 DSH 0.2.1-rc.2**（0.2.0-rc.2 亦兼容；两个版本上都逐项实测：`npm run verify:adaptation`）。
> 鉴权用 `~/.dsh` 里持久化的浏览器会话签名密钥**离线铸造 Cookie** —— DSH 0.1.7 起进程启动 token
> 只存在于内存、不再落盘，旧版「从 guard 日志里读 token」的方式已失效。agent preset 是 DSH 0.1.7 起的
> `@deepseek-ai/dsh-agent-preset` Cordis 行（`~/.dsh/.agent-presets/` 目录机制已废）。协议代次
> （Cookie 鉴权 / 斜杠 RPC / `/api/remote.mux` 事件流）自 DSH `0.1.2-alpha.1` 起引入，与更早的点号
> endpoint 协议不兼容 —— **DSH `0.1.1-rc.2` 及更早**请改用 tag
> [`v0.1.0`](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.1.0)；**DSH 0.1.5-rc.1** 用
> [`v0.1.5`](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.1.5)；**DSH 0.1.7-rc.2** 用
> [`v0.1.7`](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.1.7)。
>
> v0.2.0 修的主要是**会话待处理队列读不出来**：桥接退役/重置 QQ 会话时要先清掉 DSH 侧没跑的队列，
> 而那段解析认的是一个**从来不存在的字段**（`session/control` baseline 的 `value.queues[<id>]`）——
> 于是**每一次**退役都抛 `invalid session/control baseline`，队列清不掉、旧任务继续在 DSH 里跑，
> 而日志里只有一行警告。**注意：这不是 0.2.0 引入的**——该代码随 v0.1.7 发布，报错日志早于
> 0.2.0-rc.2 的发布，0.2.0 只是把它翻了出来。现在读队列以一元 RPC `session/projections` 为主路径、
> 以 `projections[<id>].values.inbox` 为回退形状，并补了两条回归网。
> 同一轮还按 0.2.0 的真实工具清单重新对账了 QQ 安全守卫（新增 15 个必须隐藏的工具名，
> 含全局层默认启用的 `read_mcp_resource`、`plugin_manager`、`subagent_codex` 等）。
>
> 逐条改动说明见 [docs/guides/DSH_020_ADAPTATION.md](docs/guides/DSH_020_ADAPTATION.md)（0.2.0）
> 与 [docs/guides/DSH_021_ADAPTATION.md](docs/guides/DSH_021_ADAPTATION.md)（0.2.1）。
>
> **r4 主要改动**：QQ 表情包/动图链路（表情 CDN 优先、`emoji_id` 兜底、DNS 多地址故障切换）、
> 联网搜索改用与 DSH 同源的 DeepSeek 搜索（Bing 仅兜底）、`qq_wait_for_messages` 改 5 分钟长轮询、
> 控制台切模式被 5 秒轮询改回去、回合永久「繁忙」、机器人身份未注入等 issue 修复，外加一轮整体体检。
> 逐条见 [**Release v0.2.0-r4**](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.2.0-r4)。
>
> **v0.2.1-r1 主要改动**：适配 DSH 0.2.1-rc.2。修掉一处 **P0**——persona 里的 `{{cwd}}`
> 提示词变量在 0.2.1 被删除，导致**每个回合在系统提示词装配阶段直接 error、模型一次都不跑**
> （QQ 侧表现为「发消息完全没反应」）；同时把 0.2.1 新进全局层的 `working_directory`
> 与 terminal / session-query / plugin_market 一族补进安全守卫名单。
> 逐条见 [docs/guides/DSH_021_ADAPTATION.md](docs/guides/DSH_021_ADAPTATION.md)。
>
> 默认分支 `main` **就是**正式发布的版本，`git clone` 直接拿到，无需切换分支。
> `dev` 是**测试线**，持续更新、随时开发，正常状态下**领先** `main`；想跟最新改动就切过去（不保证稳定）。

```
QQ 消息 ──► SnowLuma（OneBot v11 WS）──► 本桥接进程 ──► DSH Web API (127.0.0.1:3080/api)
                                                ▲                      │
                                                └── agent 回复/提问/审批 ┘
```

## 项目展示

📽️ [AI 仿真群友 - 项目介绍视频](https://github.com/Derpyu520/qq-bridge/releases/download/v0.1.5/project-intro.mp4)（约 11 MB）

> 视频改由 **Release 附件**托管，不在仓库里——只想安装桥接的人不必再下载这 11 MB（它此前占整个仓库体积的 88%）。

## 架构

- **QQ 侧**：`@snowluma/sdk` 的 `SnowLumaWebSocketClient`（OneBot v11 WebSocket 客户端，自动重连）
- **DSH 侧**：适配 DSH 0.1.2 起引入、**0.2.1-rc.2 上逐项复核**的协议——用本机持久化签名密钥铸造会话 Cookie 鉴权、`/api/<namespace>/<method>` 斜杠 RPC、`/api/remote.mux` + `session/follow` 事件流（`session/control` 的队列读 `value.projections[<id>].values.inbox`，另有一元 `session/projections` 主路径）；复用 `AbstractApiClient` 传输层但不再依赖旧版 zod value schema。会话模型由桥接按 `config.json` 的 `dsh.model` 逐会话 `session.selectModel` 固定（默认 `deepseek-flash` = DeepSeek-V41-Flash，多模态）
- **agent 自主收发 QQ**：DSH 的 MCP 客户端（`~/.dsh/profiles/web/cordis.patch.yml` 配置）接入三个 MCP server：
  - `snowluma`（桥接自带 `src/mcp-snowluma-safe.js`）：QQ 动作**安全子集**（查状态/查群/查消息/发消息，发送强制白名单；发送工具支持可选 `replyToMessageId` 引用回复）
  - `snowluma-host`（桥接自带 `src/mcp-host-server.js`）：**只有** `snowluma_status`（只读探活 `get_login_info`）。
    ⚠️ **v0.1.5 起移除了 `start_snowluma` / `stop_snowluma`**（以及 `snowluma.allowProcessControl` 配置项）——
    原因是 **SnowLuma EULA §5.4** 规定「将其并入第三方安装包或 Docker 镜像、**通过自动化脚本部署**」
    须事先取得书面授权，而原生组件属专有组件。本程序**只探测、不部署**：SnowLuma 的安装、启动与扫码
    始终由你自己完成（详见 [NOTICE.md](NOTICE.md) 与 [RULES.md](RULES.md)）。
  - `web-search-safe`（桥接自带 `src/mcp-web-search-safe.js`）：只读 `web_search` / `web_fetch` / `web_visit`（带 SSRF 防护），供 agent 查网络用语/资料、访问群友发的网站。
    `web_search` **默认五引擎并发**（`webSearch.engines`）：DeepSeek 联网搜索（同一 Anthropic 兼容端点 + `web_search` 服务端工具，凭据按 `config.webSearch.apiKey` → 环境变量 `DEEPSEEK_API_KEY` → DSH 的 `.credentials.yaml` 顺序解析）、Bing（RSS，HTML 兜底）、360 搜索、B 站站内搜索（只收标题高度相关的条目，用来补「XX 是什么梗」这类 360 搜不到的词）、Tavily（需要 key，返回带正文摘要的结果，补「标题有、正文没有」的坑；没配 key 时这一路静默跳过）；结果按查询词相关度合并排序、去重、过滤图片/卡片类噪声。任一引擎失败只降级不阻塞（notes 里注明哪个不可用）。
    `web_fetch` 现在会**解压（gzip/deflate/br）→ 认字符集（含 GBK/GB18030）→ 从 HTML 抽出正文**（去掉 head/脚本/样式/导航，最多 12000 字符）。以前直接把响应字节当 UTF-8 丢给模型，gzip 页面拿到的是一堆 `\u001f�\b` 乱码、普通页面 6000 字符全被 `<head>` 的 meta 吃掉——这是「搜完还瞎说」的主要来源。
    `web_visit` 是给 `web_fetch` 只拿到空壳/导航的 JS 网站用的兜底：桥接内嵌 `vendor/ego-lite`（来自 CitroLabs/ego-lite，MIT）拉起一个**全新临时无头 Chromium 配置**，经 `127.0.0.1` 校验代理访问公开 http(s) 页面，等渲染后取可见文字（最多 12000 字符）和总标题/链接，用完即停并清配置；**不使用本机登录态，不能点击/登录/提交表单，不能访问内网或本机地址**。群友发来的网站也能看，但只读、无副作用。
    **黑话学习默认开启**，会把群聊里提取的词条交给所选的搜索后端。
    数据传输清单见 [NOTICE.md](NOTICE.md) 的「四、数据传输」，不需要就关掉黑话自动研究（`slang.autoResearch`）或把 `webSearch.provider` / `webSearch.engines` 收窄到单个后端。
- **会话模型**：每个 QQ 会话（私聊/群）对应一个独立的 DSH 会话，统一归组到「QQ 聊天」工作区（不再散落未分组）；映射持久化在 `state/sessions.json`
- **性格定制**：QQ 会话默认使用 `qq-chat` agent preset，`reserved2` 使用 `qq-chat-v2`。DSH 0.1.7 起 preset 不再是 `~/.dsh/.agent-presets/<名>/` 目录，而是 `plugins/qq-agent-presets/` bundle 生成并插入 profile 的一条 `@deepseek-ai/dsh-agent-preset` 行（重启 DSH 后生效）；人格与默认 DSH 一致（coding agent），仅附加 QQ 场景规则；**角色扮演**是可选机制——由控制台或管理端设置 `state/current-role.json` 注入（群友无法更改）
- **本地控制台**：桥接自带 Web 控制台 `http://127.0.0.1:3100`——左侧按操作任务分为「运行总览 / 会话与审批 / 人格与角色 / 二代仿真 / 一代仿真 / 黑话词库 / 令牌与花费 / 访问与安全 / 调试与运维 / 工具参考」十个页面，右上角搜索框可跨页定位任意功能项；支持**浅色 / 深色双主题**（顶栏一键切换，未选择时跟随系统）；切换运行模式（chat / closed-agent / reserved / reserved2）、设置角色、静默开关、查看活动日志、修改管理员/控制台令牌，全部即时生效；访问需要令牌（`config.json` 的 `consoleToken`，未配置时自动生成并打印在启动日志；控制台内可手动修改或重新生成）
  - **令牌与花费看板**：实时显示 AI 的 token 消耗与折算金额（元），可下钻到**每个群 / 每个好友 / 每一轮对话**（轮次、步数、缓存命中/未命中输入、输出、命中率、花费、峰谷时段），并有**按时间的消耗走势图**（24 小时 / 3 天 / 7 天 / 30 天，柱子按高峰/空闲着色，一眼看出什么时候烧得凶、哪几个小时是 2 倍价）。累计总量取自 DSH 的 `tokenUsage` 投影（精确，含桥接启动前的历史），逐轮明细由 `assistant/message` 的 `usage` 折叠而来；金额按 DeepSeek 官方价目表折算并区分**高峰 / 空闲时段**（高峰单价为空闲的 2 倍，已内置中国法定节假日）。详见 [docs/guides/TOKEN_USAGE_CONSOLE.md](docs/guides/TOKEN_USAGE_CONSOLE.md)
  - **人格（角色扮演）管理**：列表点选即可载入查看/编辑提示词，支持新建、保存修改、改名（自动重命名文件）、另存为副本、删除；超过注入上限或含一代专用指令会实时提示
  - **两层提示词可分别查看与修改**：「仿真提示词」（预设内置，管行为与协议，保存后同步到 DSH，需重启生效）与「人格提示词」（`roles/*.md`，管人设与语气，保存即生效）；仿真层保存前做安全不变量校验与自动备份，可一键还原
  - **会话初始提示词**（二代仿真）：「二代仿真 → 初始提示词」里可以给某个群/私聊预写一段环境说明（圈子主题、群内氛围、常见话题、忌讳），AI **只在该会话第一次唤醒时收到一次**（之后已在会话上下文里，不再重复注入）。可在群还没说过话时提前写；AI 既读不到也改不了这份设置（仅控制台接口）。会话被重置（「会话映射」里的重置或「重置二代状态」）后，下一次首次唤醒会重新带上它。字数上限见 `socialV2.initialPromptMaxChars`
  - **DSH 思考强度**：默认 `max`，可选 `high` / `low`，档位从 DSH 实际公布的能力读取，保存后下一条消息生效；控制台会明示该设置同时写入 DSH 全局默认（`~/.dsh/settings.yaml`）
- **运行模式**：
  - `chat`：白名单群 + 白名单私聊 → qq-chat 安全聊天
  - `closed-agent`：仅私聊 owner（config.json 的 ownerQQ，可在控制台设置）→ 完整工具（默认用 DSH 自己声明的默认 preset，即 `standard`；可在控制台「closed-agent preset」下拉改为任意 DSH preset），可在 QQ 上操控 DSH
  - `reserved`（一代仿真）：仿真群友，观望/活跃/试探/退场状态机，选择性参与、按空格分句发送、主动收尾
  - `reserved2`（二代仿真，运行 `setup-dsh.mjs` 后 DSH 默认）：文本不自动转发，AI 通过 `qq_get_unread_messages` / `qq_send_message` 等工具自主看消息、发言、等待、设置唤醒/潜水；DSH 端使用 `qq-chat-v2` preset
- **交互增强**：
  - agent 通过 `ask_user_question` 提问时，问题会转发到 QQ，回复即自动应答
  - agent 请求工具审批时，转发到 QQ，回复「通过」/「拒绝」即可决策
  - 支持 DSH 斜杠命令（如 `/model`）与 `/reset`（重置会话上下文）
  - 管理员在 QQ 里发 `/help` 可随时查看指令一览与当前可用角色（仅 ownerQQ 可用）
  - 群聊引用/回复会解析成「被引用人 + 原文」注入 DSH（如 `[引用 Derp：El Psy Kongroo是啥]机关的走狗`），让 AI 判断这句话是对谁说的，不会把群友之间引用第三方的对话误当成指向自己；引用机器人自己时会被视为必回
  - **图片/表情（含动图 GIF）**：表情包优先走 QQ 的 CDN 直链，`get_image` 失败时用 `emoji_id` 推出 CDN 地址兜底；媒体元数据保留 `emoji_id`/`summary`/`sub_type` 等字段。下载走同一套 SSRF 防护传输，并修掉了「DNS 先返回 IPv6、本机没有 IPv6 出口 → 每次白等 20 秒」的根因（改为 **IPv4 优先 + 逐地址故障切换**），动图表情不再时好时坏。单条消息上限默认 8MB / 64MP / 5 张（`socialV2.media`）
  - MCP 发送工具支持可选 `replyToMessageId`，并新增专用 `qq_reply` 工具：AI 可以先用 `qq_get_group_history` 拿到真实 messageId，再引用/回复某条消息（是否允许 AI 主动使用由人格/策略决定；桥接会检测发送类工具调用并自动跳过该回合的重复自动转发）
  - **AI 主动发图片（2026-11-27 新增）**：`qq_send_image` 可发 http(s) 图片地址或图片库 `images/` 里的文件（`qq_list_images` 查看），支持 ≤200 字 caption 与引用/@。图片走桥接内 `safeFetchBuffer`（SSRF 防护/重定向上限/大小与像素校验）或本地库读取（`safeJoinLibrary` 防目录穿越），**不接受** base64://、data:、file:// 与库外绝对路径；与文字共用发送限频（默认 10/分钟、120/小时，按会话）。配置项 `socialV2.image`（enabled/dir/maxBytes/maxCount/allowUrl）与 `socialV2.tools.sendImage` / `listImages`
- **AI 主动分享音乐卡片（2026-12-03 新增）**：`qq_send_music` 传歌名（可带歌手）或网易云数字 id，桥接用 `song-request.js` 的公开搜索接口挑最匹配的一首，走 SnowLuma 的 `music` 段发 163 卡片，点开即可播放；`dryRun=true` 只搜不发。返回 `matched` 供模型核对，匹配分过低时把网易云候选写进错误文本让它改词重试；与文字共用发送限频。点歌流程与 `qq_send_music` 都会在卡片后自动补一条文字兜底（歌名+歌手+网易云链接）：SnowLuma 的音乐签名接口失败时会静默退回旧版 `com.tencent.structmsg` 卡片，新版 QQ 上只显示「发送者版本过低，无法展示内容」，而发送接口仍返回成功，光靠返回值分辨不出来。配置项 `socialV2.music.enabled` 与 `socialV2.tools.sendMusic`
  - **AI 联网搜图再发（2026-12-11 新增）**：`qq_search_image`（`query`/`count`）三路并发搜图（360 图片 / Bing 图片 / Tavily `include_images`），逐张下载校验后落进 `images/search/<日期>/`，返回每张的 `libraryName` 与**预览图**；模型看过预览确认内容对得上，再用 `qq_send_image(image=libraryName)` 发那一张。直接转发搜索外链不行：一半是防盗链缩略图、一半是临时签名地址，QQ 客户端拉不到。配置项 `socialV2.image.search`（maxPerHour=12 按会话、cacheTtlMs=10min、previewCount、keepImages、maxAgeDays）与 `socialV2.tools.searchImage`
  - 一代仿真模式（`reserved`）下，AI 可以只输出 `[SILENT]` 表示“潜水/不接话”，桥接会静默不发送
  - 一代仿真模式（`reserved`）按空格分句：AI 用空格表示拆成多条消息；中英文/数字之间的空格也会被当成分条信号，不想分条就不要加空格（`reserved2` 不适用，分条请用 `qq_send_message` 数组）

## 前置条件

1. 运行中的 DeepSeek Harness Web（默认 `http://127.0.0.1:3080`）
2. 运行中的 SnowLuma，且配置好 OneBot WebSocket 与 HTTP API（默认 `ws://127.0.0.1:3001` / `http://127.0.0.1:3000`，`accessToken` 视配置填写）
3. Node.js ≥ 22.13

## 安装与配置

```bash
npm install        # 安装依赖（postinstall 会自动修补 @snowluma/sdk 的 ESM 打包 bug）
```

复制 `config.example.json` 为 `config.json` 后编辑：

> Windows CMD 用户请用：`copy config.example.json config.json`

> ⚠️ 真实 `config.json` 与 `state/` 不会进入公开仓库，仓库只提供脱敏的 `config.example.json` 模板。

| 字段 | 说明 |
| --- | --- |
| `dsh.baseUrl` | DSH Web 地址，默认 `http://127.0.0.1:3080` |
| `dsh.provider` / `dsh.model` / `dsh.reasoningEffort` | DSH 会话使用的模型/推理强度；若你的 DSH 没有示例中的模型，改成 DSH 设置页里可用的模型即可（选择失败只打日志，不阻塞启动） |
| `dsh.authToken` | DSH launch token（进程启动凭据）。**通常应留空**：留空时桥接用 `~/.dsh/.credentials.yaml` 里持久化的签名密钥**离线铸造**会话 Cookie，不依赖任何进程期状态（DSH 0.1.7 起启动 token 只存在于内存、日志里那条是上一个进程的陈旧值，换 Cookie 只会 401）。只有显式填了才会优先走 token 交换 |
| `dsh.authHeader` / `dsh.authPrefix` | 保留字段，当前新版 DSH 链路使用 Cookie 交换，不再直接发送该鉴权头 |
| `snowluma.wsUrl` | SnowLuma OneBot **WebSocket** 地址（如 `ws://127.0.0.1:3001`） |
| `snowluma.httpUrl` | OneBot **HTTP API** 地址（如 `http://127.0.0.1:3000`）；不要填 WebSocket 端口，否则会报 HTTP 426 |
| `snowluma.accessToken` | OneBot accessToken，未配置留空 |
| `snowluma.followDiscoveredEndpoint` | 默认 `true`。换 QQ 账号后 token 与端口都会变，桥接会自愈：重新发现并**跟随** SnowLuma 的端点（同时写回 `config.json`）。**想跑第二个实例 / 指向另一份 SnowLuma 安装（多账号、测试）时设为 `false`** —— 那时只自愈 token，绝不动 URL，也不写回 URL。详见「已知行为」 |
| `snowluma.silenceWarnMs` | 上游静默告警阈值（毫秒），默认 `600000`（10 分钟）。已连接但这么久没收到任何事件包（含心跳）时打警告；这只是**提示**，不确定性的判断交给 `good` |
| `snowluma.launcherPath` / `homeDir` | SnowLuma 安装目录（用于 token/端点自发现）。⚠️ 桥接**不会**启动或停止 SnowLuma（见 `NOTICE.md`） |
| `agentPreset` | QQ 会话使用的 DSH agent preset，默认 `qq-chat`（改性格见下文） |
| `socialV2.agentPreset` | `reserved2` 模式使用的 DSH agent preset，默认 `qq-chat-v2` |
| `socialV2.initialPromptMaxChars` | 会话「初始提示词」（控制台为某个群/私聊预写的环境说明）的字数上限，默认 2000，允许 100~8000。越界值会在启动时收敛并保持原文件不动 |
| `socialV2.media` | 图片/表情的上限：`maxBytes`（单条消息总字节，默认 8MB）、`maxPixels`（单张像素，默认 64MP）、`maxCount`（单条最多处理几张，默认 5）。越界值启动时收敛 |
| `webSearch.provider` | 联网搜索后端：`auto`（默认，按 `engines` 并发合并）/ `deepseek` / `bing` / `so360` / `bilibili` / `tavily`（单引擎时只用它，失败即报错） |
| `webSearch.engines` | `provider` 为 `auto` 时参与的引擎数组，可选 `deepseek` / `bing` / `so360` / `bilibili` / `tavily`，默认全开。例：`["deepseek","bing"]` |
| `webSearch.apiKeyEnv` / `apiKey` | 搜索凭据的环境变量名（默认 `DEEPSEEK_API_KEY`）/ 直接写死 key（不推荐）。都不设置时读 DSH 的 `$DSH_HOME/.credentials.yaml` 里同名 ref |
| `webSearch.tavilyApiKeyEnv` / `tavilyApiKey` | Tavily 的 key（默认环境变量 `TAVILY_API_KEY`，也可直接填 `tavilyApiKey`）。**不填时 tavily 这一路自动跳过**，其余引擎照常；填了才有带正文的摘要 |
| `webSearch.baseURL` / `model` / `maxUses` / `maxResults` | 搜索端点（默认 `https://api.deepseek.com/anthropic/v1`，必须 https 且解析到公网）、模型（默认 `deepseek-v4-flash`）、单次搜索最多用几次工具、合并后的返回条数上限 |
| `workspaceTitle` | QQ 会话在 DSH 界面中的归组名称，默认「QQ 聊天」 |
| `allow.private` / `allow.groups` | 白名单（QQ 号/群号数组）；留空且 `allowAllWhenEmpty: true` 时放行全部 |
| `deny.*` | 黑名单，优先于白名单 |
| `ackMessage` | 消息投递后的立即回复，空字符串关闭 |
| `sendDelayMs` | QQ 连续发送间隔，防止触发频率限制 |
| `consolePort` | 本地控制台端口，默认 `3100` |
| `consoleToken` | 控制台访问令牌；留空时启动自动生成并保存到 `state/console-token` |
| `sessionRetention` | 群会话保留期：`enabled`（默认 `true`）、`groupKeepDays`（默认 `2`）、`checkIntervalMs`（默认 `3600000`，即每小时查一次）。**按「最后一次有人发言」计时**：某个群超过 `groupKeepDays` 天没人说话，就退役该会话并删掉磁盘上的旧记录（下次有人说话自动开新会话）；私聊不受影响。判定不用会话目录 mtime —— 桥接的主动检查会定期唤醒闲置群、刷新 mtime，用 mtime 会导致死群永远清不掉。控制台「会话与审批」页可直接改天数 / 立即清理，也可走 `GET/POST /api/sessions/retention`、`POST /api/sessions/retention/run` |

> ⚠️ `allowAllWhenEmpty: true` 表示「白名单没填就全部放行」——把 agent 接入 QQ 等于把账号控制权交给了模型，建议先填白名单。

### DSH 端安装（必做：装 preset + 挂 MCP）

桥接和控制台能跑起来还不够，DSH 端还需要安装两个聊天 preset（`qq-chat` / `qq-chat-v2`）并挂载 MCP。**单机新装同样必须执行这一步**（不是只有「另一台设备」才需要），装完还要**重启 DSH**：

```bash
node scripts/setup-dsh.mjs
```

> 全新环境下脚本会把 DSH 默认模式设为 **`reserved2`（二代仿真）**，并创建本地 `state/mode.json` 兜底；这样 AI 使用 `qq_send_message` 等工具收发消息时，DSH 会自动使用 `qq-chat-v2` 模式。如果本机已存在旧的 `state/mode.json` 或 DSH 设置值，脚本会保留不覆盖。之后可在**桥接控制台**（默认 `http://127.0.0.1:3100`）顶部按钮切换模式，控制台会同时写入 DSH 设置与本地兜底文件。

详细步骤见 **[docs/guides/DSH_SETUP.md](docs/guides/DSH_SETUP.md)**。

## 完整启动流程（从零开始）

共 6 步。DSH 已安装并运行，缺的是 SnowLuma 本体 + 桥接侧的 DSH 端安装（**第 2、3 步最容易漏，漏了 QQ 上会毫无反应**）：

1. **DSH**（已运行，无需操作）
   确认 `http://127.0.0.1:3080` 能打开即可。

2. **装桥接并复制配置**
   ```bash
   git clone https://github.com/Derpyu520/qq-bridge.git
   cd qq-bridge
   npm install
   ```
   Windows CMD 用 `copy config.example.json config.json`，其他平台用 `cp config.example.json config.json`。
   **示例模板里 `allow.private` / `allow.groups` 是空数组**——空白名单 + `allowAllWhenEmpty: false` 时桥接不响应任何消息（这是刻意的 fail-closed 默认值）。白名单在第 5 步填。

3. **装 DSH 端（preset + MCP），然后重启 DSH**
   ```bash
   node scripts/setup-dsh.mjs
   ```
   装完**必须重启 DSH**——preset 与 MCP 只在 DSH 启动时加载。
   跳过这步桥接不会崩，但群聊会话拿不到 `qq-chat` preset，桥接会**拒绝建会话**（有意的安全设计：绝不回退到带 bash/文件工具的默认 preset），表现同样是 QQ 上没反应。

4. **下载并解压 SnowLuma**
   - 下载：<https://github.com/SnowLuma/SnowLuma/releases/latest> 选 `SnowLuma-v<版本>-win-x64.zip`（完整版，自带 Node 运行时；Lite 版需本机 Node 22.13+）
   - 解压到任意目录（例如 `C:\SnowLuma`），双击 `launcher.bat`

5. **首次引导（WebUI）+ 填写桥接配置**
   - 打开启动日志里的 WebUI 地址（README 写的是 `http://localhost:5099`，以你启动日志里实际打印的为准）
   - 用**启动日志中的初始密码**登录，按引导：同意条款 → 设置密码 → 接入 QQ 进程（扫码登录）
   - 在 WebUI 里配置 OneBot 连接：开启 **WebSocket 服务端** 和 **HTTP API**，分别记下**端口**（默认 WS `3001`、HTTP `3000`）和 **accessToken**（若配置了）
   - 回到 `config.json` 填好 `snowluma` 段，并把 `allow.private` / `allow.groups` 换成**你自己的 QQ 号 / 群号**：

     ```json
     "snowluma": {
       "wsUrl": "ws://127.0.0.1:3001",
       "httpUrl": "http://127.0.0.1:3000",
       "accessToken": "你在 WebUI 里配置的 token（没配置就留空）"
     }
     ```

   `wsUrl` 是 OneBot **WebSocket** 端口，`httpUrl` 是 OneBot **HTTP API** 端口（不要填成同一个 WS 端口，否则 MCP 工具会报 HTTP 426）。

6. **启动桥接**
   ```bash
   npm start          # 前台运行（崩溃不自动重启）
   ```
   看到 `SnowLuma 已连接` 即成功；然后 QQ 上给机器人账号发条消息测试。
   Windows 想要「崩溃自动重启」请改用 `start.bat`（见下节）。

## 运行与运维

```bash
npm start          # 或双击 start.bat（守护模式：崩溃自动重启，关闭窗口即停止）
```

**⚠️ 重要**：
- **桥接只能运行一个实例**（有单实例锁，重复启动会被拒绝并提示"已有实例在运行"）
- **用 start.bat 启动**（守护模式），窗口别关——桥接崩溃会在 5 秒后自动拉起
- 桥接异常/消息无反应时：双击 `restart.bat`（自动杀旧实例 → 清理锁 → 重新启动守护）
- **重启 DSH 通常不需要动桥接**：每 5 秒探活，DSH 不可用期间收到的 QQ 消息在桥接进程内排队（最多 50 条/会话，满后丢最旧项），恢复后尝试补投。桥接进程退出会丢失内存队列；断线期间已经结束的回复暂不保证补发。
- 修改 `config.json` / `roles/` / `state/current-role.json` 后重启桥接生效；修改 `dsh/agent-presets/`（改完要跑 `node scripts/build-agent-preset-patches.mjs` 重新生成 bundle patch）或 MCP 配置后重启 DSH 生效

日志示例：

```
12:00:01 [bridge] SnowLuma 已连接：ws://127.0.0.1:3001
12:00:02 [bridge] 新会话 private:12345678 -> sess_xxxx
12:00:02 [bridge] 已投递 private:12345678: 你好
12:00:20 [bridge] agent 回复 (private:12345678) 42 字
```

## 自测（不需要 SnowLuma / QQ）

离线回归（使用临时目录和模拟服务，不读取真实配置、不发 QQ 消息）：

```bash
npm run test:audit
```

reserved2 的 token 开销优化、消息水位协议、升级及回退说明（该专项分析为本地文档，未随仓库发布。）专项离线回归可运行 `npm run test:token`，已包含在上面的完整回归中。

控制台「令牌与花费」看板的账本与价目表回归（峰谷分时、幂等折叠、基线合并、压缩与容错）：

```bash
npm run test:tokens        # 单元测试
npm run test:console-ui    # 离线浏览器回归（含看板渲染与逐轮下钻）
```

本轮审查与修复明细为本地审计文档，未随仓库发布。升级后会为没有权限元数据的历史映射重建一次 QQ 会话；模式或 preset 变化也会自动重建，避免保留旧权限。旧历史仍在 DSH 中。

验证 DSH 侧链路是否打通（会创建一个独立测试会话，不影响现有会话）：

```bash
npm run self-test
```

预期输出：连接成功 → 测试会话创建 → prompt 被接受 → 打印 agent 回复。

## 目录结构

```
qq-bridge/
  config.example.json   # 配置模板（脱敏占位符；真实 config.json 不入库）
  README.md / README.en.md / RULES.md   # 根目录只留这三个文档，其余全在 docs/
  docs/
    README.md           # 文档索引（每篇一句话 + 是否仍然有效）
    FOLDER_MAP.md       # 目录结构与 scripts/ 命名约定
    guides/             # 面向使用者/运维：PROJECT_GUIDE / DSH_SETUP / VOICE / TOKEN_USAGE_CONSOLE / CONSOLE-UI-TESTING
    design/             # 设计与规划：GEN2_SIMULATION_PLAN / SOCIAL_MODE_PLAN / DSH_QQ_TOOLS_PLAN / 真人语感策略
    research/           # 调研：SnowLuma功能调研 / QQ消息免打扰 / 表情包能力 / 本地模型选型
    audits/             # 审查与优化报告（体检、控制台、token）
    legacy/             # 历史归档（已被取代或问题已全部修复的旧报告）
  audio/                # 语音库：把准备好的音频放这里，可作 QQ 语音发出（用法见 docs/README.md 文档索引）
  images/               # 图片库：AI 可用 qq_send_image 按文件名发这里的图片（可建子目录；单图默认≤10MB）
  dsh/agent-presets/    # qq-chat / qq-chat-v2 的 DSH agent preset 模板
  plugins/qq-mode-console  # DSH 插件：注册 qq-mode 设置命名空间（仅 host 半，UI 卡片未实现）
  src/
    bridge.js           # 主程序
    dsh-client.js       # Node 版 DSH API 客户端（WS 下行）
    md-to-plain.js      # Markdown → QQ 纯文本
    self-test.js        # DSH 侧自测
  scripts/              # 测试/运维脚本（含 postinstall 的 patch-snowluma-sdk.mjs）
    patch-snowluma-sdk.mjs  # 修补 SDK 的 ESM 打包 bug（postinstall 自动执行）
  state/                # 运行时数据（不入库）
```

> 🎤 **独立的「发语音」工具不在这里**：它是仓库上一级的 [`../voice-tool/`](../voice-tool/)（`voice-cli.mjs` /
> `voice-gui.mjs` / `public/voice.html` / `发语音.cmd`）。图形界面双击上一级的「发语音-图形界面.cmd」。
> 它只依赖 SnowLuma，共享内核仍由本仓库 `src/voice-core.js` / `src/snowluma-conn.js` 提供（单一实现）。
>
> ```bash
> cd ../voice-tool
> node voice-cli.mjs status     # 账号/token 自动发现 + 连通性
> node voice-cli.mjs list       # 可发的群聊/私聊 + 语音库
> node voice-cli.mjs            # 交互菜单
> node voice-gui.mjs            # 图形界面（本地小服务 + 浏览器 UI）
> ```

## SnowLuma 版本与上游健康（「连上了但收不到消息」）

「注入」在这个技术栈里只发生在一处：**SnowLuma 用原生组件挂进 QQ 客户端进程**（它自己日志里叫
`[Hook]`，载体是安装目录的 `native/snowluma-win32-x64.{dll,node}`）。**本桥接没有任何原生/注入面**
（依赖全为纯 JS，源码里没有 `.dll` / `.node` / FFI / 进程注入），也不启动、不控制 SnowLuma 或 QQ ——
所以「QQ 注入失败」不可能是本桥接造成的。但**桥接过去无法把这个失败讲清楚**，于是它经常被误报成
「qq-bridge 的问题」。现在桥接会主动把上游健康报出来。

### 已知行为：连上了 ≠ 收得到

SnowLuma 的 `[Hook]` 会退化：它的进程和 OneBot WebSocket **都还活着**，但收不到 QQ 侧的数据。
它自己的日志长这样：

```
WARN [Hook] receive path stale: PID=… UIN=… silentFor=136193ms; reporting good=false
WARN [Hook] process enumeration timed out after 4000ms (worker abandoned)
```

这时桥接这边**一切正常**：WebSocket 通、日志打过 `SnowLuma 已连接`、控制台没有异常，但群里一条消息都不来。
桥接现在对此做两件事：

1. **主信号**：每 30 秒一次的 `meta_event/heartbeat` 载荷里的 `status.good`（SnowLuma 对「QQ → 原生 hook → 我」这条**接收链路**的自评，静默约 105 秒后翻 `false`）。心跳是 SnowLuma 自己的定时器无条件发的，所以这条信号免费且及时，且不需要较新的运行时。
   兜底：每 60 秒问一次 `get_status`（`{online, good}`）。加分项：`bot_status`（账号会话上下线，**SnowLuma 1.14.20 才真的有**）+「距最近一个事件包的时长」（只能证明进程/WS 还活着，**不能**证明收得到 QQ 数据 —— 心跳会一直来）。
   > ⚠️ **不要用 `get_login_info` 取 `good`**：它只返回 `{user_id, nickname}`，而 SDK 不校验 data 载荷 ⇒ 不会报错、`good` 永远是 `null`、这条判断变成永不触发的死代码。（本功能的第一版实现正是这么写错的，回归里已加反面断言钉住。）
2. 判定退化时：日志打**明确指向 SnowLuma `[Hook]`** 的警告、控制台「运行总览」出现 `SnowLuma 上游` 卡片、
   「访问与安全」页出现告警条，`GET /api/status` 的 `snowluma` 字段给出 `degraded` / `good` / `hint`。

排查顺序：控制台看 `SnowLuma 上游` 卡片 → 看 SnowLuma 的 `logs/snowluma-*.log` 里的 `[Hook]` 行 → 再考虑升级 SnowLuma（**升级不换原生组件，见下**）。

### 版本要求

| 组件 | 要求 | 说明 |
| --- | --- | --- |
| SnowLuma **运行时**（QQ 网关本体） | **1.14.20 已实测**（1.14.9 亦兼容） | **实测记录（2026-10-03，SnowLuma 1.14.20 + QQ 在线）**：包 SHA256 与官方发布摘要一致；心跳 `status.good=true`／`interval=30000`；桥接走完「首次 1006 → 自愈 WS token → 已连接」；收到群消息（`lastPacketKind: message/group`）；完整往返成功（唤醒 → DSH 建会话挂 `qq-chat-v2` → 工具发送 1/1 条 → 实际发出两条回复）。 ⚠️ **升级运行时不会更换注入用的原生组件**：实测 `native/snowluma-win32-x64.{dll,node}` 与 `websocket-win32-x64.node` 在 **1.14.9 与 1.14.20 之间逐字节完全相同**（三方对比：官方 1.14.9 包 == 本机安装 == 官方 1.14.20 包），变的只有 `index.mjs`（+414 KB）等 JS 层。所以**升级能带来 OneBot 事件流水线、收发与新区块链路上的修复（`bot_status`、markdown 带 text、事件种类订阅更全），但不会修「原生 hook 挂不上 QQ」这类问题** —— 那种要走 SnowLuma 自己的排查。**升级 SnowLuma 是使用者自己的事**：本桥接只探测、不部署（见 [NOTICE.md](NOTICE.md) 与 [RULES.md](RULES.md)） |
| `@snowluma/sdk` / `@snowluma/mcp`（本仓库依赖） | 已钉 `^1.14.20` | 客户端库；OneBot v11 是稳定契约，新库可连旧运行时（本项目实测：库 1.14.20 + 运行时 1.14.9 可正常收发） |
| `bot_status`（账号上下线） | **1.14.20 有；1.14.9 没有** | 逐一核对的只有这两个版本：`bot_status` 在 1.14.9 的 `index.mjs` 里出现 **0** 次、1.14.20 里 **3** 次（带 `sub_type`/`user_id`）。**具体从哪个版本引入未逐版核对**。桥接对老运行时**优雅降级**：订阅不到就只靠心跳 `good` 与 `get_status` |

### 已知行为：HTTP token 与 WS token 是**两个不同的值**

SnowLuma 同一个账号的 **HTTP token（默认 3000 端口）与 WebSocket token（默认 3001 端口）并不相同**
（实测；`snowluma.accessToken` 里通常只能存一个 —— 存的是 HTTP 那个）。因此：

- **桥接每次启动的首次 WS 连接几乎必然失败一次**（日志里 `SnowLuma 连接断开（code=1006）` →
  `SnowLuma 首次连接未成功（将在后台自动重连并尝试自愈 WS token）`），随后自愈重新发现 WS token、
  重连成功，才打出 `SnowLuma 已连接`。**这条序列是正常的，不是故障。**
- 真正会一直连不上的情况：**自愈无从下手** —— `snowluma.homeDir` 没配 / 被移动 / 读不到
  SnowLuma 的 `config/onebot_<QQ号>.json`，或权限不足。这时日志里会有 `token 自愈失败`，
  而 QQ 侧表现为**完全收不到消息**。先确认 `homeDir` 指向真正的 SnowLuma 安装目录。

### 已知行为：端点自愈会覆盖你写的 `wsUrl`

换 QQ 账号后 OneBot 端口与 token 都会变，所以桥接在连不上时会自愈：重新发现 SnowLuma 的端点并
**写回 `config.json`**。这在主场景下是对的，但它不区分「配置里是个过期值」和「你就是要指向别处」——
想跑第二个实例或指向另一份 SnowLuma 安装时会连错账号。要关掉：

```json
"snowluma": { "followDiscoveredEndpoint": false }
```

关掉后**只自愈 token**（换账号仍能恢复），绝不动 URL、也不写回 URL。

## 已知限制

- agent 回复在回合结束时一次性发送（不做流式逐字转发）；回复超过 `socialV2.send.maxMessageChars`（默认 500 字，可用 `social.maxReplyChars` 调整）自动按句读/URL 边界分段
- 图片及部分表情可以通过安全下载接入多模态模型；语音/视频以及无法取得图片字节的消息仍使用占位文本
- **发**语音是支持的（独立工具的图形界面 / 命令行 / AI 工具，见 `docs/README.md` 的文档索引）；但**收**到的语音目前只显示占位文本，不做语音转写入上下文
- **AI 发语音默认关闭**（`socialV2.voice.enabled` 与 `tools.sendVoice` 默认 `false`）：先把音频放进 `audio/`，再到控制台打开开关；你自己发语音不受这个开关影响
- agent 的 Markdown 回复会转成纯文本（链接保留 `文字 (url)` 形式）
- `@snowluma/sdk` 的 npm 发布版存在 ESM 扩展名 bug，本仓库通过 postinstall 补丁修复（见 `scripts/patch-snowluma-sdk.mjs`）

## 许可

本项目采用 **[PolyForm Noncommercial License 1.0.0](LICENSE)**：**禁止任何商业使用**；
非商业用途可以随便用、随便改，改完在别处发布**也不需要告知作者**。
这是一份 source-available 许可，**不是 OSI 认可的开源许可**。
许可范围索引与第三方组件各自的许可边界，见 [NOTICE.md](NOTICE.md)。

> `v0.2.1-r1` 及更早的版本发布时使用的是 MIT 许可；已经拿到那些版本的人仍可按 MIT 使用。

## 合规提醒

SnowLuma 是独立第三方项目，与腾讯/QQ 无隶属关系，仅供学习与技术研究；使用前请阅读其 EULA 与《QQ 用户协议》。
