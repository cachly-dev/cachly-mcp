# Skills For Real Engineering Teams — Powered by Living Memory

> Skills (`SKILL.md`) are your agent's static playbook. [cachly](https://cachly.dev) is its living project experience.

A skill says *how* to work. The Brain remembers *what happened here*: the fix that worked, the deploy that failed, the decision the team made. These skills connect the two.

## 30-second setup

**Skills in any agent** (via [skills.sh](https://skills.sh)):

```bash
npx skills@latest add cachly-dev/skills
```

Only one skill:

```bash
npx skills@latest add cachly-dev/skills --skill agent-token-diet
```

**Team memory and hooks** (sets up the MCP server, so the skills can reach the Brain):

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

**Claude Code plugin** (skills, hooks and MCP server together):

```bash
claude plugin marketplace add cachly-dev/skills
claude plugin install cachly-brain@cachly
```

## The skills

| Skill | Use it when |
|---|---|
| [`grill-with-brain`](skills/grill-with-brain/SKILL.md) | Before code: the agent asks about design and edge cases, knows the team's pitfalls and stores the agreed terms. |
| [`okf-knowledge-sync`](skills/okf-knowledge-sync/SKILL.md) | Lessons as an [Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/tree/main/okf) folder, out and back in. |
| [`cross-agent-handoff`](skills/cross-agent-handoff/SKILL.md) | A limit is near or you switch tools: the next agent picks up where you stopped. |
| [`cachly-debug-with-history`](skills/cachly-debug-with-history/SKILL.md) | An error appears: check earlier causes and fixes first. |
| [`cachly-first-ten-minutes`](skills/cachly-first-ten-minutes/SKILL.md) | New install: from empty Brain to the first lesson that comes back. |
| [`cachly-team-memory`](skills/cachly-team-memory/SKILL.md) | Share lessons, onboard a teammate, write a handoff. |
| [`agent-token-diet`](skills/agent-token-diet/SKILL.md) | Sessions run long and cost too much: one task per session, a 30-line Task-Pack, a 3-line log filter, a clean handoff. |
| [`cachly-postmortem`](cachly-postmortem/SKILL.md) | A bug is fixed: store cause, decisive fix and a prevention rule. |
| [`cachly-pr-review`](cachly-pr-review/SKILL.md) | Before a PR: recall and predict pitfalls for the changed files. |
| [`cachly-onboard`](cachly-onboard/SKILL.md) | New teammate or cold session: a 60-second briefing from the Brain. |
| [`cachly-deploy-guard`](cachly-deploy-guard/SKILL.md) | Before a deploy, migration or infra change: go/no-go check. |
| [`cachly-decision-log`](cachly-decision-log/SKILL.md) | A decision is made: record it ADR-style, including why not option B. |
| [`cachly-handoff`](cachly-handoff/SKILL.md) | Switching tools: a fixed `handoff:latest` note plus inbox message. |
| [`cachly-memory`](cachly-memory/SKILL.md) | Every task: brief and recall, work, save the lesson, close. Includes what not to save. |
| [`cachly-causal-debug`](cachly-causal-debug/SKILL.md) | An error or a risky change: `causal_trace` before any search or fix, `brain_predict` before a deploy or migration. |
| [`cachly-obsidian-vault`](skills/cachly-obsidian-vault/SKILL.md) | Read and link lessons in Obsidian. |

## Your agent

[Claude Code](#claude-code) · [Google Antigravity](#google-antigravity) · [Codex App](#codex-app) · [Codex CLI](#codex-cli) · [Cursor](#cursor) · [GitHub Copilot](#github-copilot) · [Gemini CLI](#gemini-cli) · [Windsurf](#windsurf) · [JetBrains IDEs](#jetbrains-ides) · [Devin CLI](#devin-cli) · [Factory Droid](#factory-droid) · [Grok Build CLI](#grok-build-cli) · [OpenCode](#opencode) · [Cline / Roo Code](#cline--roo-code) · [Obsidian](#obsidian) · [GitHub Actions](#github-actions)

Below, "skills" means `npx skills@latest add cachly-dev/skills`, which asks which agents to install into.

### Claude Code

`claude plugin marketplace add cachly-dev/skills`
`claude plugin install cachly-brain@cachly` (skills, hooks and MCP server)

### Google Antigravity

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `.agents/mcp_config.json`, hooks and rules.
Then add the skills.

### Codex App

Run the Codex CLI line below; the app reads the same Codex configuration.
Then add the skills.

### Codex CLI

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `.codex/config.toml` and hooks.
Trust the folder, confirm the hook once in `/hooks`, then add the skills.

### Cursor

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `.cursor/mcp.json` and hooks.
Restart Cursor, then add the skills.

### GitHub Copilot

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `.vscode/mcp.json` and Copilot hooks.
Then add the skills.

### Gemini CLI

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `.gemini/settings.json`.
Trust the folder, then add the skills.

### Windsurf

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `~/.codeium/windsurf/mcp_config.json`.
Restart Windsurf, then add the skills.

### JetBrains IDEs

Install [Cachly Brain](https://plugins.jetbrains.com/plugin/32059-cachly-brain) from the Marketplace.
Then add the skills for Junie or your terminal agent.

### Devin CLI

`devin mcp add cachly -- npx -y @cachly-dev/mcp-server@latest`
Then add the skills.

### Factory Droid

`droid mcp add cachly "npx -y @cachly-dev/mcp-server@latest"`
Then add the skills.

### Grok Build CLI

`npx -y @cachly-dev/mcp-server@latest autopilot` writes `.grok/config.toml` and hooks.
Then add the skills.

### OpenCode

One command writes `opencode.json` (MCP server) and `AGENTS.md` (the rules):

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

By hand, in `opencode.json` of your project or in `~/.config/opencode/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cachly": {
      "type": "local",
      "command": ["npx", "-y", "@cachly-dev/mcp-server@latest"],
      "enabled": true,
      "environment": {
        "CACHLY_BRAIN_INSTANCE_ID": "your-brain-id"
      }
    }
  }
}
```

Then add the skills. Team skills from your Brain go to `.opencode/skills/`:

```bash
npx -y @cachly-dev/mcp-server@latest skills sync --target opencode
```

### Cline / Roo Code

Cline: `npx -y @cachly-dev/mcp-server@latest autopilot`, then restart VS Code.
Roo Code: add `npx -y @cachly-dev/mcp-server@latest` as an MCP server in its settings. Then add the skills.

### Obsidian

Install the [cachly Obsidian plugin](https://community.obsidian.md/plugins/cachly) and enter API key and Brain ID.
The `cachly-obsidian-vault` skill explains the note format.

### GitHub Actions

Use [cachly-dev/cachly-action](https://github.com/cachly-dev/cachly-action).
It learns from merged pull requests and scans new ones for known risks.

## Keys

Without a key, the first use opens the browser once to sign in (the Free plan has one Brain). Keys are stored in `~/.cachly/credentials.json`, never in the project.

---

This repository is a generated copy. Changes are made in the cachly source and mirrored here.

## License

MIT ([LICENSE](LICENSE)) covers this repository: all eight skills, the hooks and the plugin manifests.
The cachly MCP server from npm (`@cachly-dev/mcp-server`) is a separate package under Apache-2.0.
