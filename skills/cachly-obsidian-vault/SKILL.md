---
name: cachly-obsidian-vault
license: MIT
description: Keeps a team's cachly lessons as Markdown notes in an Obsidian vault with the cachly Obsidian plugin, and explains the note format and the one-way sync. Use when the user wants to read, search or link cachly lessons in Obsidian, or asks how lessons appear in a vault.
---

# cachly: lessons in an Obsidian vault

The cachly Obsidian plugin copies the lessons of one Brain into a vault as notes. The sync goes one way, from cachly into the vault.

Plugin page: <https://community.obsidian.md/plugins/cachly>

## Set up

1. In Obsidian, install the plugin "cachly" from Community plugins and open its settings.
2. Enter the **API key** and the **Brain ID** (the Brain's `instance_id`). Leave the base URL at `https://api.cachly.dev`.
3. Run the command **cachly: Sync lessons**, or use the ribbon icon. Optional: automatic sync every 15 or 60 minutes.

If the user does not have a key or a Brain ID, point them to the dashboard. Do not ask them to paste the key into the chat.

## What the vault looks like

See `sample-vault/` in this skill folder. Summary:

- one note per lesson in `cachly/`
- front matter fields: `cachly_id`, `topic`, `outcome`, `severity`, `tags`, `date`
- body: what worked, what failed, commands, files
- `cachly/README.md`: overview of all lessons by category
- `cachly/_archiv/`: lessons that no longer exist in cachly; nothing is deleted

## Rules to keep

- **Edit lessons in cachly, not in the vault.** The next sync overwrites lesson notes. To add your own thoughts, write a note outside `cachly/` and link to the lesson with a wiki link.
- Notes without `cachly_id` in the target folder are never touched.
- The API key is stored in plain text in `.obsidian/plugins/cachly/data.json`. Keep `.obsidian/` out of public repositories and shared sync folders.

## Working with the notes

- To save a new lesson, use `learn_from_attempts` (or `team_learn` for a team Brain). It appears in the vault at the next sync.
- To find lessons in the vault, search by `topic:` in the front matter or by tag.
- For a team Brain, every teammate can sync the same Brain into their own vault. Team Brains need the Team plan: <https://cachly.dev/pricing?utm_source=claude-skill&utm_medium=plugin&utm_campaign=cachly-obsidian-vault>
