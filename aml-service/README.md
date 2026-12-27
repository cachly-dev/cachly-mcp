# cachly add/search service (AML memory-api-v1.1)

A small HTTP service in front of a cachly Brain. It speaks the Agent Memory
Leaderboard contract `memory-api-v1.1` and is the service the OmniMemEval
`cachly` adapter talks to. Storing and searching run through the same code as
the MCP server in this package: `learn_from_attempts` and `smart_recall` from
`src/handlers/brain.ts`.

| Route | Request | Response |
| --- | --- | --- |
| `GET /health` | | `{"status": "ok"}` (no key needed) |
| `POST /v1/memory/add` | `request_id`, `user_id`, `session_id`, `messages[]` (`role`, `content`, optional `timestamp` in Unix ms) | `success`, `request_id`; returns once every stored record is searchable |
| `POST /v1/memory/search` | `query`, `user_id`, `top_k` (1-1000) | `data[]` with `id` and `content` |
| `POST /v1/memory/delete` | `user_id` | `deleted`; an unknown user is not an error |

All `POST` routes need `Authorization: Bearer <AML_MEMORY_KEY>`.

## Behaviour

- Each `user_id` gets its own Valkey database. A search only reads that database.
- Project separation is off here (`CACHLY_PROJEKT_TRENNUNG=0`, set in `kern.mjs`). In an editor the MCP server
  hides lessons from another git project (since 0.14.85). This service has no projects, only users: when it
  was fed from one checkout and restarted from another, memories went missing without any message
  (found and fixed 27.12.2026, `projekt.test.mjs`).
- `add` groups the messages by timestamp, splits them into pieces of bounded length, stores each piece as one
  record with the session date in front, and waits until all vectors are written.
  A repeated add with the same `request_id` stores nothing new.
- `AML_STUECKE=nachricht` stores one record per message instead, with the role
  after the session date (`[session of 11 April 2023] User: ...`). A message
  longer than 1,500 characters is split the same way, and each part keeps the
  date and the role. The default `zeit` keeps the grouping above, so earlier
  runs stay reproducible. Why the switch exists: with `zeit`, a short user
  statement shares a record with a long assistant reply. On BEAM 100K
  event-ordering questions (14.11.2026), 12.8 % of our context text came from
  the user, against 30.4 % for a service that stores one record per message.
- `AML_STUECKE=nutzer` keeps the `zeit` records and also stores every user
  message as its own short record (`[session of 11 April 2023] User: ...`).
  A search drops such a record when the `zeit` record holding the same message
  is already among the results, so a sentence never comes back twice. Why: in
  7 of the 24 LongMemEval questions we lost to another service (16.11.2026),
  the missing evidence was a short user sentence buried in a long record.
  Unlike `nachricht`, the full records stay, so long assistant replies do not
  take their places.
- `AML_MARKE=uhrzeit` writes the time and a running number in front of each
  record (`[2023-05-26 01:08 · #273] ...`, UTC) instead of the day
  (`[session of 26 May 2023] ...`). The number counts records per user in the
  order `add` stored them; a user record shows the number of the record that
  holds its message. The default `tag` keeps the day only.
