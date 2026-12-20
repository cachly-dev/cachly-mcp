---
name: cachly-deploy-guard
license: MIT
description: Runs a go/no-go check against the cachly Brain before a production deploy, database migration or infrastructure change. Uses brain_predict for likely failures and causal_trace for known causes. Use before any deploy, migration, dependency upgrade or infra change, or when the user says "ship it", "deploy" or "run the migration".
---

# cachly: deploy guard

A gate, not a lecture. End with a clear GO, GO WITH CAUTION or NO-GO.

## Steps

1. **Describe the change** in one line: what, where (environment) and how (migration, rollout, config).
2. **Predict.** `brain_predict(context="<the one-line change and target environment>")`. Note each predicted failure risk.
3. **Trace known failures.** For each risk that names a symptom, call `causal_trace(problem="<symptom>")` to get the known cause and fix.
4. **Recall the runbook.** `smart_recall(query="deploy <service> checklist", context_files=[<deploy config files>])`.
5. **Check the facts** the lessons depend on: pending migrations, config or secret changes, rollback path, CI state of the commit.
6. **Decide and report:**
   - **GO**: no relevant risks, rollback path known.
   - **GO WITH CAUTION**: risks exist but have a known mitigation; list the mitigations to do first.
   - **NO-GO**: a known failure applies and is not mitigated, or there is no rollback path.
7. **Afterwards** record the outcome with `learn_from_attempts(topic="deploy:<service>", outcome="success"|"failure", ...)`.

## Checks

- Never deploy on the Brain's say-so alone; the user decides.
- A migration without a rollback plan is a NO-GO by default.
- Do not paste secrets or connection strings into lessons.

More: <https://cachly.dev/docs/skills-and-rules?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-deploy-guard>
