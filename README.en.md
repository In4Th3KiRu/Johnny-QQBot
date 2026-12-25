# Johnny Silverhand QQ Bot (Character Card & Group Play Collection)

[中文](README.md) | **English**

> **⚠️ Fan-Made Disclaimer**: This project is a **non-commercial fan-made creation** based on the character Johnny Silverhand from *Cyberpunk 2077*. It is **NOT affiliated with, endorsed by, or associated with CD PROJEKT RED (CDPR)**.

This repository is a customized **Johnny Silverhand** QQ chatbot character card and public feature collection built on top of **[Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge)**. All personal configs, chat logs, API keys, and private game-server integrations have been removed.

> **🤖 Quickest Setup (Hand It to Your AI Agent)**
> This repository includes an agent-oriented deployment guide: **[`AGENT_SETUP.md`](AGENT_SETUP.md)** (Chinese).
> Just paste the repo URL `https://github.com/In4Th3KiRu/Johnny-QQBot` into your AI coding agent (DeepSeek Harness / Claude Code / Cursor / Codex, etc.) and ask:
> `Please read AGENT_SETUP.md in this repo, install any missing dependencies on my machine, and help me configure the Johnny Silverhand QQ bot.`
> The agent will install dependencies, check your environment, and walk you through downloading SnowLuma and filling in your own configuration.