- The service reads every timestamp in UTC, whatever the time zone of the host.
  The session date and the dates written after relative words ("today
  (2023-04-11)", "yesterday (2023-04-10)") come from the same UTC day. Before
  14.11.2026 the relative words used the host's local time, so on a host ahead
  of UTC a session late in the UTC day got the next day after "today".
- `search` calls `smart_recall` with `limit = top_k`. cachly caps one search at
  20 records, so `top_k` above 20 returns at most 20. Each record comes back as
  full text. The records are the top `top_k` by ranking, returned oldest first:
  by session time, then by the order in which `add` stored them. The response
  says so with `"ordnung": "zeit"`; a client can tell its reader that later
  records describe the current state. `AML_ZEITORDNUNG=aus` returns ranking
  order instead. Measured 13.11.2026 on the same records: BEAM 100K 70.28 →
  73.04 (knowledge update 52.5 → 62.5), LoCoMo unchanged (+0.46 on 431 questions).
- When `CACHLY_JWT` is set, `smart_recall` also asks the API's cross-encoder
  reranker (`POST /api/v1/rerank`) to reorder the top 25 candidates. If it does
  not answer within `CACHLY_LESER_ZEITLIMIT_MS`, the order without it stands.
  `CACHLY_LESER=off` switches it off, for example for runs that should use
  public models only.
- `delete` empties the user's database and frees it for reuse.
- `AML_CORTEX=an` adds the `cortex-rs` v2 engine as a second channel (`cortex.mjs`).
  The service starts `cortex-rsd` on a private socket (`CORTEX_RSD_BIN`, default
  `cortex-rs/target/release/cortex-rsd`; or `AML_CORTEX_SOCKET` for a running one)
  with preference extraction on. Every `add` mirrors its records into a namespace of
  that `user_id` (same ids as the lessons; `caused_by` = previous record of the user).
  Every `search` asks cortex with `pref_channel` and `user_channel` and merges both
  lists by weighted reciprocal-rank fusion (`AML_CORTEX_GEWICHT`, default 0.5 for the
  cortex list). A record that cortex reports as superseded by a later contrary
  preference gives its place to the successor. If cortex fails or misses
  `AML_CORTEX_ZEIT_MS` (300), the search returns the `smart_recall` result alone.
  `delete` also drops the namespace. Off by default, so earlier runs stay
  reproducible.
- With `AML_CORTEX=an`, every cortex query also sets `latest_valid_auto`: when the
  question asks for the current state ("now", "currently", "still", "latest", ...),
  the newest version of the same subject takes the best place of its group, and
  the older versions stay in the list right behind it (`AML_CORTEX_AKTUELL=aus`
  switches this off).
- `AML_CORTEX_ENTHALTUNG` passes on the engine's calibrated abstention
  (`answer.confidence`, `answer.abstain`, `answer.abstain_threshold`; the engine
  derives them from signal support, the score gap and how many question terms
  the top record holds). `aus` (default) changes nothing. `melden` adds
  `abstain`, `confidence` and `abstain_threshold` to the search response. `leeren`
  also returns `data: []` when the engine abstains, so a reader says it does not
  know instead of answering from unrelated records (LongMemEval `_abs`, HaluMem).
  `AML_CORTEX_SCHWELLE` (0-1) sets the threshold; default is the engine's 0.25. If
  cortex fails or misses its time limit, the service never abstains. **Not
  measured end to end yet.** What each lever does was measured on retrieval only, with a
  dev/test split: `cortex-rs/realbench/results/omnimem-ablation.md`. The fused
  end-to-end effect on the OmniMemEval columns is **not** measured yet.

- `AML_ZEITLEISTE` puts a structured timeline in front of the hits (`zeitleiste.mjs`).
  `aus` (default) changes nothing. `auto` adds it only for order questions ("in what
  order", "which came first", BEAM `event_ordering`) and time questions ("how many days",
  "when did", "two weeks ago", LongMemEval `temporal-reasoning`); `immer` adds it every
  time. The timeline numbers the sessions of the hits (S1, S2, ...), gives the date and
  the gap in days to the previous session, and quotes the one sentence of each hit that
  best matches the question. Every quoted sentence is taken word for word from a hit.
  If `top_k` hits are already there, the lowest-ranked hit makes room, so the response
  never holds more than `top_k` entries. **Not measured end to end yet.**
- `AML_MEHRSCHRITT` searches in several steps for questions whose evidence spans
  sessions (`mehrschritt.mjs`). `aus` (default) runs one `smart_recall` as before.
  `zerlegen` also searches up to two sub-questions split at "and", "or", "vs" and commas,
  all at the same time, so the wait does not grow. `auto` does the same for multi-session
  questions ("how many", "in total", "both", ...) and then makes exactly one more hop: names
  and numbers from the best hits that are not in the question are added to it. The lists
  are merged by reciprocal-rank fusion, main list weight 1, the others 0.5.
  **Not measured end to end yet.**
- `AML_PROFIL=an` adds a standing-preference profile (`profil.mjs`, no LLM, no
  dependencies). Every `add` reads the **user** messages only and keeps standing
  preferences apart from one-off work: the request itself ("Could you translate
  this…"), questions without a life area, temporary states ("tonight") and
  background ("I'm originally from…") are not stored. Stored are explicit
  likes and dislikes, corrections ("actually I don't like X anymore",
  "prefer Y over X", "eigentlich mag ich kein X, lieber Y"), conditions
  ("I'm allergic to…"), implicit preferences (a first-person activity in a
  life area, also inside text the user sends for editing) and, weakest,
  questions about a life area. A later contrary statement about the same
  subject supersedes the earlier one. On a persona or recommendation question
  (`top_k` ≥ 3) the search appends one card (`id` `aml:profil`, last entry,
  counted in `top_k`) that quotes the matching preferences and tells the reader
  they override assumptions based on background, age, job, gender or
  nationality. Other questions get exactly the answer they got before. Off by
  default. Measured on retrieval only (`bench/omnimemeval/profil-messung.mjs`,
  PersonaMem v2 test split, 445 `anti_stereotypical_pref` questions): the card
  quotes the evidence in 26.1 % of cases, the 8 user sentences with the most
  word overlap in 11.5 %. **Not measured end to end yet.**

## Run it

Requirements: Node 22, Docker (for Valkey), and a cachly API for embeddings.
The API embeds with `bge-m3` (query and records) and `qwen3-embedding:0.6b`
(second record vector). Point `CACHLY_API_URL` at the hosted API `https://api.cachly.dev`
and set `CACHLY_JWT` to the API key of your cachly account.

```bash
docker run -d --name aml-valkey -p 127.0.0.1:6391:6379 valkey/valkey:8-alpine \
  valkey-server --databases 16384 --save '' --appendonly no
npm ci                         # package root: cachly-mcp, or sdk/mcp in the monorepo
export AML_MEMORY_KEY=...      # bearer key callers must send; keep it out of files
export CACHLY_API_URL=https://api.cachly.dev
export CACHLY_JWT=...          # API key of your cachly account
node_modules/.bin/tsx aml-service/dienst.mjs
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `AML_MEMORY_KEY` | required | Bearer key of the service. |
| `AML_PORT` / `AML_HOST` | `8780` / `127.0.0.1` | Where the service listens. |
| `AML_REDIS_URL` | `redis://127.0.0.1:6391` | Valkey with enough databases (one per `user_id`). |
| `AML_MAX_ADD` | `16` | Adds running at the same time; the rest wait in line. |
| `AML_ADD_ZEIT_MS` | `1500000` | Time limit of one add. |
| `AML_MAX_DB` | `16384` | Highest database number handed out. |
| `AML_ZEITORDNUNG` | `an` | `an`: search results oldest first, response carries `"ordnung": "zeit"`. `aus`: ranking order. |
| `AML_STUECKE` | `zeit` | `zeit`: messages with the same timestamp packed into records of up to 1,500 characters, no role. `nachricht`: one record per message, role in front. `nutzer`: `zeit` plus every user message as its own record, dropped from a search when its `zeit` record is already there. Any other value stops the service at start. |
| `AML_MARKE` | `tag` | `tag`: `[session of 26 May 2023]` in front of each record. `uhrzeit`: `[2023-05-26 01:08 · #273]`, UTC time and running number. Any other value stops the service at start. |
| `AML_CORTEX` | `aus` | `an`: second channel through `cortex-rsd` (see above). |
| `AML_CORTEX_GEWICHT` | `0.5` | Weight of the cortex list in the fusion (smart_recall = 1). |
| `AML_CORTEX_KETTE` | `0` | `chain_expand` for the best N cortex hits (dev: no gain, so off). |
| `AML_CORTEX_ZEIT_MS` | `300` | Time limit of one cortex search. |
| `AML_PROFIL` | `aus` | `an`: standing-preference profile and card on persona/recommendation questions (see above). |
| `CACHLY_EMBED_TIMEOUT_MS` | `30000` | Time limit of one embedding call; raise it on a slow CPU host. |
| `CACHLY_LESER` | on | `off` (or `0`, `false`) switches the reranker off. |
| `CACHLY_LESER_ZEITLIMIT_MS` | `2500` | Time limit of one reranker call (1 to 120000). |

`node aml-service/loeschen.mjs --ja` empties every database of the local
test Valkey on port 6391.

## Contract tests

```bash
node --test aml-service/vertrag.test.mjs
```

The suite starts Valkey (container `aml-valkey`), an embedding stub and the
service itself. It needs no network and no account.

```bash
node --test aml-service/stuecke.test.mjs
```

Checks the chunking modes, the time marker and the start checks of
`AML_STUECKE` and `AML_MARKE`. It needs neither Docker nor network.

```bash
node --test aml-service/nutzer.test.mjs
```

Runs the service with `AML_STUECKE=nutzer` and `AML_MARKE=uhrzeit` against
Valkey and the embedding stub: no sentence twice, a user record found on its
own, time and numbers in the marker, no duplicates on a repeated add.

```bash
node --test aml-service/projekt.test.mjs
```

Feeds the service from one git checkout and restarts it from another: every memory
must still be there. Needs Valkey on port 6391.

```bash
node --test aml-service/zeitleiste-mehrschritt.test.mjs
node --test aml-service/zeitleiste-dienst.test.mjs
node --test aml-service/profil.test.mjs          # profile rules, no Docker, no network
node --test aml-service/profil-dienst.test.mjs   # the service with AML_PROFIL=an against Valkey and the embedding stub
```

The first checks timeline and multi-step search without Valkey or network. The second
runs the service with `AML_ZEITLEISTE=auto` and `AML_MEHRSCHRITT=auto` against Valkey
and the embedding stub: the timeline comes first and in order, `top_k` holds, an ordinary
question gets no timeline, and a two-session question finds both sessions.

```bash
(cd ../../cortex-rs && cargo build --release -p cortex-engine)
node --test aml-service/cortex.test.mjs
```

The cortex channel: fusion and revision rules without a daemon, then the real
`cortex-rsd` (belief revision, preference channel across a word gap, isolation,
`drop_ns`, determinism, failure), then the service with `AML_CORTEX=an` against
Valkey and the embedding stub. Without the binary the last two parts are skipped.
