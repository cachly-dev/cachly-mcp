---
name: grill-with-brain
license: MIT
description: Interviews the user about architecture and edge cases before any code is written, using the team's known pitfalls from the cachly Brain, and stores the agreed vocabulary and decisions in the Brain. Use when the user says "grill me", asks to plan or design a feature, starts a change that touches several parts of a system, or when terms are unclear or used in two ways.
---

# cachly: grill with brain

One interview, before the first line of code. The answers go into the team Brain, so every repository and every AI editor reads the same words and decisions. No local `GLOSSARY.md` that goes stale.

## Steps

1. **Load what the team knows.** Call `smart_recall` with one line about the task, and `brain_predict` with the same line as `context`. Note known pitfalls and earlier decisions.
2. **Load the vocabulary.** Call `recall_context` with `key` `glossary:<domain>` (for example `glossary:billing`). A missing key means there is no agreed vocabulary yet.
3. **Ask, one question at a time.** Start with the question whose answer changes the design most. Offer your recommended answer with each question. Skip what the code or the Brain already answers; say what you found instead. Cover:
   - the terms: does one word mean two things?
   - the boundaries: what is out of scope?
   - the failure cases: retries, concurrency, partial writes, empty input, permissions
   - every known pitfall from step 1: how does this design avoid it?
4. **Stop** when the next answer would not change the design. Summarize the decisions in a short list and ask the user to confirm it.
5. **Store what was agreed.**
   - Vocabulary: `remember_context(key="glossary:<domain>", content="<term>: <one sentence>")`. Read the old entry first and send the merged list, because the call replaces the value.
   - Each real decision: `learn_from_attempts(topic="decision:<name>", outcome="success", what_worked="<THE DECISION in the first 100 characters> Why: ...", what_failed="<options rejected and why>")`. If the topic exists, pass `grund`.
6. **Only then write code.**

## Example

Task: "Add team invitations."

- `smart_recall("team invitations")` returns a lesson: the mail link expired before users opened it.
- First question: "Is an invited address a *member* or a *pending invite* until they accept? I recommend a pending invite with no access."
- Second question: "Links expired too early once. How long should this one live? I recommend 7 days."

## Checks

- Never more than one question per message.
- No secrets or personal data in the glossary or in decisions.
- If the user wants to skip the interview, state the two riskiest assumptions and continue.
