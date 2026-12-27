/**
 * Curated starter corpus — universal, high-value engineering lessons.
 *
 * Loaded on demand via `brain_seed_starter` (or offered in the empty-brain
 * session_start welcome). The goal is to drop **time-to-first-recall** below
 * two minutes: a brand-new Brain (fresh repo, shallow clone, no fix-commits in
 * git history) would otherwise return nothing on the user's first query.
 *
 * Every lesson here is:
 *   - stack-agnostic or broadly applicable (no project-specific paths)
 *   - a real, common failure mode with a proven fix
 *   - free of secrets / PII
 *   - tagged `source: 'starter'` so it can be identified, filtered, or removed
 *
 * These ship inside the package — no network call needed to seed.
 */

export interface StarterLesson {
  topic: string;
  outcome: 'success';
  what_worked: string;
  what_failed: string;
  ctx: string;
  tags: string[];
  confidence: number;
}

/** Eine Starter-Lektion; die Feldnamen stehen hier einmal statt sechzehnmal (das Hook-Buendel traegt die Liste mit). */
const starter = (topic: string, what_worked: string, what_failed: string, ctx: string, tags: string[], confidence: number): StarterLesson =>
  ({ topic, outcome: 'success', what_worked, what_failed, ctx, tags, confidence });

export const STARTER_CORPUS: StarterLesson[] = [
  starter(
    'docker:layer-cache',
    'Copy package manifests (package.json/lock, go.mod, requirements.txt) and install deps BEFORE copying the rest of the source. Dependency layers then stay cached across code-only changes.',
    'Build re-downloads all dependencies on every code change because `COPY . .` came before the install step, busting the cache.',
    'Slow Docker builds in CI — every commit reinstalls dependencies even when only app code changed.',
    ['docker', 'ci', 'build', 'cache', 'performance'], 0.9,
  ),
  starter(
    'git:force-push-safety',
    'Use `git push --force-with-lease` instead of `--force`. It refuses to overwrite if the remote moved since your last fetch, protecting teammates\' commits.',
    'A plain `git push --force` silently clobbered a colleague\'s commits that had landed after the last local fetch.',
    'Rebasing a shared feature branch and force-pushing the result.',
    ['git', 'rebase', 'collaboration', 'safety'], 0.92,
  ),
  starter(
    'ci:flaky-tests-timing',
    'Pin time and randomness: use fake/frozen timers (e.g. vi.useFakeTimers, freezegun) and a fixed RNG seed. Replace arbitrary sleeps with explicit awaits on a condition.',
    'Tests passed locally but failed ~10% of the time in CI due to real wall-clock timing and unseeded random data.',
    'Intermittent CI failures that disappear on re-run — classic flaky test.',
    ['ci', 'testing', 'flaky', 'timers', 'determinism'], 0.85,
  ),
  starter(
    'node:esm-cjs-interop',
    'Set `"type": "module"` in package.json for ESM, use explicit `.js` extensions in relative imports, and `import { createRequire }` if you must load a CJS-only module.',
    '"ReferenceError: exports is not defined" / "Cannot use import statement outside a module" after mixing ESM and CommonJS.',
    'Migrating a Node project to ES modules or adding an ESM-only dependency.',
    ['node', 'esm', 'commonjs', 'modules', 'typescript'], 0.85,
  ),
  starter(
    'jwt:clock-skew',
    'Allow a small leeway (30–60s) when validating `exp`/`nbf` claims, and keep server clocks synced with NTP. Most JWT libraries accept a `clockTolerance` option.',
    'Valid tokens were rejected as expired because the auth server and API server clocks differed by a few seconds.',
    'Intermittent 401s right around token expiry across multiple services.',
    ['jwt', 'auth', 'clock', 'security', 'tokens'], 0.88,
  ),
  starter(
    'postgres:migration-lock',
    'Set a short `lock_timeout` before DDL and add indexes with `CREATE INDEX CONCURRENTLY`. This avoids a migration blocking on a long-held table lock and stalling the whole deploy.',
    'A migration hung indefinitely waiting for an ACCESS EXCLUSIVE lock while a long-running query held the table, blocking the deploy.',
    'Production deploy froze during a schema migration under live traffic.',
    ['postgres', 'database', 'migration', 'deploy', 'locking'], 0.87,
  ),
  starter(
    'redis:eviction-policy',
    'Set `maxmemory` and an explicit `maxmemory-policy` (e.g. `allkeys-lru` for a cache, `noeviction` for a datastore). Always set TTLs on cache keys.',
    'Redis silently evicted keys (or OOM-errored on writes) because no maxmemory policy was configured and keys never expired.',
    'Cache hit-rate cratered / writes started failing as Redis filled up.',
    ['redis', 'cache', 'memory', 'eviction', 'ttl'], 0.86,
  ),
  starter(
    'k8s:oom-limits',
    'Set both memory `requests` and `limits` on every container. For JVM/Node, also cap the runtime heap below the container limit so the GC reclaims before the kernel OOM-kills.',
    'Pods were OOMKilled (exit 137) and restarted in a loop because no memory limit was set and the node was overcommitted.',
    'Pod restarting repeatedly with OOMKilled status in kubectl describe.',
    ['kubernetes', 'oom', 'memory', 'limits', 'infra'], 0.85,
  ),
  starter(
    'cors:preflight',
    'Handle the OPTIONS preflight explicitly and return the right Access-Control-Allow-{Origin,Methods,Headers}. For credentialed requests, echo a specific origin (never `*`) and set Allow-Credentials: true.',
    'Browser blocked requests with "No \'Access-Control-Allow-Origin\' header" — the server never answered the preflight OPTIONS request.',
    'Frontend on a different origin gets CORS errors only in the browser (curl works fine).',
    ['cors', 'http', 'api', 'browser', 'preflight'], 0.84,
  ),
  starter(
    'env:dotenv-precedence',
    'Know the precedence: real environment variables (and Docker `-e`/compose `environment`) override a `.env` file. Most loaders will NOT overwrite an already-set var. Audit with a startup log of effective config.',
    'A value in `.env` was silently ignored in the container because an environment variable of the same name was already set by Docker.',
    'Config works locally but the container picks up the wrong value.',
    ['env', 'dotenv', 'docker', 'config'], 0.83,
  ),
  starter(
    'async:unhandled-rejection',
    'Await or `.catch()` every promise. Add a process-level `unhandledRejection` handler that logs and exits non-zero, so a dropped rejection is loud, not silent.',
    'A fire-and-forget promise rejected, the error vanished, and the process kept running in a broken state with no log.',
    'Mysterious missing data / silent failures with no stack trace in a Node service.',
    ['async', 'node', 'promises', 'error-handling'], 0.84,
  ),
  starter(
    'sql:n-plus-one',
    'Eager-load related rows in one query (JOIN or the ORM\'s include/preload/select_related) instead of looping and querying per row. Verify with query logging or an APM trace.',
    'An endpoint issued one query per item in a list (N+1), making latency scale linearly with result count.',
    'List endpoint gets slow as data grows; DB shows a flood of near-identical small queries.',
    ['sql', 'database', 'orm', 'performance', 'n+1'], 0.86,
  ),
  starter(
    'http:retry-idempotency',
    'Only auto-retry idempotent requests (GET/PUT/DELETE) or POSTs guarded by an idempotency key. Use exponential backoff with jitter and a cap on attempts.',
    'A retried POST created duplicate records because the first request actually succeeded but the response was lost.',
    'Duplicate charges / duplicate rows after adding naive retry logic to an HTTP client.',
    ['http', 'retry', 'idempotency', 'reliability', 'backoff'], 0.85,
  ),
  starter(
    'cache:stampede',
    'Prevent thundering-herd recomputation on cache expiry with a short lock (single-flight) or early-recompute-with-jitter so only one request rebuilds the value while others serve the stale one.',
    'When a hot cache key expired, hundreds of concurrent requests all missed and hammered the database simultaneously.',
    'Periodic DB load spikes that line up exactly with cache TTL expiry.',
    ['cache', 'stampede', 'performance', 'concurrency', 'redis'], 0.83,
  ),
  starter(
    'security:no-secrets-in-logs',
    'Redact tokens, passwords, and full auth headers before logging. Log a token\'s prefix + length, never the value. Add a log scrubber/filter so it cannot regress.',
    'A bearer token was written to application logs and ended up in the log aggregator, where it was searchable by anyone with log access.',
    'Security review found credentials in centralized logs.',
    ['security', 'logging', 'secrets', 'pii', 'compliance'], 0.9,
  ),
  starter(
    'tls:cert-expiry',
    'Automate renewal (ACME/cert-manager) and alert at least 14 days before expiry. Monitor the leaf AND intermediate chain — clients fail if the chain is incomplete even when the leaf is valid.',
    'A production outage hit when a TLS certificate silently expired over a weekend with no alerting in place.',
    'Sudden "certificate has expired" errors from clients; site unreachable over HTTPS.',
    ['tls', 'ssl', 'certificates', 'monitoring', 'infra'], 0.88,
  ),
];

/** Stable count for changelog / docs. */
export const STARTER_CORPUS_SIZE = STARTER_CORPUS.length;

import {
  STARTER_STACK_NAMES,
  STARTER_STACKS,
  type StarterStackName,
} from './starter-stacks.js';

export { STARTER_STACK_NAMES, STARTER_STACKS, type StarterStackName };

/**
 * Returns the universal starter corpus (default) or a stack-specific curated
 * Open-Source Starter Brain (20 permissive-licensed PR lessons per stack).
 * Returns `null` if an unknown stack name is explicitly requested.
 */
export function getStarterCorpus(stack?: string): readonly StarterLesson[] | null {
  if (!stack || stack.trim() === '' || stack.trim().toLowerCase() === 'universal') {
    return STARTER_CORPUS;
  }
  const key = stack.trim().toLowerCase() as StarterStackName;
  if (key in STARTER_STACKS) {
    return STARTER_STACKS[key];
  }
  return null;
}
