# cachly with Google Antigravity in one minute

You need Node 22.20 or newer for the `skills` tool. The MCP server itself runs on Node 20 or newer.

## 1. Connect the MCP server

In your project:

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

This signs you in through the browser and writes the MCP entry, the hooks and the rules in `AGENTS.md`.

**By hand instead:** add this to `~/.gemini/config/mcp_config.json` for all projects, or to `.agents/mcp_config.json` for one project:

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

On Windows use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "@cachly-dev/mcp-server@latest"]`.

With the `agy` command line:

```bash
agy mcp add cachly npx -y @cachly-dev/mcp-server@latest
```

The key is not part of this file. It is stored in `~/.cachly/credentials.json` after you sign in.

## 2. Install the skills

```bash
npx skills add cachly-dev/cachly-mcp --skill cachly-memory cachly-handoff cachly-causal-debug --agent antigravity -g
```

Leave out `-g` to install into the current project (`.agents/skills/`).

**By hand,** into the folder that other tools such as Codex read too:

```bash
git clone --depth 1 https://github.com/cachly-dev/cachly-mcp.git
mkdir -p ~/.agents/skills
cp -R cachly-mcp/skills/cachly-memory cachly-mcp/skills/cachly-handoff cachly-mcp/skills/cachly-causal-debug ~/.agents/skills/
```

| Path | Scope |
|---|---|
| `~/.agents/skills/` | all projects, shared with other tools |
| `~/.gemini/config/skills/` | all projects, Antigravity only; `npx skills ... -g` installs here, and it wins over `~/.agents/skills/` |
| `.agents/skills/` | one project |

## 3. Check it

Restart Antigravity, trust the workspace and ask:

> Call session_start, then smart_recall with "how do we deploy?".

An empty Brain answers that nothing is stored yet. That is a working connection.

## Without a local package

Use the remote server with an API key from <https://cachly.dev/setup-ai>:

```json
{
  "mcpServers": {
    "cachly": {
      "serverUrl": "https://mcp.cachly.dev/mcp",
      "headers": { "Authorization": "Bearer <key>" }
    }
  }
}
```

This file then contains your key. Put it only in `~/.gemini/config/mcp_config.json`, never in a project folder.

## If something does not work

- **No cachly tools:** check that the JSON is valid and that you trust the workspace, then restart Antigravity.
- **Sign-in did not open:** run `npx -y @cachly-dev/mcp-server@latest autopilot` in a terminal.
- **Anything else:** run `npx -y @cachly-dev/mcp-server@latest doctor`.

See also: [Codex and ChatGPT](openai-codex-chatgpt-connector.md) · [all skills](../skills/README.md) · [README](../README.md)
