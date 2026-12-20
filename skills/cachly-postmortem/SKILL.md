---
name: cachly-postmortem
license: MIT
description: Writes a short postmortem into the cachly Brain after a bug or incident is fixed - root cause, the decisive fix and a prevention rule - so the team never debugs it twice. Use right after a fix is verified, when the user says "that's fixed", "write a postmortem" or "so this doesn't happen again".
---

# cachly: postmortem

One fixed bug, one lesson. Capture it while the details are fresh.

## Steps

1. **Check for an existing lesson.** Call `smart_recall(query="<symptom in plain words>", context_files=[<files you changed>])`. If a lesson on the same topic exists, you will update it (step 3), not duplicate it.
2. **Write down four facts** from what just happened, not from memory of similar bugs:
   - **Symptom**: what a colleague would search for, before knowing the cause.
   - **Root cause**: the one underlying reason, in a sentence.
   - **Decisive fix**: the change or command that solved it.
   - **Prevention rule**: a check, test or habit that stops it recurring.
3. **Store it.**
   ```
   learn_from_attempts(
     topic="fix:<area>-<keyword>",
     outcome="success",
     context="<symptom + exact error text>",
     what_worked="<decisive fix first, then root cause>. RULE: <prevention rule>",
     what_failed="<what was tried and did not work>",
     severity="critical" | "major" | "minor",
     file_paths=[...], commands=[...], tags=[...]
   )
   ```
   If the topic already exists, add `grund` (one line: why the old version was wrong).
4. **Mark long-lived rules.** If the prevention rule applies to every future change, say so in `what_worked` and tag it `rule`.
5. **Confirm** to the user in two lines: the topic slug and the prevention rule.

## Example

`learn_from_attempts(topic="fix:api-pagination-offset", outcome="success", context="list endpoint returns duplicate rows on page 2", what_worked="ORDER BY created_at, id - ordering by created_at alone is not stable. RULE: every paginated query needs a unique tie-breaker column.", severity="major", tags=["sql","rule"])`

## Checks

- Lead with the decisive fact; keep it under a few lines.
- Never store secrets, tokens, customer names or full log dumps.
- Record failures too (`outcome="failure"`) when a fix did not work: that is also knowledge.

More: <https://cachly.dev/docs/skills-and-rules?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-postmortem>
