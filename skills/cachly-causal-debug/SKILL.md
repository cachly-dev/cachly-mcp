---
name: cachly-causal-debug
license: MIT
description: Debugs systematically with the cachly Brain. Runs causal_trace on the exact error before any grep or fix, and brain_predict before any risky deploy or migration. Use when a test, build or service fails, when a bug comes back, or before a deploy, database migration, dependency upgrade or infrastructure change.
---

# cachly: causal debugging

Two rules:

1. **No grep and no fix before `causal_trace`.**
2. **No risky change before `brain_predict`.**

Both calls are read-only.

## Rule 1: an error appears

1. **Capture** the exact error text, the failing command and what changed last. Remove secrets from the text.
2. **Trace** before you search code or edit anything:
   `causal_trace(problem="<exact error text> <where it happens>")`
3. **Decide by the result:**
   - *Chain with a fix:* check that the named cause exists here (version, config, file). Only then apply the fix.
   - *Chain, but the cause does not apply:* say so and go on to step 4. Do not force the old fix.
   - *Empty:* call `smart_recall(query="<symptom in plain words>")` once, then go on to step 4.
4. **Investigate:** reproduce the error, write down one hypothesis, and test it with the smallest check that could prove it wrong. Change one thing at a time. After two failed hypotheses, trace again with what you know now.
5. **Verify:** run the command that failed in step 1. The bug is fixed when that command passes, not when the code looks right.
6. **Record** cause and fix:
   ```
   learn_from_attempts(
     topic="fix:api-db-auth",
     outcome="success",
     what_worked="RECREATE THE CONTAINER AFTER A SECRET ROTATION: docker compose up -d --force-recreate api",
     what_failed="docker compose restart api keeps the old environment",
     context="password authentication failed for user app, right after a deploy",
     severity="major"
   )
   ```
   If a recalled lesson was wrong, write to the same `topic` and add `grund`: one line on why it was wrong.

## Rule 2: before a risky change

Risky means: production deploy, database migration, major dependency upgrade, change to infrastructure, authentication or secrets, or anything without a quick way back.

1. **Predict:** `brain_predict(context="<what changes, where, and how>")`, for example `"add NOT NULL column to orders, production Postgres, rolling deploy"`.
2. **Trace** each predicted failure that names a symptom: `causal_trace(problem="<symptom>")`.
3. **Report to the user before acting:**
   - the predicted failures and the known fix for each
   - what you did to rule each one out
   - the way back (rollback command or backup)
4. **Wait for the user's go.** Without a way back, advise against the change.
5. **Record** the outcome with `learn_from_attempts` if it taught something new.

## Checks

- An empty prediction means "nothing known", not "safe".
- A recalled fix is a lead. Verify it against the current code.
- No secrets, connection strings or full logs in tool calls or lessons.
- If the cachly tools are missing or fail, say so and debug without them. Do not invent a trace.

Related: `cachly-deploy-guard` gives a full go/no-go report, `cachly-postmortem` writes up an incident.

More: <https://cachly.dev/docs/mcp?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-causal-debug>
