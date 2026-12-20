---
name: cachly-pr-review
license: MIT
description: Checks a change against the cachly Brain before a pull request is opened or reviewed, and warns about known team pitfalls for the files touched. Use before creating a PR, when reviewing one, or when the user says "review this", "ready for PR" or "anything I should watch out for here".
---

# cachly: PR review with team memory

A reviewer who remembers every past incident. Run it on the diff, not on the whole repo.

## Steps

1. **List the changed files.** Use `git diff --name-only origin/main...HEAD` (or the PR's file list when reviewing someone else's PR).
2. **Recall per area.** For each group of files (one call per area, not per file):
   ```
   smart_recall(query="pitfalls and past bugs for <area, what the change does>", context_files=[<files in that area>], limit=8)
   ```
3. **Predict risks.** Call `brain_predict(context="<one-line summary of the change> touching <files>")` and read the predicted failure patterns.
4. **Compare with the diff.** For each recalled lesson or prediction, check whether the diff repeats the mistake. Only report matches you can point to in the diff.
5. **Report** in this shape:
   - **Blockers**: a known pitfall is repeated. Name the lesson topic and the diff line.
   - **Warnings**: risky but not clearly wrong.
   - **Clear**: areas where the Brain knows nothing relevant. Say so; do not invent concerns.
6. **Store new findings.** If the review exposes a new pitfall, save it with `learn_from_attempts` (topic `review:<area>-<keyword>`).

## Checks

- A recalled lesson is a lead. Confirm it against the current code before calling it a blocker.
- Do not post to the PR on your own; give the findings to the user.
- Keep the report short: blockers first.

More: <https://cachly.dev/docs/skills-and-rules?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-pr-review>
