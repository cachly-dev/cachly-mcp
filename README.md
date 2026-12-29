<p align="center"><a href="https://cachly.dev"><img src="https://cachly.dev/brand/cachly-dev.png" alt="cachly.dev" width="380"></a></p>

<p align="center"><strong>English</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.zh-CN.md">简体中文</a></p>

# cachly: explain it once, every AI knows it (MCP server)

> **Your AI made the same mistake again. You already fixed it last week.**
>
> Every new chat starts from zero. cachly keeps your project's rules, decisions and fixed bugs,
> and every AI tool reads them. It works for one person, for a team and for a whole company.
> Claude and ChatGPT remember your preferences. cachly keeps what your project has learned.
>
> **Explain it once. Every AI knows it.**

**10-second quickstart:** paste one line, then sign in once in the browser. The Free plan needs no credit card.

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

> **Viewing on mobile?** Tap **Star** at the top right to bookmark this repo for your dev machine, then connect any coding AI in 30 seconds.

**LoCoMo 90.71%, LongMemEval 89.60%, BEAM 100K 73.04% on OmniMemEval** (self-run; as of OmniMemEval commit a886417, 2026-12-21):
[LoCoMo](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/locomo.md#reproduced-results), [LongMemEval](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/longmemeval.md#reproduced-results), [BEAM](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/beam.md#reproduced-results).
The benchmark uses its own answer model and judge model, the same for every entry. By default, no generative AI model reads or rewrites your lessons.
A small ranking model in the EU only scores them.

**Speaks your language.** Lessons and questions in English, German, Japanese, Korean and Chinese find each other, in an explicit recall and in the automatic hook that adds the right lesson to your prompt. Japanese and Chinese are split into real words with the dictionary built into Node (`Intl.Segmenter`, no extra dependency), Korean by spaces and particle stripping.

[![npm version](https://img.shields.io/npm/v/@cachly-dev/mcp-server?color=violet&logo=npm)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![npm downloads](https://img.shields.io/npm/dw/@cachly-dev/mcp-server)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-yellow)](./LICENSE)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.cachly--dev%2Fmcp--server-blue)](https://registry.modelcontextprotocol.io/v0/servers?search=cachly)
[![Hosted in the EU](https://img.shields.io/badge/hosted_in-the_EU-003399)](https://cachly.dev/docs/eu-hosted-mcp-memory-server)
[![mcptry](https://mcptry.com/badge/io.github.cachly-dev/mcp-server)](https://mcptry.com/servers/io.github.cachly-dev/mcp-server)
[![cachly-dev/cachly-mcp MCP server](https://glama.ai/mcp/servers/cachly-dev/cachly-mcp/badges/score.svg)](https://glama.ai/mcp/servers/cachly-dev/cachly-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-cachly-dev-cachly-mcp-ba49da9a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-cachly-dev-cachly-mcp-ba49da9a)


**Works with** Claude Code · Cursor · GitHub Copilot · OpenCode · Hermes Agent · Windsurf · Cline · Continue.dev · Zed ·
Codex CLI · Gemini CLI · Google Antigravity · Grok Build · JetBrains IDEs · Obsidian

[Quick start](#quick-start) · [What it looks like](#what-it-looks-like) ·
[Pricing](#pricing) · [FAQ](#faq) · [Reference](#reference) · [cachly.dev](https://cachly.dev)

## Quick start

**No install:** <https://cachly.dev/roentgen?utm_source=npm&utm_medium=readme&utm_campaign=z1>. Paste a public GitHub repo and see which fixes your team made more than once.

**Claude Code:** two lines, and the next session has a Brain (the store of your lessons):

```
/plugin marketplace add cachly-dev/cachly-mcp
/plugin install cachly-brain@cachly
```

The first time cachly needs a key, it opens your browser once: sign in with GitHub, Google or
e-mail, and your Brain is ready on EU servers. A new account starts on the Free plan and keeps
the same key if you upgrade later. Check it with
`claude mcp list`: you should see `plugin:cachly-brain:cachly … ✔ Connected`.

**Cursor, OpenCode, Hermes Agent, Windsurf, VS Code, Cline, Continue.dev, Zed, Codex CLI, Gemini CLI, Google Antigravity, Grok Build**, one command:

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

`autopilot` finds your editors, writes the MCP config and the rule file for each, adds a
git hook that learns from your commits, and fills your Brain from your git history. You
sign in once in the browser with a device code. Restart your editor afterwards.

**Already inside Claude, Cursor or Copilot?** Paste this to your AI:

```
Set up cachly for this project. Run: npx -y @cachly-dev/mcp-server@latest autopilot
Follow the browser sign-in, then restart the editor.
```

**In the IDE:** the [VS Code extension](https://marketplace.visualstudio.com/items?itemName=cachly-dev.cachly-brain)
creates your Brain on first start. The [JetBrains plugin](https://plugins.jetbrains.com/plugin/32059-cachly-brain)
brings it to IntelliJ IDEA, PyCharm, GoLand, WebStorm and Rider
([guide](https://cachly.dev/docs/jetbrains)).

**Already have a test Brain?** Keep it with `npx -y @cachly-dev/mcp-server@latest claim`. You sign in
once, and the Brain moves into your account with all its lessons.

<details>
<summary><b>Claude Code in detail:</b> the three hooks, auto-update, and the sign-in</summary>

The plugin adds three Claude Code hooks:

| Hook | What it does |
|------|--------------|
| `SessionStart` | Gives your AI a short briefing: the 5 most-reused lessons (on a new Brain: starter tips) |
| `UserPromptSubmit` | Puts the lessons that match your prompt next to it |
| `Stop` | Saves a lesson when the AI's last message clearly reports a fix. It skips messages that say something failed or is unclear. It saves quietly. |

Turn on auto-update once: `/plugin` → **Marketplaces** → **cachly** → **Enable auto-update**.
Claude Code leaves it off for marketplaces outside Anthropic's own. The MCP server updates
itself on every start; the hooks come with the plugin and update with it. If an update is
waiting, the first `session_start` of a session says so in one line.

Without a key, the first tool call opens your browser once to sign in (GitHub, Google or
e-mail). `claude mcp list` is the reliable check: `claude plugin details`
shows `MCP servers (0)` even while the server runs.

`claim` revokes every test key and stores a new key where your editor and hooks look for
it. The Brain restarts once, which takes about 20 seconds. The Free plan holds one Brain:
if you already have one, `claim` stops with a message and leaves both Brains as they are.

`autopilot` writes these rule files, so each editor's AI checks its memory before a task:
`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/cachly.mdc`, `.github/copilot-instructions.md`,
`.windsurfrules`, `.clinerules`, and `GEMINI.md`, `.junie/guidelines.md` and
`.continue/rules/cachly.md` where you use Gemini CLI, Junie or Continue. Claude Code and
Gemini CLI also follow the server's own instructions; Cline, Continue and Zed rely on the
rule file. You can also add the server by hand (see [Manual Setup](#manual-setup)).
</details>

## Agent Skills in the plugin

The plugin carries eight Agent Skills in `skills/`, also installable in other agents with `npx skills@latest add cachly-dev/skills` (the `skills` tool needs Node 22.20 or newer). Claude loads a skill only when its description matches the task.

| Skill | What it does |
|-------|--------------|
| `grill-with-brain` | Before code: ask about design and edge cases with the team's known pitfalls, then store the agreed terms and decisions. |
| `okf-knowledge-sync` | Export lessons as an Open Knowledge Format folder and import such folders (`okf export` / `okf import`). |
| `cross-agent-handoff` | Hand unfinished work to another AI tool through the Brain. |
| `cachly-first-ten-minutes` | From a fresh install to the first lesson: seed from git history, recall for the current task, save the first fix. |
| `cachly-debug-with-history` | Look up earlier causes and fixes (`causal_trace`, `recall_best_solution`) before debugging, then record the result. |
| `cachly-team-memory` | Share lessons with author names, onboard a teammate, hand work to the next session. Team Brains need the Team plan ([pricing](https://cachly.dev/pricing?utm_source=claude-skill&utm_medium=plugin&utm_campaign=readme)). |
| `agent-token-diet` | Spend fewer tokens: one task per session, a Task-Pack of 30 lines or less, a 3-line log filter, a clean handoff. Works without the Brain for the first three rules. |
| `cachly-obsidian-vault` | Keep lessons as Markdown notes in an Obsidian vault with the [cachly Obsidian plugin](https://community.obsidian.md/plugins/cachly). |

The skills contain no code and make no network calls of their own. They only tell Claude which cachly tools to call, and in what order.

The same skills and the MCP server also ship as a Cursor plugin (`.cursor-plugin/`) and a Codex plugin (`.codex-plugin/`). All three manifests carry the version of the npm package.

## One skill pack for every agent

The same `SKILL.md` files work in Antigravity, Claude Code, Codex, Cursor and Hermes:

```bash
npx skills add cachly-dev/cachly-mcp
```

Start with these three:

| Skill | What it does |
|-------|--------------|
| [`cachly-memory`](skills/cachly-memory/SKILL.md) | The fixed routine: brief and recall, work, save the lesson, close. With a clear rule for what not to save. |
| [`cachly-handoff`](skills/cachly-handoff/SKILL.md) | Hand work over between Antigravity, Claude Code, Codex and Cursor in a fixed format. |
| [`cachly-causal-debug`](skills/cachly-causal-debug/SKILL.md) | `causal_trace` before every search or fix, `brain_predict` before every risky deploy or migration. |

Guides: [Codex and ChatGPT](docs/openai-codex-chatgpt-connector.md) · [Google Antigravity](docs/antigravity-setup.md)

## Remote MCP (HTTP)

`https://mcp.cachly.dev/mcp` opens **your own** Brain. Nothing to install. Send your API key
(`cky_...`, create one at https://cachly.dev/setup-ai) in the `Authorization` header.

**Claude Code**

```bash
claude mcp add --transport http cachly https://mcp.cachly.dev/mcp --header "Authorization: Bearer <key>"
```

This adds the tools only. For lessons before each prompt in Claude Code, use the plugin: it adds the hooks.

**Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "cachly": {
      "url": "https://mcp.cachly.dev/mcp",
      "headers": { "Authorization": "Bearer <key>" }
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`; the `promptString` input keeps the key out of the file)

```json
{
  "inputs": [{ "type": "promptString", "id": "cachly-key", "description": "cachly API key", "password": true }],
  "servers": {
    "cachly": {
      "type": "http",
      "url": "https://mcp.cachly.dev/mcp",
      "headers": { "Authorization": "Bearer ${input:cachly-key}" }
    }
  }
}
```

- A key bound to one Brain opens that Brain, no extra header needed.
- Several Brains in your account? Add the header
  `X-Cachly-Instance: <instance id>` (see https://cachly.dev/instances).
- The server never decides who may see a Brain: the cachly API checks your key on every new
  connection (at least every 10 minutes). A revoked key stops working within 10 minutes.
- Only the core tools run remotely: the remote address lists 24 entries, not the 28 of the local package. `index_project`, `brain_from_git` and `autopilot` read files on
  your machine and run only in the local package (`npx -y @cachly-dev/mcp-server@latest autopilot`).
- Without the header every request to `/mcp` (also `initialize` and `tools/list`) gets HTTP 401
  with `WWW-Authenticate`, so clients ask you to sign in or add a key. The body lists these steps.

## What it looks like

Monday, your AI fixes a bug and keeps what worked (output shortened):

```
learn_from_attempts(topic="billing:invoice-rounding", outcome="success",
  what_worked="ROUND HALF-EVEN IN invoice_total(): Math.round drifted by one cent on .5 values",
  file_paths=["src/billing/invoice.ts"])

✅ Lesson stored: billing:invoice-rounding
```

Three weeks later, a new session, a different person, the same symptom:

```
smart_recall(query="invoice total is one cent off")

💡 billing:invoice-rounding · 👤 anna
   ROUND HALF-EVEN IN invoice_total(): Math.round drifted by one cent on .5 values
   ▸ src/billing/invoice.ts
```

Your AI starts from the fix. With the hooks, this happens before you type: the matching
lessons are placed next to your prompt.

**Some fixes come back.** After a time/date or a dependency fix, `learn_from_attempts` adds
a relapse watch with counted numbers from 289 open-source projects. For example: 148 of
791 time/date fixes (19 %) were followed within 90 days by another time/date problem in
the same files, 4.4× as often as a random issue in the same project. Each hint links a
real pair of issues as an example.

**Some fixes need a second file.** When you store a security fix and none of the files you
name is a manifest or lock file, `learn_from_attempts` says so: across the same 289
projects, 1127 security fixes changed a dependency file more often than other fixes in the
same project, 59 % vs 25 % in the largest dataset.

## Why developers and teams use it

- **Your AI keeps what it learned.** Lessons outlive the session, the editor and the
  model. One Brain serves Claude Code, Cursor, Copilot, Codex and the others at the same
  time.
- **Your team learns each thing once.** `invite teammate@example.com` shares your Brain.
  Every lesson carries the name of whoever learned it, and a reviewer can confirm it so
  it ranks higher.
- **A light footprint in the context window.** Your editor lists 28 tool entries, about
  8,000 tokens per request. All 125 MCP tools stay one call away through
  `cachly_tool`.
- **Your data stays in the EU and stays yours.** Storage and embeddings stay
  in the EU, and `export` writes every lesson to Markdown and JSONL whenever you like.
  By default, no generative AI model reads or rewrites your lessons. A small ranking
  model in the EU only scores them. The server is open source under
  Apache-2.0.
- **Keys stay out of your lessons.** Before a lesson is stored, tokens, passwords and API
  keys are blacked out. A lesson that looks like a smuggled instruction is flagged and is
  not shown to your AI.

## How it works

1. A fix, a decision or a dead end is stored as a lesson: topic, what worked, what failed,
   severity, file paths, commands and author.
2. At the start of a session, your AI receives a briefing with the last session, open
   failures and recent lessons.
3. When you ask for something, `smart_recall` looks up the lessons that match. It combines
   keyword search (BM25), meaning-based search and the causal graph, in 11 languages.
4. When an error appears, `causal_trace` walks from the symptom to the cause and to the fix
   that worked.
5. Before a deploy, `brain_predict` lists failure patterns from past incidents.
6. A git hook and the [CI templates](#ci-integration) add lessons from commits and from
   red-to-green runs.
7. Lessons are shared in the team. Each one carries the name of whoever learned it.

**See it on your own project first:** `npx -y @cachly-dev/mcp-server@latest demo` reads your
git history and prints the fixes, patterns and decisions your AI would know. It runs
entirely on your machine.

**Our agreement with you.** You can leave and take your data:
`npx -y @cachly-dev/mcp-server@latest export` writes every lesson to `lessons.md` (to read)
and `lessons.jsonl` (to reuse). Code excerpts are stored only when you call
`index_project` yourself, and then only on your own EU instance. Read
[what leaves your machine](https://cachly.dev/docs/eu-hosted-mcp-memory-server) before you
decide.

**Check an export.** `export` also writes `lessons.manifest.json` with the size, SHA-256
checksum and lesson count of each file, and says whether the export was complete.
`npx -y @cachly-dev/mcp-server@latest export --verify <folder>` checks the files against it
on your machine, without a key and without calling the cachly API. Exit code `0`: unchanged
and complete. `1`: a file was changed or is missing, or the manifest is broken. `2`: unchanged,
but the export was incomplete. The checksums show damage and accidental edits. They are not a
signature: someone who replaces both a file and the manifest is not detected.

## Pricing

| Plan | Price | People | What you get |
|------|-------|--------|--------------|
| **Free** | €0 | 1 person | 1 Brain, 50 active lessons, 500 recalls a month |
| **Solo** | €9.90/month | 1 person | Up to 3 Brains |
| **Team** | €15 per seat/month | from 2 seats | Up to 10 Brains |
| **Business** | €29 per seat/month | from 10 seats | Up to 25 Brains, SSO |

Prices include 19 % VAT. Free needs a sign-in, but no credit card. Solo and Team start with 14 days free, no card needed. Business starts with 7 days for €0 and needs a card. Current plans and limits: [cachly.dev/pricing](https://cachly.dev/pricing).

Organisations are free. Team and Business are billed per seat; each Brain has its own plan.

## Guides

| Guide | What you find there |
|-------|---------------------|
| [Claude Code hooks: which event to use when](https://cachly.dev/docs/claude-code-hooks) | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `Stop` and more, sorted by when they fire. What each one can block, add and change. |
| [A UserPromptSubmit hook for Claude Code](https://cachly.dev/docs/claude-code-hooks/userpromptsubmit) | The stdin JSON, `additionalContext`, a working Node script and five traps to avoid. |
| The same hooks in [VS Code and Copilot CLI](https://cachly.dev/docs/claude-code-hooks#vscode), [Codex CLI](https://cachly.dev/docs/claude-code-hooks#codex) and [Gemini CLI](https://cachly.dev/docs/claude-code-hooks#gemini) | Which event takes context in each editor, and the exact file `setup` writes there. |
| Comparisons: [Supermemory](https://cachly.dev/docs/cachly-vs-supermemory), [Zep](https://cachly.dev/docs/cachly-vs-zep), [claude-mem](https://cachly.dev/docs/cachly-vs-claude-mem), [Basic Memory](https://cachly.dev/docs/cachly-vs-basic-memory), [mem0](https://cachly.dev/docs/cachly-vs-mem0), [Letta](https://cachly.dev/docs/cachly-vs-letta) | Side by side, each row with its source and a visible date, including when the other product fits better. |
| [EU-hosted MCP server: what leaves your machine](https://cachly.dev/docs/eu-hosted-mcp-memory-server) | Where data lands: storage and embeddings in the EU, the network edge, and a checklist. |
| [Lessons learned for coding agents](https://cachly.dev/docs/coding-agent-lessons-learned) | How to write a lesson your agent finds again: symptom, decisive fact first, what failed, files, a check. With examples and a `LESSONS.md`. |
| [JetBrains plugin guide](https://cachly.dev/docs/jetbrains) | What the plugin does, and how Claude Code, Junie and JetBrains AI Assistant use the Brain. |
| [Repo X-ray](https://cachly.dev/roentgen) | Enter a public GitHub repo. In a few seconds you see how many problems its team has solved, and which ones more than once. |

## FAQ

**How is this different from a `CLAUDE.md` or the built-in memory of Claude, ChatGPT and Copilot?**
The built-in memory of an AI provider stores your preferences and works inside that one
product. cachly stores your project's experience: rules, decisions and solved errors. Teams
and companies share it, and every AI tool reads the same lessons. A rule file is read in full
in every session, so it grows and costs tokens each time.
cachly keeps lessons outside the prompt and places only the matching ones next to it, ranked
by outcome and review. The [comparisons](#guides) show where a plain file or another product
fits better.

**Does my AI need to call `session_start` by hand?**
No. A session starts on the first tool call and ends when the editor closes.

**Can my whole team share one Brain?**
Yes. Use `team_learn` and `team_recall`, and invite people with
`npx -y @cachly-dev/mcp-server@latest invite teammate@example.com`. They get an email and accept it
with the link or with `join <token>`. Members can read and learn; deleting the Brain, rotating
its password and billing stay with the owner.

**Is my code sent to cachly servers?**
Only if you call `index_project` yourself. It stores a short excerpt (up to
`summary_chars`, 1200 characters by default) per indexed file, on your own EU instance.
Every other tool stores lesson text, commit messages, session summaries and key-value
context, but no source code. Storage and embeddings are in the EU.
API traffic passes through Cloudflare, a US company. The
[EU guide](https://cachly.dev/docs/eu-hosted-mcp-memory-server) lists every data flow.

**What is `causal_trace`?**
Given an error, it walks the causal knowledge graph to find the root cause, the
intermediate causes and the fix that worked, with its date and commands.

**What if my session is compacted?**
cachly puts one block of at most 350 tokens back: the rules of this project, your goal,
instructions you gave, numbers, locked files and commands that still fail. What you changed on
the way is named as no longer valid. Claude Code gets this after every compaction.
Editors that do not report a compaction get it every 20 prompts. Clients without hooks get it
from the MCP server, attached to a tool answer once the start of the session is probably gone.
Or call `compact_recover` yourself.

**I work on several projects with one Brain. Do they mix?**
No. A lesson carries the project it was learned in, and lessons of other projects stay out of
prompts, briefings and `smart_recall`. The answer says how many there are.
`smart_recall(query, scope="all")` searches every project, `scope="<project>"` one of them, and
so does naming the project in your question. A lesson is only kept out with proof: the stamp every
save sets, a `project:<name>` tag, a topic such as `shop:deploy`, or file paths, and only for a
project cachly knows. Lessons without proof stay visible. One product in several repositories,
or a renamed repository: name the others in `CACHLY_PROJEKT_AUCH`. If your editor runs one cachly
server for several windows, the projects open in them count as one.

**How do I write lessons my agent finds again?**
Lead with the decisive fact. The
[lessons guide](https://cachly.dev/docs/coding-agent-lessons-learned) shows how, with
examples.

## Reference

Everything below is for looking things up. The long tables open with a click.

### MCP Tools (125 total, 28 listed by default)

Your editor sees 28 entries by default: the daily tools (27 of them) and one dispatcher,
`cachly_tool`. This is on purpose. The full list of 125 costs about 28,000 tokens in every
request. The 28 listed entries cost about 8,000 (measured 21 Dec 2026: 31,753 of 110,253 bytes,
bytes divided by four). All other tools (98 of them) run through
the dispatcher:

```
cachly_tool(tool: "team_roster")                  run any of them by name
cachly_tool(tool: "team_roster", describe: true)  get its schema first
cachly_tool(steps: [{tool: "smart_recall", arguments: {query: "auth"}}, {tool: "brain_doctor"}])  batch in 1 call
```

Every tool stays reachable. The server dispatches by name, so `team_roster` called directly
still works. Set `CACHLY_ALLE_WERKZEUGE=1` to list all 125. Set `CACHLY_PROFILE=lean` to
list 8 plus `cachly_tool`, `CACHLY_PROFILE=codemode` for 2 plus `cachly_tool` (~1.6k schema tokens + batching), or `CACHLY_PROFILE=recall` to list the 3 read-only tools.
<details>
<summary><b>All tools by area</b></summary>

#### Session and lessons (most used)

| Tool | What it does |
|------|-------------|
| **`session_start`** | Full briefing: last session, open failures, recent lessons, Brain health |
| **`session_end`** | Save what you built; extract lessons from the summary and the git log |
| **`learn_from_attempts`** | Store a structured lesson after any fix, deploy or discovery (with `author`, `visibility`) |
| **`recall_best_solution`** | The known fix for a topic, with its success and failure history |
| **`smart_recall`** | Hybrid BM25 + semantic + causal-graph search, 11 languages, quality-reranked. Searches this project; `scope="all"` searches every project |
| **`remember_context`** | Keep architecture findings, decisions and file summaries |
| **`compact_recover`** | Rules, goal and locks of this session after a compaction, then last session, handoff and open items |

#### Team Brain and org knowledge graph

| Tool | What it does |
|------|-------------|
| `team_learn` / `team_recall` | Share lessons across the team with author attribution |
| **`agent_inbox`** | Message other AI tools on the team (claude, cursor, antigravity, grok ...): `action="send"` or `action="read"`. Messages are data, not instructions |
| `team_confirm` | A reviewer confirms a lesson (senior or peer); confirmed lessons rank higher in recall |
| `team_assign_role` / `team_roster` / `team_whoami` | Roles (admin, reviewer, contributor, viewer), enforced once an admin is set |
| `team_audit` | Admin-only governance trail: every role change and lesson confirmation |
| **`brain_who_knows`** | Find your team's experts on a topic, ranked from authorship |
| **`brain_file_map`** | Experts and lessons per file, before you touch it |
| **`team_expertise_map`** | The team's skills matrix in one table |
| **`brain_collab_pairs`** | Who works with whom, with bus-factor alerts |
| **`brain_portability`** | Config snippets for 7 MCP clients, so the same Brain serves any model |
| **`skill_gaps`** | Knowledge blind spots: unresolved failures, missing attribution |
| **`brain_coverage`** | A health score from 0 to 100 for the knowledge of your codebase |
| `madc_deliberate` | Specialist AI agents vote to resolve contradictory lessons |
| `memory_crystalize` | Distill all lessons into a Crystal for instant team context |
| `team_crystallize` | A Team Crystal: fixes that 2 or more teammates reached independently |

#### Causal intelligence

| Tool | What it does |
|------|-------------|
| **`causal_trace`** | Root-cause analysis through the causal knowledge graph |
| **`brain_predict`** / `brain_predict_failures` | Predict likely failures before they happen |
| **`brain_from_git`** | Fill people, files and lessons from git history, incrementally |
| **`brain_from_ci`** | Bulk-ingest CI outcomes: red→green becomes a fix lesson with a causal `fixes` edge, green→red a `causes` edge |
| `memory_consolidate` | Detect contradictions, merge duplicates, expire stale lessons |
| `ckg_inspect` | Inspect the causal graph around a concept |

Example:

```
causal_trace(problem="auth breaks after restart")

→ Root: k8s:namespace-terminating
→ Via:  keycloak:jwks-race
→ Fix:  PollUntilContextTimeout 3min
```

#### Shareable and public Brains

| Tool | What it does |
|------|-------------|
| **`brain_seed_starter`** | Seed 16 universal lessons so your first `smart_recall` finds something; runs on a fresh repo |
| **`brain_share`** | Publish a Brain snapshot as a link (public or unlisted). For your own data, run `npx -y @cachly-dev/mcp-server export` |
| **`brain_import`** | Import a shared Brain into yours: `topic_prefix`, `min_confidence`, `dry_run` |
| `brain_share_list` / `brain_unshare` | List your shares; revoke one so the link goes dead |
| **`brain_discover`** | Search the Brain marketplace for ready-made knowledge bases |

#### Knowledge Commons, infrastructure and roadmap

| Tool | What it does |
|------|-------------|
| `syndicate` / `fedbrain_search` | Contribute to, and search, the global Knowledge Commons |
| `brain_marketplace` / `brain_install` | Browse and install curated Domain Brains (Kubernetes, Auth, databases) |
| `cache_get` / `cache_set` / `semantic_search` / `index_project` | Cache and semantic operations. Pass `org_id` on `cache_get` / `cache_set` to share the cache org-wide |
| `cache_stats` / `cache_org_stats` | Hits and requests served from the cache, per instance or across your org |
| `list_instances` / `create_instance` / `delete_instance` | Manage Brain instances |
| `roadmap_add` / `roadmap_next` | A project roadmap stored in the Brain |

Run `health` to see what is wired up in your editor. The full catalog is generated from
[`src/tools.ts`](./src/tools.ts).
</details>

### CLI commands

```bash
npx -y @cachly-dev/mcp-server@latest autopilot # One command: signs in, configures every editor, fills the Brain from git
npx -y @cachly-dev/mcp-server@latest autopilot --instance-id <id> # Same, for one specific Brain
```

With more than one Brain, `autopilot` and `setup` use `--instance-id` first, then
`CACHLY_BRAIN_INSTANCE_ID`, else your newest Brain. An unknown `--instance-id` stops before
anything is written. The first 8 characters of the ID are enough.

Every command below runs as `npx -y @cachly-dev/mcp-server@latest <command>`. Key and Brain
instance come from the environment or from `~/.cachly/credentials.json`, the file `autopilot` writes.

<details>
<summary><b>All CLI commands</b></summary>

| Every day | |
|---|---|
| `status` | Lessons, recalls and team at a glance |
| `ambient-stats` | Tokens injected vs saved: the honest net, even when negative |
| `doctor` | Diagnose a broken or missing install, with the fix for each step |
| `health` | Check key, API, editor configs and git hook |
| `digest` | What your Brain learned this week, shareable |

| Set up | |
|---|---|
| `xray` | The files your team keeps fixing, from the last 100 commits. No account, no network. `--protect` stores them in your Brain, so your AI reads those fixes before it edits one of the files |
| `demo` | Preview your Brain from git history (no account needed) |
| `setup` (alias `autosetup`) | Interactive variant: pick editors yourself |
| `init --editor <id>` | Write the config for one editor, with flags |
| `init --with-governance-ci` | Also add a GitHub Actions check for your AI rule files: `.github/workflows/cachly-rules-ratchet.yml` plus `.audit-rules-baseline.json`. It runs `@cachly-dev/audit-rules --ratchet` and fails only on findings that are not in the baseline. Existing files are never overwritten |
| `claim` | Move a test Brain into your account, lessons included |
| `upgrade` | Check for updates |
| `uninstall` | Take cachly out of this project again. Shows your numbers first, then the plan; `--dry-run` only lists, `--global` adds the home folder |

| Your data | |
|---|---|
| `okf export [--dir .okf]` | Lessons as an Open Knowledge Format folder: one Markdown file each plus `index.md`; superseded, private and group lessons stay out |
| `okf import [--dir .okf]` | Save such a folder into the Brain; existing topics stay unless `--update` |
| `export` | Write every lesson to `lessons.md` and `lessons.jsonl`, plus checksums in `lessons.manifest.json` |
| `export --verify <folder>` | Check an export offline, without a key (exit code `0`, `1` or `2`, see above) |
| `skills sync` | Write proven team lessons and the approved skills from your dashboard as `SKILL.md` files into your repo (see below) |
| `team-pack [--check]` | Write your team setup (rules, skills, hooks, MCP entry) from the Brain into the repo; `--check` reports drift (see below) |
| `snapshot [save]`, `snapshot search "<query>"` | Keep the approved lessons on this computer and search them without network (see below) |
| `index [dir]` | Index a project's code into the Brain (CI-friendly) |
| `unindex` | Remove the code index again, both copies. Lists the files first; `--yes` removes them |
| `learn-git [repo]` | Learn lessons from recent git commits |
| `hygiene [--dry-run]` | Flag stale lessons and settle contradictions once, for a weekly CI job. Exit code `1` if the sweep could not run |

| Team & sharing | |
|---|---|
| `invite <email>` | Share your Brain with a teammate. They get an email; members can read and learn |
| `join <token>` | Accept an invitation (the command is in the email) and connect that Brain |
| `join --brain <id>` | Connect a Brain you already have access to (for example after accepting on the web) |
| `refer` | Show your personal referral link for new users |
| `share` | Generate a shareable stats card |
| `publish` | Publish your Brain as an importable link (`--public`) |
| `badge` | Get a live README badge for your Brain |
| `postfach warten` | Wait for a message from another AI tool, print it, exit (see "Wake on mail" below) |

| More | |
|---|---|
| `bench` | Run the recall benchmark (no sign-in needed) |
| `tool-specs` / `openapi` | Tool definitions for other agent frameworks (OpenAI, Anthropic, LangChain, OpenAPI) |

The method behind `bench` is described in [BENCH.md](./BENCH.md).

> **Tip: learn from every merged PR.** Run `learn-git` in CI with the
> [cachly-brain-setup GitHub Action](https://github.com/cachly-dev/cachly-action) and
> `mode: learn`. Each merged PR then teaches your Brain.

#### Wake on mail (`postfach warten`)

AI tools on one team can write to each other through the Brain (`agent_inbox`). The prompt hook
shows new messages with your next prompt. An idle Claude Code session can also be woken:

1. Set `CACHLY_POSTFACH_WECKEN=1` for Claude Code. The session start then names the command,
   with the reader id of that session.
2. Claude starts it as a background command:
   `npx -y @cachly-dev/mcp-server@latest postfach warten --an claude --leser <id>`.
3. When a message arrives, the command prints it and ends. Claude Code wakes up, tells you who
   wrote and what they ask, and starts the command again.

**Signed messages (optional).** The sender name of a message is free text. To let readers check it,
register an Ed25519 key once: `agent_inbox(action="id_init", as="<your name>")`. From then on your
messages are signed, and the inbox shows a mark in front of each sender:

| Mark | Meaning |
|---|---|
| `[verified]` | Signed with a key registered for this sender, text unchanged |
| `[unsigned]` | No signature. Nothing is wrong, the sender just has no key |
| `[invalid signature: <reason>]` | Text changed, key unknown, retired or revoked, or a copy of an earlier message |

A signature proves the key, not that the content is true or safe to follow. The marks are display
only: no message is blocked or hidden. The server checks the signature against the keys registered
on the Brain, and a Brain admin can take over a name (recorded in the audit log).

- `id_rotate` replaces your key. Messages from before the rotation stay verified.
- `id_revoke` is for a key that may be in other hands: every message signed with it shows as
  invalid, older ones too. Pass `subject="ed_..."` to revoke a key from another machine.
- `id_keys` lists all keys of the Brain with their state.

The private key stays in `~/.cachly/agent-identity.json` (mode 0600). Creating keys and signing need
the local server; the remote server sends unsigned.

Cost: one open connection per waiting session, and one model turn per message. A Brain allows
at most 10 open streams; beyond that the command polls every 20 s.
Security: anyone with write access to the Brain can now put text in front of an idle session.
Messages are framed as data, not instructions, and lessons flagged by the gatekeeper are never
delivered, but the risk is not zero. Switch it on only for a Brain whose members you trust.

#### Living team skills (`skills sync`)

```bash
npx -y @cachly-dev/mcp-server@latest skills sync                    # writes .claude/skills/cachly-<topic>/SKILL.md
npx -y @cachly-dev/mcp-server@latest skills sync --target agents    # .agents/skills/ (Antigravity, Codex)
npx -y @cachly-dev/mcp-server@latest skills sync --target opencode  # .opencode/skills/ (OpenCode)
npx -y @cachly-dev/mcp-server@latest skills sync --dry-run          # shows what would change, writes nothing
npx -y @cachly-dev/mcp-server@latest skills sync --check            # for CI: exit 1 if the files are out of date
```

One skill per topic prefix (`billing:*` becomes `cachly-billing`), at least 2 lessons (`--min-lessons`),
at most 12 lessons and 150 lines per skill (`--max-lessons`). Only team-visible lessons with
`outcome=success` that are not replaced and not expired go in. Private and group lessons, and lessons
flagged by the write-time gate, never do. The whole text passes secret redaction. The same input
gives byte-identical files. OpenCode also reads `.claude/skills/` and `.agents/skills/`, so sync to one folder. Only files with the `generated-by: cachly skills sync` marker are ever
changed or removed; hand-written skills are left alone. Cursor rules and `--include-personal` are not
part of this command yet.

**Skills from the dashboard.** The same command also fetches the skills you keep under Team > Prompts
(your own entries and the approved entries of the organization that owns the Brain) and writes each
one as its own folder:

```
.claude/skills/cachly-skill-<slug>/SKILL.md     # default
.agents/skills/cachly-skill-<slug>/SKILL.md     # with --target agents (Antigravity, Codex)
.opencode/skills/cachly-skill-<slug>/SKILL.md   # with --target opencode
```

The prefix `cachly-skill-` keeps them apart from the lesson skills (`cachly-<topic>`), so neither side
overwrites the other. The slug comes from the entry name and holds only `a-z`, `0-9` and `-`. A skill
you withdraw or archive in the dashboard disappears from the folder at the next sync. Only folders
that carry the `generated-by: cachly prompts sync` marker are ever changed or removed. Folders
without it (hand-written ones, lesson skills) are skipped and reported as `fremd-uebersprungen`.
Without a key, without network or on a server error nothing is deleted; you get a warning and the
lesson skills still sync. Plain prompts (not skills) are not written to files; they stay available as
MCP prompts. `--only-org` writes only entries shared with the organization, `--lessons-only` skips
the dashboard skills. `--check` also reports dashboard skills that are out of date.

#### One team setup, checked in CI (`team-pack`)

```bash
npx -y @cachly-dev/mcp-server@latest team-pack            # writes the pack and the files it describes
npx -y @cachly-dev/mcp-server@latest team-pack --check    # changes nothing, lists every difference
```

`team-pack` writes `cachly-team-pack.json` and what it describes: the rules of the Brain (as text in the
pack), the skills of `skills sync`, the Claude Code hooks (`.claude/settings.json`, `.claude/hooks/`) and
the `cachly` entry in `.mcp.json`. Commit these files. `--target`, `--min-lessons`, `--max-lessons` and
`--lessons-only` work as in `skills sync` and are remembered in the pack. Only skills shared with the
organization go in. Your own hooks, other MCP servers and hand-written skills stay as they are, and no key
is written to any file.

`--check` compares the pack with the Brain and with the files in the project:

| Exit code | Meaning |
|---|---|
| `0` | In sync |
| `1` | Drift. Each difference is one line, for example `[hooks] .claude/settings.json: the Stop hook is missing` |
| `2` | Could not check (no pack, no key, Brain not reachable) |

The pack holds the text of your rules. In a public repository everyone can read them.

#### Read offline (`snapshot`)

```bash
npx -y @cachly-dev/mcp-server@latest snapshot                          # save, needs the network
npx -y @cachly-dev/mcp-server@latest snapshot search "deploy timeout"  # never uses the network
```

The snapshot is one file in `~/.cachly`, readable only by you. Private, group, replaced, expired and
flagged lessons stay out; secrets are redacted. Every search result starts with
`Offline snapshot (as of <date>)` and says that it is not live, also with `--json` (field `notice`). It is a word search,
without the search by meaning of the live Brain. Offline, `npx` needs the package in its cache; after
`npm i -g @cachly-dev/mcp-server` the command `cachly-mcp snapshot search "<query>"` always works.
</details>

### CI integration

Every CI run is a lesson. A red→green transition is a proven fix, and a green→red one is a
known cause. Ready-to-paste templates live in [`src/ci-integration/`](./src/ci-integration/):

- **GitHub Actions:** use [cachly-dev/cachly-action](https://github.com/cachly-dev/cachly-action).
  It needs the secrets `CACHLY_API_KEY` and `CACHLY_BRAIN_INSTANCE_ID`.
- **GitLab CI:** pull in the
  [GitLab template](https://github.com/cachly-dev/cachly-action/blob/main/templates/cachly.gitlab-ci.yml)
  with `include: remote:`. It adds hidden jobs for `learn`, `scan`, `confirm` and `hygiene`;
  extend the ones you want.
- **Anything else:** [`push-ci-outcome.mjs`](./src/ci-integration/push-ci-outcome.mjs) is a
  standalone Node.js helper with no dependencies. It always exits 0, so your CI never
  fails because of a Brain push.

Already have months of CI history? The `brain_from_ci` tool ingests past outcomes in one
call, the way `brain_from_git` ingests commits.

### Editor support matrix

`npx -y @cachly-dev/mcp-server@latest autopilot` detects and configures the editors below.
Manual snippets are in [Manual Setup](#manual-setup).

<details>
<summary><b>Editors, config files and sign-in paths</b></summary>

| Editor / client | Auto-setup | Config file written | Global config | Notes |
|---|---|---|---|---|
| **Claude Code** | yes | `.mcp.json` | with the plugin | Without a key: the first tool call opens the browser once to sign in |
| **Cursor** | yes, detected via `.cursor/` | `.cursor/mcp.json`, hooks in `.cursor/hooks.json` | no | Project-level; restart Cursor after setup. Lessons arrive with the first tool call of a turn |
| **Windsurf** | yes, detected via `~/.codeium/windsurf` or `.windsurf/` | `~/.codeium/windsurf/mcp_config.json` | yes | The only file Windsurf reads MCP servers from; restart Windsurf after setup |
| **VS Code + Copilot** | yes, detected via `.vscode/` | `.vscode/mcp.json`, hooks in `.github/hooks/cachly-ambient.json` | no | Needs the VS Code MCP support or Copilot chat. Briefing at session start, lessons before each prompt |
| **OpenCode** | yes, detected via `~/.config/opencode`, `opencode` on PATH, `opencode.json` or `.opencode/`; or `init --editor opencode` | `opencode.json` or `opencode.jsonc` (`mcp.cachly`), rules in `AGENTS.md` | yes, as a plugin | No key in the file: it comes from `CACHLY_JWT` or `~/.cachly/credentials.json`. Your other settings stay. A file with comments is left alone and the entry is printed. A memory plugin in `~/.config/opencode/plugins` (or under `$XDG_CONFIG_HOME`) adds matching lessons to each prompt and nothing to the project; `uninstall --global` removes it |
| **Hermes Agent** (Nous Research) | yes, detected via `$HERMES_HOME`, `~/.hermes` or `%LOCALAPPDATA%\hermes`; or `init --client hermes` | `mcp_servers.cachly` in `config.yaml` in the Hermes folder, skill in `skills/cachly-memory/`, rules in `AGENTS.md` | yes | No key in the file: the server reads `~/.cachly/credentials.json`. Only the `cachly` entry is written: your other servers, settings and comments stay, and the old file is saved as `config.yaml.cachly-backup-<time>`. `uninstall --global` removes entry and skill |
| **Codex CLI** | yes, detected via `~/.codex` | `.codex/config.toml` (`[mcp_servers.cachly]`), hooks in `.codex/hooks.json` | no | Codex loads both once you trust the folder; confirm the hook once in `/hooks` |
| **Gemini CLI** | yes, detected via `~/.gemini` | `mcpServers.cachly` and `hooks` in `.gemini/settings.json` | no | Gemini loads both once you trust the folder. Lessons are appended to the prompt (`BeforeAgent`) |
| **Google Antigravity** (`agy` and IDE) | yes, detected via `agy` on PATH, `%LOCALAPPDATA%\agy\bin\agy.exe`, `~/.gemini/antigravity*` or `.agents/`; or `init --editor antigravity` | `.agents/mcp_config.json` (`mcpServers.cachly`; on Windows `cmd /c npx`), hooks in `.agents/hooks.json` (briefing at session start, lessons before each step), rules in `AGENTS.md`; `setup` and `autopilot` also write the global `~/.gemini/config/mcp_config.json` (the IDE reads that one; a different `cachly` entry you wrote by hand stays unless you add `--replace-antigravity`) | no | No key in the file: it comes from `CACHLY_JWT` or `~/.cachly/credentials.json`. By hand: `agy mcp add cachly npx -y @cachly-dev/mcp-server@latest` (the first memory call shows a sign-in link) |
| **Grok Build** (xAI) | yes, detected via `~/.grok`, `$GROK_HOME` or `.grok/`; or `init --editor grok` | `.grok/config.toml` (`[mcp_servers.cachly]`), hooks in `.grok/hooks/cachly.json` (briefing and lessons arrive with the first tool call), rules in `AGENTS.md` | no | No key in the file: it comes from `CACHLY_JWT` or `~/.cachly/credentials.json`. By hand: `grok mcp add --scope project cachly -- npx -y @cachly-dev/mcp-server@latest`; check with `grok mcp list` and `grok mcp doctor`; run `/hooks-trust` once in `grok` so the hooks run |
| **Cline** | yes, detected via Cline's own VS Code storage | `cline_mcp_settings.json` in VS Code's `globalStorage/saoudrizwan.claude-dev/settings/` | yes | Cline does not read `.vscode/mcp.json`; restart VS Code |
| **Continue.dev** | yes, detected via `.continue/` | `.continue/config.json` | no | Uses the `modelContextProtocolServers` key |
| **Zed** | yes, detected via `.zed/` | `.zed/settings.json` | no | Uses the `context_servers` key |
| **Any other MCP client** | `autosetup --editor claude` | `.mcp.json` | no | Standard `mcpServers` stdio format |

**Which sign-in path each case uses:**

| Scenario | Path |
|---|---|
| `autosetup` or `autopilot` from a terminal (TTY) | OAuth device flow: one click in the browser, the API key is saved automatically |
| `autosetup` from a VS Code task or CI (no TTY) | Detects the non-interactive run, opens the browser with a step-by-step guide, prints the `CACHLY_JWT=... autosetup` command |
| First tool call without any key | Inline device flow: the browser opens once with a URL and a code; sign in with GitHub, Google or e-mail. The key is saved to `~/.cachly/credentials.json` |
| First tool call with `CACHLY_BRAIN_INSTANCE_ID` set but no key | Inline device flow. You already have a Brain, so no second account is created |
| `CACHLY_JWT=cky_live_xxx npx ... autosetup` | Skips the sign-in step and uses the key you pass |

</details>

### Manual Setup

<details>
<summary><b>Claude Code</b> (<code>.mcp.json</code> in the project)</summary>

```json
{
  "mcpServers": {
    "cachly": {
      "command": "npx",
      "args": ["-y", "@cachly-dev/mcp-server@latest"]
    }
  }
}
```

For all your projects at once, use the plugin above, or
`claude mcp add -s user cachly -- npx -y @cachly-dev/mcp-server@latest`
(Claude Code stores that in `~/.claude.json`). That line adds the tools only, not the hooks.
Without hooks, lessons reach Claude only when it calls `smart_recall` by itself.
The plugin and `autopilot` add the hooks that bring lessons before each prompt.

Without a key, the first tool call opens your browser once to sign in (GitHub, Google or
e-mail). Or run `npx -y @cachly-dev/mcp-server@latest autopilot` first: it signs you in and
writes the config for every editor it finds.
</details>

<details>
<summary><b>Cursor / Windsurf / VS Code / Copilot / Cline</b></summary>

```json
{
  "mcpServers": {
    "cachly": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cachly-dev/mcp-server@latest"]
    }
  }
}
```
</details>

<details>
<summary><b>OpenCode</b> (<code>opencode.json</code> in the project, or <code>~/.config/opencode/opencode.json</code>)</summary>

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cachly": {
      "type": "local",
      "command": ["npx", "-y", "@cachly-dev/mcp-server@latest"],
      "enabled": true,
      "timeout": 90000,
      "environment": {
        "CACHLY_BRAIN_INSTANCE_ID": "your-brain-id"
      }
    }
  }
}
```

The server takes your key from `~/.cachly/credentials.json`. `timeout` gives a cold `npx` start 90 seconds; without it OpenCode gives up after 30. Check the connection with `opencode mcp list`.
</details>

<details>
<summary><b>Hermes Agent</b> (<code>~/.hermes/config.yaml</code>, on Windows <code>%LOCALAPPDATA%\hermes\config.yaml</code>)</summary>

```bash
npx -y @cachly-dev/mcp-server@latest init --client hermes
```

This writes the entry below and the skill `cachly-memory`, which tells Hermes when to use its
memory (leave it out with `--no-skill`). If `HERMES_HOME` is set, that folder is used.

```yaml
mcp_servers:
  cachly:
    command: "npx"
    args: ["-y", "@cachly-dev/mcp-server@latest"]
    env:
      CACHLY_AUTO_INDEX: "false"
```

`CACHLY_AUTO_INDEX: "false"` matters here: Hermes starts MCP servers in your home folder, and automatic file reading would pick up files from there. `init` also adds `CACHLY_BRAIN_INSTANCE_ID` with your Brain's ID; by hand you can leave it out, and the server uses the Brain you signed in with.

With the Hermes command line instead (`--args` has to come last):

```bash
hermes mcp add cachly --command npx --env CACHLY_AUTO_INDEX=false --args -y @cachly-dev/mcp-server@latest
```

Check it with `hermes mcp test cachly`, then type `/reload mcp` in a running session.
</details>

<details>
<summary><b>Zed</b> (<code>.zed/settings.json</code>)</summary>

```json
{
  "context_servers": {
    "cachly": {
      "command": {
        "path": "npx",
        "args": ["-y", "@cachly-dev/mcp-server@latest"]
      }
    }
  }
}
```
</details>

### Self-hosting and bring-your-own embeddings

Embeddings turn text into vectors for the meaning-based search. By default, cachly
computes them on its own servers in the EU as soon as you are signed in. Your text goes
to a third-party provider only when you name that provider yourself:

<details>
<summary><b>Embedding providers and your own backend</b></summary>

| Provider | Env vars | Model |
|---|---|---|
| cachly (default, EU servers) | none beyond your key | managed |
| Ollama (local) | `OLLAMA_BASE_URL`, detected automatically | `nomic-embed-text` |
| OpenAI | `CACHLY_EMBED_PROVIDER=openai` and `OPENAI_API_KEY` | `text-embedding-3-small` |
| Google Gemini | `CACHLY_EMBED_PROVIDER=gemini` and `GEMINI_API_KEY` | `text-embedding-004` |
| Mistral | `CACHLY_EMBED_PROVIDER=mistral` and `MISTRAL_API_KEY` | `mistral-embed` |
| Cohere | `CACHLY_EMBED_PROVIDER=cohere` and `COHERE_API_KEY` | `embed-english-v3.0` |

Run `npx -y @cachly-dev/mcp-server@latest health` to see which provider is active.

**Point at your own backend.** Every install can talk to a private backend instead of
`api.cachly.dev`:

```bash
# One command: run the setup against your self-hosted backend
npx -y @cachly-dev/mcp-server@latest autopilot --api-url https://cachly.mycorp.internal

# Or without prompts
npx -y @cachly-dev/mcp-server@latest autosetup \
  --instance-id <uuid> --api-key <cky_live_...> \
  --api-url https://cachly.mycorp.internal
```

`autosetup` writes `CACHLY_API_URL` into the editor config only when it differs from the
default cloud. Default installs stay clean, and self-hosted installs keep talking to your
backend on every editor start.
</details>

### Environment Variables

<details>
<summary><b>All environment variables</b></summary>

| Variable | Default | Description |
|----------|---------|-------------|
| `CACHLY_JWT` | none | API key. The setup wizard sets it for you |
| `CACHLY_BRAIN_INSTANCE_ID` | none | Default Brain UUID. Optional, it is resolved automatically |
| `CACHLY_API_URL` | `https://api.cachly.dev` | Override for a self-hosted backend |
| `CACHLY_EMBED_PROVIDER` | automatic | Name an embedding provider yourself (see above) |
| `CACHLY_ALLE_WERKZEUGE` | unset | Set to `1` to list all 125 tools instead of 28 |
| `CACHLY_PROFILE` | unset | `lean` lists 8 tools plus `cachly_tool`, `codemode` lists 2 plus `cachly_tool` (ultra-lean + batch `steps`), `recall` lists the 3 read-only tools |
| `CACHLY_UPDATE_CHECK` | on | Set to `false` to stop the version check. It asks `registry.npmjs.org` for the newest version number of this package, at most once a day, with a 2-second limit |
| `CACHLY_NO_TELEMETRY` | unset | Set to `1` to disable usage pings. They carry up to 80 characters of `smart_recall` queries. Your API key travels only in the `Authorization` header; the API verifies it before it counts the event for your account |
| `CACHLY_LERNEN` | on | Learning from use in the prompt hook. For 5 % of prompts the matching lessons are computed but not shown (control group), up to 10 % try a stricter or shorter setting. At the end of each turn the hook reports which setting ran and whether the agent named a shown lesson; topics are sent hashed, prompts never. Set to `0` (or `CACHLY_NO_TELEMETRY=1`) to turn it off |
| `CACHLY_KONTROLLE_ANTEIL` | `5%` | Share of prompts in the control group. `0` turns the control group off, at most `50%` |
| `CACHLY_ERKUNDUNG` | `10%` | Share of prompts that may try another setting. `0` keeps the leading setting, at most `10%` |
| `CACHLY_WISSEN_VORRAT` | on | Encrypted local copy of the company knowledge for the prompt hook, so a slow server does not hold up your prompt. Set to `0` to keep nothing on disk; the hook then waits up to 4 seconds for the search |
| `CACHLY_PROJEKT_TRENNUNG` | on | Lessons of other projects stay out. Set to `0` to show all of them everywhere |
| `CACHLY_PROJEKT_AUCH` | none | Projects that belong to this one, e.g. `shop-api,shop-web` for one product in several repositories, or the old name of a renamed repository |
| `CACHLY_ANKER` | on | Rules, goal and locks come back after a compaction. Set to `0` to turn it off. It also stops the session notes in `~/.cachly/sitzungen` (owner-only, secrets redacted, deleted after seven days) |
| `CACHLY_RECALL_AUDIT` | unset | Set to `1` and `smart_recall` lists refuted lessons again, each with its warning line |
| `CACHLY_HOOK_FRIST_MS` | per event | Time limit for one hook run in milliseconds, at most `50000`. Without it: 8 seconds for a prompt, 25 at session start, 9 at session start in Antigravity. Keep it below the timeout your editor gives the hook |
| `CACHLY_POSTFACH` | on | Inbox in the prompt hook (messages from other AI tools). Set to `0` to turn it off |
| `CACHLY_POSTFACH_WECKEN` | off | Set to `1` and the session start names `postfach warten`, which wakes an idle Claude Code session when a message arrives (see "Wake on mail") |
| `CACHLY_POSTFACH_NAME` | editor name | Inbox address the hooks read, if it differs from the editor's name. Example: `antigravity` in the Gemini hook, which otherwise reads `gemini`. Letters, digits and `-`, at most 32 characters; anything else is ignored |

</details>

## Links

| Where | What you find there |
|-------|---------------------|
| [cachly.dev](https://cachly.dev) | Sign-up, dashboard and the product page |
| [cachly.dev/pricing](https://cachly.dev/pricing) | Plans and current limits |
| [MCP docs](https://cachly.dev/docs/mcp) · [AI memory docs](https://cachly.dev/docs/ai-memory) | Setup, tools and concepts |
| [Release notes](./CHANGELOG.md) | What changed in each version |
| [github.com/cachly-dev/cachly-mcp](https://github.com/cachly-dev/cachly-mcp) | Source code of this server |
| [GitHub Issues](https://github.com/cachly-dev/cachly-mcp/issues) | Bugs and feature requests |
| [MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=cachly) | The official entry, `io.github.cachly-dev/mcp-server` |
| [Glama](https://glama.ai/mcp/servers/cachly-dev/cachly-mcp) | Browse the tools, check the quality score and try the server online with the MCP Inspector before you install it |
| [Cachly Brain for VS Code](https://marketplace.visualstudio.com/items?itemName=cachly-dev.cachly-brain) | Status bar, lessons view and ambient learning in the editor |
| [Cachly Brain for JetBrains](https://plugins.jetbrains.com/plugin/32059-cachly-brain) | The same Brain in IntelliJ IDEA, PyCharm, GoLand, WebStorm and Rider ([source](https://github.com/cachly-dev/cachly-intellij)) |
| [cachly-dev/cachly-action](https://github.com/cachly-dev/cachly-action) | GitHub Action: setup, PR risk scan, learning from merged PRs, weekly hygiene |

The VS Code extension shows the same Brain in the editor:

![The Lessons view inside the Cachly Brain VS Code extension, listing six stored lessons](https://cachly.dev/screenshots/vscode/shot3-lesson-card.png)

## More from the makers of cachly

- **[openben.dev](https://openben.dev)**: Ben, search reranking on ordinary CPU cores, without a GPU.
- **[opencachedb.dev](https://opencachedb.dev)**: openCacheDB, one engine for your event and usage data.

---

**Solve it once. From then on, your AI knows.**

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```