> **Credits & License Compliance**
> - Bridge core: **[Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge)** (**PolyForm Noncommercial License 1.0.0** — non-commercial personal/research/learning use only). The original [`LICENSE`](LICENSE) and [`NOTICE.md`](NOTICE.md) are preserved in full.
> - QQ gateway: **[SnowLuma](https://github.com/SnowLuma/SnowLuma)** — **not redistributed** in this repository per its license terms. Please download it yourself from [SnowLuma's official releases page](https://github.com/SnowLuma/SnowLuma/releases/latest).
> - Agent runtime: **[DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness)** — please install from the official channel.

## Included Character Card & Features

### Persona & Simulation Core
- **Johnny Silverhand Character Card** ([`roles/强尼银手.md`](roles/强尼银手.md)): owner recognition rules, Night City tone, boundaries, meme/slang handling, reverse-image "who is this" etiquette, share-card & lyrics commentary rules.
- **Adversarial Debate Supplement Card** ([`roles/supplements/对线.md`](roles/supplements/对线.md) + `src/role-supplement.js`): stays inactive by default and only mounts on escalating provocation.
- **Gen-2 Autonomous Group Simulation**: unread-message inspection, selective replies, proactive sharing, rate limiting, context compaction, local Web console, and token/cost ledger.
- **Slang Learner / Meme Wiki / Shared Game Facts**: `slang-learner.js`, `meme-wiki.js`, `game-facts.js`.
- **Rich Media & Web Capabilities**: animated GIF multi-frame tiling, forwarded message parsing, NetEase Cloud Music / Bilibili share cards & lyrics, web image search & send, reverse image lookup, read-only headless browsing (`ego-lite`), sticker library, and game-result riffing (`bot-riff.js`).

### Group Commands (`!` / `！`)
| Command | Description | Model Required |
| --- | --- | --- |
| `!qnhelp` | List all commands available to group members | Local only |
| `!运势` / `!抽签` | Daily deterministic fortune / stick draw | Local only |
| `!点歌 <song>` | Search NetEase Cloud Music & send a song card (reply with a number to pick) | Local only |
| `摸@user` / `rua@user` | Generate a petpet GIF from the mentioned user's avatar (requires `ffmpeg`) | Local only |
| `!酒馆 [theme\|状态\|结束]` / `!选 1/2/3` | Local multiplayer text adventure in group chat | Local only |
| `!怪谈` / `!怪谈 状态` / `!怪谈 结束` | Local rule-anomaly mini-game | Local only |
| `!嘴替 <context>` | Generate three comeback lines in different tones | Optional LLM (template fallback) |
| `!成分 [@user]` | 3-day chat interest & style profile report | Optional LLM (template fallback) |
| `!热搜` / `!热搜 状态` | 24-hour group trending topics (with optional AI review & local fallback) | Optional LLM (local fallback) |
| Send `github.com/owner/repo` | Auto-detects GitHub repo links and sends a locally rendered PNG preview card (requires Chrome/Edge; OpenGraph fallback on API 403/429; text fallback if no browser; never swallows the original message) | Local only (no tokens) |

> Private modules from the author's personal setup (private game server integration, personal audio clip library, and personal changelog auto-broadcast) have been removed from this open-source release.

## 🚧 Johnny Silverhand Character Card v2 (Work in Progress)

> **Status**: `Johnny Silverhand v2` is currently **being live-tested and refined locally (WIP)** and has **not yet been merged into this repository**.
> Once finalized, **both v1 (original) and v2 (new) character cards will coexist** in this repo, so you can switch freely from the local Web Console's Persona page based on your group's needs.

### Key Optimizations Over v1
- **54% smaller for better long-context attention**: trimmed from **7,051 chars / 176 lines** down to **3,219 chars / 97 lines**, reducing dilution inside long group-chat histories.
- **Unified character axis**: anchored around *"sharp-tongued but not petty, cocky but not stupid, blunt rather than theatrical"*, replacing stacked "throttle + brake" patch rules.
- **Upgraded everyday voice examples**: replaced unit-test-like demos with 15 natural QQ-style short exchanges (casual chat, work venting, compliments, real hardware Q&A, personal-purchase sharing, admitting mistakes, meme checks, failed reverse image lookups, song cards, provocation, etc.).
- **Aligned base `qq-chat-v2` preset** (companion change): removed the opening `coding agent` framing, removed hardcoded Johnny-only catchphrases from the shared preset, and dropped forced "polite customer-service" refusal wording so refusals stay in-character.

### Issues Fixed
- Removed the top-of-file changelog HTML comment that was injected verbatim into model prompts (wasting tokens and attention).
- Cleaned up awkward legacy slang translations (`克罗姆`, `欧罗`, `小满`).
- Removed theatrical roleplay parenthesis actions (e.g., `（冷笑）`, `（金属手指敲击桌面）`) in favor of natural QQ typing.
- Replaced hardcoded one-off incident patches and negative anti-examples with generalizable judgment rules, reducing negative-prompt overload and overfitting.
- Reduced duplication and coupling between the persona card and simulation layer (keeping tool-specific protocol rules in the preset).

### New / Enhanced Traits
- **More authentic QQ group presence**: punchy short lines without leaning on repetitive catchphrases or RP brackets, while expanding properly with evidence on serious questions.
- **Seamless in-character refusals**: hard security and cross-session boundaries stay intact, but refusals follow the active persona's voice instead of snapping into customer-support phrasing.
- **Clearer target selection**: directs cynicism at corporate gimmicks, markups, and pretension while keeping restraint around members' genuine hobbies, serious questions, and owner call-outs.
- **Planned dual-card selection (v1 / v2)**: v1 will stay intact when v2 ships so users can A/B test or pick what fits each group.

### v1 vs v2 Comparison & Usage Risks

| Aspect | v1 (`roles/强尼银手.md`, current default) | v2 (`roles/强尼银手v2.md`, WIP) |
| --- | --- | --- |
| **Size / Prompt Overhead** | ~7,051 chars / 176 lines | ~3,219 chars / 97 lines (-54%) |
| **Style** | Patch-rich, densely constrained, occasional RP brackets | Focused character axis, no RP brackets, natural QQ cadence |
| **Pros** | Battle-tested across real incidents with explicit guardrails; safer default | Lighter context, sharper and more natural voice, less AI-template/support-bot drift, consistent refusal tone |
| **Cons / Risks** | Verbose with competing rules; more prone to RP brackets, stiff slang, or "rule-reciting" tone | **May sound noticeably blunter/harsher than v1**; removing granular anti-examples and forced polite refusal lines can feel abrasive in strict or sensitive groups; a few ultra-specific format hints (e.g. music-card excerpts) are condensed and rely more on the base preset |

> **Recommendation**: Prefer **v1** if you want a **cautious, heavily guarded** setup. Once **v2** is released, try **v2** if you want **stronger realism, sharper banter, and lower prompt overhead**—and test it in a smaller group first to check whether its edge matches your members' comfort level.

## Required & Recommended Setup Before Launching

1. **Set Your Owner QQ Number (Required)**:
   - Copy [`config.example.json`](config.example.json) to `config.json` and fill in `ownerQQ`, `allow.private`, `allow.groups`, and your `snowluma` connection details (**never commit `config.json` or `state/`**).
   - Open [`roles/强尼银手.md`](roles/强尼银手.md) and replace every `<OWNER_QQ>` with your own QQ number (matching `ownerQQ` in `config.json`). You can also customize the backstory easter egg in `§一`.
2. **Choose Whether to Send a Group Join Disclaimer (Optional, Off by Default)**:
   - A template is provided at [`docs/templates/group-disclaimer.txt`](docs/templates/group-disclaimer.txt).
   - Decide whether you want the bot to automatically send a disclaimer when invited into a new group.
   - If **yes**, edit the template to match your bot name, model provider, privacy terms, and group rules, then set `joinDisclaimer.enabled` to `true` in `config.json`.
   - If **no**, leave `joinDisclaimer.enabled` as `false`.
3. **Strongly Recommended: Free Tavily API Key (Makes Johnny Much Smarter)**:
   - Default web search works out of the box, but registering a free API key at [Tavily](https://app.tavily.com/) adds **full content snippets** to search results—noticeably improving meme recognition, news checks, and factual accuracy.
   - Set it via `webSearch.tavilyApiKey` in `config.json` or the `TAVILY_API_KEY` environment variable (recommended to keep secrets off disk). Leave empty to skip Tavily automatically.
   - **Never** commit your real API key to any public repository.
4. **Keep `pnpm-workspace.yaml` Intact**:
   - Keep `nodeLinker: hoisted` so Node ESM can resolve MCP dependencies cleanly (otherwise MCP subprocesses fail with `ERR_MODULE_NOT_FOUND`).

---

# QQ ↔ DeepSeek Harness Bridge (qq-bridge, Upstream README)

> Connect QQ messages to DeepSeek Harness (DSH) agents: QQ friends/groups become DSH conversations, and agent replies (including questions and tool approvals) are sent back to QQ.

> ⚠️ **Current release `v0.2.1-r1`, targets DSH 0.2.1-rc.2** (also compatible with 0.2.0-rc.2; verified item by item on both — run `npm run verify:adaptation`). It uses the persistent local signing key to **mint the session Cookie offline**, slash RPC endpoints and the `/api/remote.mux` event stream — a protocol generation introduced in DSH `0.1.2-alpha.1`, incompatible with the older dot-endpoint protocol. Reading the launch token out of the old guard logs has not worked since DSH 0.1.7 (the token is generated per process and never written to disk). Agent presets are `@deepseek-ai/dsh-agent-preset` Cordis rows since DSH 0.1.7 (the `~/.dsh/.agent-presets/` directory mechanism is gone). On **DSH `0.1.1-rc.2` or earlier**, use tag [`v0.1.0`](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.1.0); for **DSH 0.1.5-rc.1** use [`v0.1.5`](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.1.5); for **DSH 0.1.7-rc.2** use [`v0.1.7`](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.1.7).
>
> **r4 highlights**: sticker/animated-emoji pipeline (CDN first, `emoji_id` fallback, multi-address DNS failover), web search now reuses DSH's own DeepSeek search backend (Bing only as fallback), `qq_wait_for_messages` long-polling past the 300 s undici timeout, plus fixes for the mode-switch rollback, permanent "busy" turns, missing self-identity injection and a full-project audit. Details: [Release v0.2.0-r4](https://github.com/Derpyu520/qq-bridge/releases/tag/v0.2.0-r4).
>
> **v0.2.1-r1 highlights**: DSH 0.2.1-rc.2 adaptation. Fixes a **P0** — the `{{cwd}}` prompt variable used by both QQ presets was removed in DSH 0.2.1, so *every* turn failed during system-prompt assembly before the model ran (QQ showed it as "no reply at all"). Also adds the newly global `working_directory` tool plus the terminal / session-query / plugin-market families to the safety guard. Details: [docs/guides/DSH_021_ADAPTATION.md](docs/guides/DSH_021_ADAPTATION.md).
>
> The default branch `main` is the **official release** — a plain `git clone` gets it, no branch switching needed.
> `dev` is the **testing line**: continuously updated and normally **ahead of** `main`; switch to it if you want the latest changes (stability not guaranteed).

For the detailed Chinese guide, see **docs/guides/PROJECT_GUIDE.md** (local-only, not published in this repository).
The documentation index (one line per doc, with "still current?" notes) is **[docs/README.md](docs/README.md)**;
the repository/folder and script-naming conventions are in **[docs/FOLDER_MAP.md](docs/FOLDER_MAP.md)**.

## Architecture

```
QQ messages ──► SnowLuma (OneBot v11 WS) ──► qq-bridge ──► DSH Web API (127.0.0.1:3080/api)
                                                    ▲                      │
                                                    └── agent replies / questions / approvals ┘
```

- **QQ side**: `@snowluma/sdk` provides the OneBot v11 WebSocket client.
- **DSH side**: adapted for DSH 0.1.2+ and **re-verified on 0.2.1-rc.2** — session Cookie minted from the persistent local signing key, `/api/<namespace>/<method>` slash RPC, and `/api/remote.mux` + `session/follow` event stream (the pending queue is read from `value.projections[<id>].values.inbox`, with the unary `session/projections` RPC as the primary path). The per-session model is pinned by the bridge via `session.selectModel` from `config.json`'s `dsh.model` (default `deepseek-flash` = DeepSeek-V41-Flash, multimodal).
- **Agent tools**: three bundled MCP servers expose a restricted QQ toolset (`qq_status`, `qq_list_groups`, `qq_get_group_history`, `qq_send_group_message`, `qq_reply`, etc.), a read-only host probe (`snowluma_status` only), and a read-only `web_search` / `web_fetch` / `web_visit` set with SSRF protection (`web_visit` renders JS pages in a fresh headless ego-lite Chromium via a validated local proxy, without the user's login state).
  ⚠️ **`start_snowluma` / `stop_snowluma` (and `snowluma.allowProcessControl`) were removed in v0.1.5**: SnowLuma EULA §5.4 requires prior written permission to deploy its proprietary native components through automated scripts. This program only probes, never deploys — installing, starting and scanning SnowLuma is always up to you. See [NOTICE.md](NOTICE.md) and [RULES.md](RULES.md).
- **Console**: a local web console at `http://127.0.0.1:3100`, organised into ten task-based pages (Overview, Sessions & Approvals, Persona, Social v2, Social v1, Slang, Usage & Cost, Access & Security, Operations, Tool Reference) with cross-page feature search and a **light / dark theme** (one-click toggle in the header; follows the OS preference until you choose), for mode switching, role management, whitelist/admin settings, slang management, memory, stickers and more. The Persona page manages roles (view/edit/rename/duplicate/delete the prompt of each persona), shows and edits both prompt layers separately — the **simulation prompt** built into the preset (tool/behaviour protocol; synced to DSH, restart required) and the **persona prompt** (`roles/*.md`; applied immediately) — and sets the **DSH reasoning effort** (`max` by default, `high`/`low` selectable). The **Usage & Cost** page shows real-time token consumption and its price in CNY, broken down per group/friend and per conversation turn (see [docs/guides/TOKEN_USAGE_CONSOLE.md](docs/guides/TOKEN_USAGE_CONSOLE.md)).

## Features

- Bridges QQ group/private messages to DSH agent sessions.
- Social simulation mode ("simulated group friend") with idle/active/probing/exiting states.
- Space-based message splitting for more natural multi-message replies.
- Whitelist/blacklist access control, fail-closed by default.
- Sensitive text audit prevents paths/credentials from being sent to QQ.
- MCP tools for reading group history/members, sending messages, replying with quotes, and (in `reserved2`) full simulated-group-friend tooling.
- Slang/network-expression learning with human confirmation.
- Lightweight memory system for active topics, pending thoughts and member impressions.
- Sticker library integration with AI-friendly sticker usage.

## Requirements

- Node.js >= 22.13
- Running DeepSeek Harness Web (default `http://127.0.0.1:3080`)
- Running SnowLuma with OneBot v11 WebSocket and HTTP API enabled

## Quick Start

```bash
npm install        # postinstall automatically patches the @snowluma/sdk ESM packaging bug
```

Copy `config.example.json` to `config.json`, then edit:

```bash
cp config.example.json config.json
```

Key settings:

| Field | Description |
| --- | --- |
| `dsh.baseUrl` | DSH Web API URL, default `http://127.0.0.1:3080` |
| `dsh.authToken` | DSH launch token (a process-launch credential). **Normally leave this empty**: with no token the bridge mints the session cookie offline from the persistent signing key in `~/.dsh/.credentials.yaml`, which depends on no per-process state (since DSH 0.1.7 the launch token lives only in memory — the one in the old logs belongs to a previous process and only yields a 401). A value here is honoured first if you set one |
| `dsh.authHeader` / `dsh.authPrefix` | Legacy fields kept for compatibility; the current path uses Cookie auth and does not send this header |
| `snowluma.wsUrl` | SnowLuma OneBot **WebSocket** URL (e.g. `ws://127.0.0.1:3001`) |
| `snowluma.accessToken` | OneBot access token, leave empty if not configured |
| `snowluma.httpUrl` | OneBot **HTTP API** URL (e.g. `http://127.0.0.1:3000`); do not point this at the WebSocket port or you will get HTTP 426 |
| `ownerQQ` | Administrator QQ (highest privilege) |
| `allow.private` / `allow.groups` | Whitelist of QQ/group IDs |
| `consolePort` | Local console port, default `3100` |

Start:

```bash
npm start
```

Or double-click `start.bat` on Windows (guard mode with auto-restart).

## DSH Setup on Another Device

The bridge and console can run without extra DSH setup, but the two DSH chat presets (`qq-chat` and `qq-chat-v2`) and the MCP servers must be installed into DSH once per machine:

```bash
node scripts/setup-dsh.mjs
```

This installs:

- the `qq-agent-presets` bundle, which generates the two `@deepseek-ai/dsh-agent-preset` rows (`qq-chat`, `qq-chat-v2`) plus the shared `qq-tool-restrict` safety guard
- MCP entries in `~/.dsh/profiles/web/cordis.patch.yml`
- `qq-mode-console` and `qq-agent-presets` in the profile `package.json` (`bundles` + `link:` dependencies)
- Default DSH mode set to `reserved2` (second-generation simulation), with a local `state/mode.json` fallback

Then restart DSH. See [docs/guides/DSH_SETUP.md](docs/guides/DSH_SETUP.md) for details.

## Security Notes

- `config.json` and `state/` are **never committed**; the repository only ships `config.example.json`. Both are ACL-hardened to the owner / SYSTEM / Administrators (`npm run harden-acl`).
- MCP send tools enforce whitelist checks and reject CQ-code injection.
- Local paths, credentials, tokens and other sensitive patterns are filtered by the audit layer.
- Simulation sessions get **no local execution tools at all**: the preset's `qq-tool-restrict` row hides them from the tool schema at registration time and a runtime allowlist rejects anything outside the QQ MCP namespaces (`npm run scan:tool-names` re-checks that list against the installed DSH).
- The console uses a generated token when none is configured.

## Repository Layout

```
qq-bridge/
  config.example.json   # sanitized config template (real config.json is not in repo)
  docs/
    README.md           # documentation index (one line per doc + "still current?" notes)
    FOLDER_MAP.md       # folder layout and scripts/ naming conventions
    guides/             # user/operator facing: PROJECT_GUIDE, DSH_SETUP, VOICE, TOKEN_USAGE_CONSOLE, CONSOLE-UI-TESTING
    design/             # design & planning docs
    research/           # investigation notes
    audits/             # review / optimisation reports
    legacy/             # archived docs that were superseded
  dsh/agent-presets/    # qq-chat / qq-chat-v2 DSH agent preset templates
  plugins/qq-agent-presets  # DSH bundle: generates the qq-chat / qq-chat-v2 preset patch rows + the shared tool guard
  plugins/qq-mode-console  # DSH plugin: exposes the qq-mode settings namespace (host half only; no UI card yet)
  src/                  # bridge core and MCP servers
  public/
    console.html        # local web console
  roles/                # persona cards
  assets/               # images (the intro video ships as a release asset, not in the repo)
  scripts/              # tests and helper scripts
  state/                # runtime data (not in repo)
```

The standalone **voice sender tool** (`voice-cli.mjs`, `voice-gui.mjs`, `public/voice.html`, `发语音.cmd`)
lives in the sibling folder **`../voice-tool/`** — it only needs SnowLuma, and reuses this repo's
`src/voice-core.js` / `src/snowluma-conn.js` as the single shared implementation.

## Testing

`npm run test:audit` runs isolated regression tests without production credentials, DSH, or QQ messages. The detailed audit is in `docs/audits/AUDIT_REPORT_2026-09-20.md` (Chinese; local-only, not published); the 2026-09-18 one it superseded is archived under `docs/legacy/`.

After upgrading, legacy QQ session mappings without permission metadata are recreated once. Mode or preset changes also retire the old mapping and recreate the session on the next message; DSH history is retained.

```bash
npm run self-test       # DSH-side link test, no QQ/SnowLuma required
npm run test-md
npm run test-wait
npm run test-vision
npm run test-forward
npm run test-slang
npm run test-stickers
```

## License

This project is licensed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**:
**commercial use is not permitted**; noncommercial use, modification, and redistribution are allowed,
and you do **not** need to notify the author. This is a source-available license, **not OSI open source**.
See [NOTICE.md](NOTICE.md) for the scope of this license and the license boundaries of third-party components.

> Versions up to `v0.2.1-r1` were released under MIT; copies already obtained under MIT remain usable
> under MIT.

## Compliance

SnowLuma is an independent third-party project and is not affiliated with Tencent/QQ. This project is for learning and technical research only; please follow the relevant terms and the QQ User Agreement.
