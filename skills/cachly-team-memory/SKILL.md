---
name: cachly-team-memory
license: MIT
description: Shares lessons between teammates through a shared cachly Brain with author names, onboards a new teammate from the team's existing lessons, and writes a handoff when a session ends with work unfinished. Use when the user mentions a team, a colleague, onboarding, sharing what was learned, or handing work to the next session.
---

# cachly: team memory

A team Brain is one Brain that several people use through the same `instance_id`. Every lesson in it carries the name of whoever learned it.

## Requirements

- Team Brains need the Team plan (15 EUR per seat and month, from 3 seats). The Free plan has one Brain for one person, and the Solo plan (9.90 EUR per month) is for one person. Plans: <https://cachly.dev/pricing?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-team-memory>
- Each teammate installs the cachly plugin and points `instance_id` at the shared Brain (plugin setting "Brain instance ID", or `CACHLY_BRAIN_INSTANCE_ID`).
- If a call fails because the plan does not include a team Brain, report the error text to the user and keep working with `learn_from_attempts`, which writes to the personal Brain.

## Share a lesson

Call `team_learn`. `author`, `topic`, `outcome` and `what_worked` are required.

```
team_learn(
  author="Maria",
  topic="deploy:api",
  outcome="success",
  what_worked="API NEEDS `npm run migrate` BEFORE RESTART, else the 500s start after 30 s.",
  severity="major",
  commands=["npm run migrate"]
)
```

Use the user's own name or handle for `author`. Ask once if it is unknown and reuse the answer. Lead `what_worked` with the decisive fact, as in `cachly-first-ten-minutes`.

## Find what the team knows

Call `team_recall`. Every parameter is optional:

- `topic`: a keyword to filter, such as `deploy`
- `author`: only lessons by one person
- `limit`: default 10

Each result shows author, age and severity. Use it to answer "who knows about X".

## Onboard a new teammate

1. `team_recall` with a high `limit` and no filter, then group the lessons by topic prefix (`deploy:`, `fix:`, `infra:`).
2. Present the `critical` and `major` lessons first, each with its author.
3. Offer to run `brain_from_git` on the repository if the Brain has few lessons.
4. Let the newcomer ask follow-ups with `smart_recall`.

## Hand over unfinished work

Before a session ends with work left, call `session_handoff` with:

- `completed_tasks` and `remaining_tasks`
- `files_changed`: each with `path` and `status` (`complete`, `partial` or `broken`)
- `instructions`: what the next session should do first, and what to avoid
- `blocked_on`: anything waiting on another person

The next `session_start` includes the handoff.

## Checks

- Never write another person's name as `author` unless they asked for it.
- Team lessons are visible to everyone with access to the Brain. Keep secrets and personal data out.
