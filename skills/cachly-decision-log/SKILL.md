---
name: cachly-decision-log
license: MIT
description: Records an architecture or product decision in the cachly Brain in ADR style - context, decision, consequences and why the alternatives were rejected - with the date. Use when the team picks a technology, design or approach, or when the user says "we decided", "let's go with" or "log this decision".
---

# cachly: decision log

Decisions are cheap to forget and expensive to re-argue. Store the reasoning, especially the road not taken.

## Steps

1. **Check for earlier decisions.** `smart_recall(query="decision <topic>")`. If one exists and this changes it, you will supersede it (step 4).
2. **Collect the record.** Ask the user only for what is missing:
   - **Context**: the problem and constraints.
   - **Decision**: what was chosen, in one sentence.
   - **Why not Option B** (and C): one line per rejected option with the deciding reason.
   - **Consequences**: what gets easier, what gets harder, what to revisit and when.
   - **Date** and who decided.
3. **Store it.**
   ```
   learn_from_attempts(
     topic="decision:<area>-<keyword>",
     outcome="success",
     gilt_ab="<YYYY-MM-DD>",
     what_worked="DECISION: <choice>. WHY: <deciding reason>. NOT <option B>: <reason>. NOT <option C>: <reason>.",
     context="<problem and constraints>",
     tags=["decision","adr"]
   )
   ```
4. **Supersede, don't overwrite.** If this replaces an older decision, pass `ersetzt="<old topic>"` and `grund` explaining what changed.
5. **Optionally pin it:** `remember_context(key="decision:<area>-<keyword>", content="<one-line summary>", ttl=0)`.

## Checks

- Record the reasoning, not just the outcome.
- State the trade-offs honestly, including what you gave up.
- No customer names, secrets or private figures.

More: <https://cachly.dev/docs/skills-and-rules?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-decision-log>
