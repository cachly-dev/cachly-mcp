---
name: agent-token-diet
description: Cut token spend in Claude Code, Cursor, Codex and Antigravity with four rules. One task per session, a Task-Pack of 30 lines or less, a 3-line log filter, and a clean handoff between sessions. Use when a session runs long, the context fills with logs, or you start a new session and lose what the last one learned.
license: MIT
---

# agent-token-diet

Four rules. Each one removes a known source of wasted tokens. They work the same in Claude Code, Cursor, Codex and Antigravity.

## Rule 1: One task, one session

A long session re-reads its whole history on every turn. The longer it runs, the more each new message costs, and the cache bleed passes 400k tokens faster than most people expect.

Do this:

1. Finish the task or stop at a clear checkpoint.
2. Write down the state in three lines: what is done, what is open, the next command.
3. Start a fresh session for the next task. Do not continue a finished one.

Reset when any of these is true: the task is done, you switch topic, or you catch yourself scrolling up to find something.

## Rule 2: The Task-Pack, 30 lines or less

Give the agent a small written pack instead of a long chat. A pack has these parts:

```
TASK:        one sentence, what changes
WIRKUNG:     what the user sees after this (one sentence, no jargon)
LESEBEREICH: exact files and line ranges to read
             src/billing/invoice.ts:40-95
             src/billing/invoice.test.ts:1-30
GEGENPROBE:  the test that must FAIL first, then pass
GATE:        one command, deterministic, under 2 s
```

Rules for the pack:

- `LESEBEREICH` lists line ranges. The agent reads those lines, not the whole repo.
- `GEGENPROBE` is red first. Run the test before the change and see it fail. A test that never failed proves nothing.
- `GATE` is one command that runs in under 2 seconds and gives the same answer every time. No network, no sleeping, no random data.
- The whole pack fits in 30 lines. If it does not, the task is two tasks.

## Rule 3: The 3-line log filter

Never paste a build log or a grep result into the context unfiltered. A 50,000 line log costs more than the fix.

Always cut the output to three lines before the agent sees it:

```
npm run build 2>&1 | grep -E "error|Error|FAIL" | head -3
```

Pattern: filter for the failure word, then `head -3`. If the answer is not in three lines, refine the filter. Do not raise the number.

## Rule 4: A clean handoff

When the work must continue in another session or another agent, do not retell it. Hand it over in a form the next agent can load.

With cachly the handoff is two commands:

- `session_handoff` saves what you did, what is open and which files matter. The next session in any agent reads it at start.
- `npx -y @cachly-dev/mcp-server@latest skills sync` writes your approved team skills into the repo as `SKILL.md` files (`.claude/skills/`, or `--target agents` for `.agents/skills/`). Every agent that opens the repo has them.

You can use the first three rules with no tools at all. The fourth rule pays off once you work across several sessions or several agents.

## Checklist before you press enter

- [ ] This session has one task.
- [ ] The pack is 30 lines or less and has line ranges.
- [ ] The Gegenprobe was seen red.
- [ ] No log longer than 3 lines enters the context.
- [ ] The state is saved before the session ends.
