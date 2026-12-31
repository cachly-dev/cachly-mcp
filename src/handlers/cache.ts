import { pfadTeil } from '../api-pfad.js';
import { randomUUID } from 'node:crypto';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { readdir, stat, readFile } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import type { Redis } from 'ioredis';
import type { Instance } from './brain.js';
import { computeEmbedding, hasEmbedProvider, embedProviderHint } from '../embeddings.js';
import { einbettTakt } from '../einbett-takt.js';
import { detectNamespace } from '../namespace.js';
import { simpleHash } from '../confidence.js';
import { scanKeys } from '../utils.js';
import { cachlyUrl } from '../cachly-url.js';
import { indexSperre, istGeheimnisDatei } from '../index-ordner.js';
import { schwaerze } from '../geheimnis-filter.js';
import { zurueckgehaltenZeileAusRohwerten } from '../schreibtor.js';

interface SemanticSearchResponse {
  found: boolean; id?: string; similarity?: number; prompt?: string;
}

type GetConnection = (instanceId: string) => Promise<Redis>;
type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const CACHE_TOOL_NAMES = new Set([
  'cache_get', 'cache_set', 'cache_delete', 'cache_exists', 'cache_ttl', 'cache_keys',
  'cache_stats', 'semantic_search', 'detect_namespace', 'cache_warmup', 'index_project',
  'cache_mset', 'cache_mget', 'cache_lock_acquire', 'cache_lock_release',
  'cache_stream_set', 'cache_stream_get', 'cache_org_stats', 'set_cost_per_call',
]);

/**
 * Lektionen schreibt nur learn_from_attempts, und markierte Lektionen erreichen kein Modell. Die freien
 * Cache-Werkzeuge waren ein Weg an beidem vorbei (Audit 12/2026): cache_set legte eine ungepruefte
 * "kritische Regel" ins Briefing, cache_get las eine zurueckgehaltene Lektion im Wortlaut.
 */
const LEKTION = /^cachly:(?:lessons?|global:lesson):/;

function gesperrteLektionen(schluessel: readonly string[]): string | null {
  const treffer = schluessel.filter((k) => LEKTION.test(String(k)));
  return treffer.length === 0 ? null
    : `⚠️ Not written: ${treffer.map((k) => `\`${k}\``).join(', ')} belongs to the Brain. Use \`learn_from_attempts\` to store a lesson.`;
}

function lesbarerWert(key: string, value: string): string {
  return LEKTION.test(key) ? zurueckgehaltenZeileAusRohwerten([value]) || value : value;
}

export async function handleCacheTool(
  name: string,
  args: Record<string, unknown>,
  getConnection: GetConnection,
  apiFetch: ApiFetch,
): Promise<string | null> {
  switch (name) {
    case 'cache_get': {
      const { instance_id, key, org_id } = args as { instance_id: string; key: string; org_id?: string };
      const redis = await getConnection(instance_id);
      let value = await redis.get(key);
      let source = 'direct';
      if (value === null && org_id) {
        const orgKey = `org:${org_id}:sem:${key}`;
        value = await redis.get(orgKey);
        if (value !== null) source = `org:${org_id}:sem`;
      }
      if (value === null) return `Key \`${key}\` → **not found** (null)`;
      value = lesbarerWert(key, value);
      let pretty = value;
      try {
        pretty = JSON.stringify(JSON.parse(value), null, 2);
      } catch {
        // not JSON — return raw
      }
      const sourceNote = source !== 'direct' ? ` _(from shared org namespace \`${source}\`)_` : '';
      return `Key \`${key}\`:${sourceNote}\n\`\`\`\n${pretty}\n\`\`\``;
    }

    case 'cache_set': {
      const { instance_id, key, value, ttl, org_id } = args as {
        instance_id: string;
        key: string;
        value: string;
        ttl?: number;
        org_id?: string;
      };
      const gesperrt = gesperrteLektionen([key]);
      if (gesperrt) return gesperrt;
      const redis = await getConnection(instance_id);
      if (ttl && ttl > 0) {
        await redis.set(key, value, 'EX', ttl);
        if (org_id) {
          await redis.set(`org:${org_id}:sem:${key}`, value, 'EX', ttl);
        }
        return `✅ Set \`${key}\` (TTL: ${ttl}s)${org_id ? ` + shared to \`org:${org_id}:sem\`` : ''}`;
      }
      await redis.set(key, value);
      if (org_id) {
        await redis.set(`org:${org_id}:sem:${key}`, value);
      }
      return `✅ Set \`${key}\` (no expiry)${org_id ? ` + shared to \`org:${org_id}:sem\`` : ''}`;
    }

    case 'cache_delete': {
      const { instance_id, keys } = args as { instance_id: string; keys: string[] };
      const redis = await getConnection(instance_id);
      const deleted = await redis.del(...keys);
      return `✅ Deleted **${deleted}** of ${keys.length} key(s): ${keys.map((k) => `\`${k}\``).join(', ')}`;
    }

    case 'cache_exists': {
      const { instance_id, keys } = args as { instance_id: string; keys: string[] };
      const redis = await getConnection(instance_id);
      const count = await redis.exists(...keys);
      return `**${count}** of ${keys.length} key(s) exist in cache.`;
    }

    case 'cache_ttl': {
      const { instance_id, key } = args as { instance_id: string; key: string };
      const redis = await getConnection(instance_id);
      const ttl = await redis.ttl(key);
      if (ttl === -2) return `Key \`${key}\` → **does not exist**`;
      if (ttl === -1) return `Key \`${key}\` → **no expiry** (persists forever)`;
      const mins = Math.floor(ttl / 60);
      const secs = ttl % 60;
      return `Key \`${key}\` → TTL: **${ttl}s** (${mins}m ${secs}s remaining)`;
    }

    case 'cache_keys': {
      const { instance_id, pattern = '*', count = 50 } = args as {
        instance_id: string;
        pattern?: string;
        count?: number;
      };
      const limit = Math.min(count, 500);
      const redis = await getConnection(instance_id);
      const keys: string[] = [];
      const stream = redis.scanStream({ match: pattern, count: 100 });
      await new Promise<void>((resolve, reject) => {
        stream.on('data', (batch: string[]) => {
          keys.push(...batch);
          if (keys.length >= limit) {
            stream.destroy();
            resolve();
          }
        });
        stream.on('end', resolve);
        stream.on('error', reject);
      });
      const result = keys.slice(0, limit);
      if (result.length === 0) return `No keys found matching pattern \`${pattern}\`.`;
      return [
        `Found **${result.length}** key(s) matching \`${pattern}\`:`,
        ...result.map((k) => `  • \`${k}\``),
        result.length === limit ? `\n_(showing first ${limit} — narrow pattern to see more)_` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }

    case 'cache_stats': {
      const { instance_id } = args as { instance_id: string };
      const redis = await getConnection(instance_id);

      const [infoAll, infoStats, infoKeyspace] = await Promise.all([
        redis.info('memory'),
        redis.info('stats'),
        redis.info('keyspace'),
      ]);

      const parse = (section: string, field: string): string =>
        section.match(new RegExp(`${field}:([^\r\n]+)`))?.[1]?.trim() ?? 'n/a';

      const usedMem = parse(infoAll, 'used_memory_human');
      const peakMem = parse(infoAll, 'used_memory_peak_human');
      const hits = parse(infoStats, 'keyspace_hits');
      const misses = parse(infoStats, 'keyspace_misses');
      const opsPerSec = parse(infoStats, 'instantaneous_ops_per_sec');
      const connectedClients = (await redis.info('clients')).match(/connected_clients:(\d+)/)?.[1] ?? 'n/a';

      const hitsN = parseInt(hits) || 0;
      const missesN = parseInt(misses) || 0;
      const total = hitsN + missesN;
      const hitRate = total > 0 ? ((hitsN / total) * 100).toFixed(1) : 'n/a';

      const keyspaceLines = infoKeyspace
        .split('\n')
        .filter((l: string) => l.startsWith('db'))
        .map((l: string) => `  ${l.trim()}`);

      const lines = [
        `📊 **Cache Stats for instance \`${instance_id}\`:**`,
        ``,
        `  💾 Memory used:   ${usedMem} (peak: ${peakMem})`,
        `  ⚡ Ops/sec:       ${opsPerSec}`,
        `  🎯 Hit rate:      ${hitRate}% (${hits} hits / ${misses} misses)`,
        `  🔗 Clients:       ${connectedClients}`,
        ``,
        keyspaceLines.length > 0
          ? `  🗂️ Keyspace:\n${keyspaceLines.join('\n')}`
          : `  🗂️ Keyspace: (empty)`,
      ];

      try {
        const inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);
        if (inst.vector_token) {
          const vectorBase = process.env.CACHLY_VECTOR_URL ?? 'https://api.cachly.dev';
          const statsRes = await fetch(`${vectorBase}/v1/sem/${inst.vector_token}/stats`, {
            signal: AbortSignal.timeout(5000),
          });
          if (statsRes.ok) {
            const data = await statsRes.json() as {
              total_entries?: number;
              total_hits?: number;
              savings?: {
                estimated_total_saved_usd?: number;
                estimated_monthly_saved_usd?: number;
                avg_cost_per_call_usd?: number;
                hits_last_24h?: number;
                hits_last_7d?: number;
                hits_prev_7d?: number;
                week_over_week_pct?: number;
              };
              top_hits?: Array<{ prompt: string; hit_count: number }>;
            };

            const fmtInt = (n: number | undefined): string =>
              n !== undefined ? n.toLocaleString('en-US') : 'n/a';

            const totalHits = data.total_hits ?? 0;
            const totalEntries = data.total_entries ?? 0;

            if (totalHits === 0 && totalEntries === 0) {
              lines.push(
                ``,
                `**Cache usage:**`,
                `  📭 No cache hits yet — you're just getting started.`,
                ``,
                `  🚀 Next: route LLM calls through cachly to start accumulating hits.`,
                `     Docs: ${cachlyUrl('/docs/semantic', 'cache-stats')}`,
              );
            } else {
              const wow = data.savings?.week_over_week_pct;
              const wowLine = wow !== undefined
                ? `  ${wow >= 0 ? '📈' : '📉'} 7d trend:          ${wow >= 0 ? '+' : ''}${wow.toFixed(1)}% vs prev week`
                : '';
              lines.push(
                ``,
                `**Cache usage:**`,
                `  📦 Semantic entries:  ${fmtInt(data.total_entries)}`,
                `  🎯 Total cache hits:  ${fmtInt(data.total_hits)}`,
                `  ⏱️ Hits last 24h:     ${fmtInt(data.savings?.hits_last_24h)}`,
                `  📅 Hits last 7d:      ${fmtInt(data.savings?.hits_last_7d)}`,
                ...(wowLine ? [wowLine] : []),
              );
            }

            if (data.top_hits && data.top_hits.length > 0) {
              lines.push(``, `🔝 Top cached prompts:`);
              const topN = data.top_hits.slice(0, 3);
              topN.forEach((hit, i) => {
                const truncated = hit.prompt.length > 50 ? `${hit.prompt.slice(0, 50)}…` : hit.prompt;
                lines.push(`  ${i + 1}. "${truncated}" (hit ${hit.hit_count}×)`);
              });
            }
          }
        }
      } catch {
        // API unavailable or free tier — skip silently
      }

      return lines.join('\n');
    }

    case 'semantic_search': {
      const {
        instance_id,
        query,
        threshold = 0.82,
        namespace: nsArg = 'cachly:sem',
        top_k = 5,
        use_hybrid = false,
        auto_namespace = false,
      } = args as {
        instance_id: string;
        query: string;
        threshold?: number;
        namespace?: string;
        top_k?: number;
        use_hybrid?: boolean;
        auto_namespace?: boolean;
      };

      // resolve namespace from query text when requested
      const namespace = auto_namespace ? detectNamespace(query) : nsArg;

      if (!hasEmbedProvider()) {
        return (
          `❌ semantic_search requires an embedding provider.\n\n` +
          `Current: ${embedProviderHint()}\n\n` +
          `Easiest: sign in (CACHLY_JWT). Embeddings then run on the cachly servers in the EU, no extra key.\n` +
          `Or set OLLAMA_BASE_URL to use a local model (no key needed).\n` +
          `Your own key with a third-party provider works only if you name the provider yourself: ` +
          `CACHLY_EMBED_PROVIDER=<openai|gemini|mistral|cohere> plus its API key. The text is then sent to that provider.`
        );
      }

      const inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);
      if (!inst.vector_token) {
        return (
          `❌ Instance "${inst.name}" needs a vector token for semantic search.\n\n` +
          `Every tier includes one. Open ${cachlyUrl(`/instances/${instance_id}`, 'health')} and rotate the vector token.`
        );
      }

      // Compute embedding via configured provider
      const embedding = await computeEmbedding(query);

      // Query cachly vector API
      const vectorUrl = process.env.CACHLY_VECTOR_URL ?? `https://api.cachly.dev/v1/sem/${inst.vector_token}`;
      const searchPayload: Record<string, unknown> = { embedding, namespace, threshold, top_k };
      // hybrid BM25+Vector RRF: include query text when requested.
      if (use_hybrid) {
        searchPayload['hybrid'] = true;
        searchPayload['prompt'] = query;
      }
      const searchRes = await fetch(`${vectorUrl}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(searchPayload),
        signal: AbortSignal.timeout(8000),
      });

      if (!searchRes.ok) {
        // 04.11.2026 (team-semsuche): nur "Bad Request" sagte der KI nichts; der Antworttext nennt den Grund.
        const grund = (await searchRes.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
        throw new McpError(
          ErrorCode.InternalError,
          `Vector search failed (HTTP ${searchRes.status}${searchRes.statusText ? ` ${searchRes.statusText}` : ''})${grund ? `: ${grund}` : ''}`,
        );
      }

      const results = (await searchRes.json()) as SemanticSearchResponse[];

      if (!results.length || (results.length === 1 && !results[0].found)) {
        return (
          `🔍 No semantically similar entries found for:\n  _"${query}"_\n\n` +
          `Try lowering the threshold (current: ${threshold}) or using different keywords.` +
          // 04.11.2026 (team-namespace): index_project schreibt nach "cachly:sem:code", dieser Aufruf
          // sucht standardmaessig in "cachly:sem" — ohne den Hinweis blieb der Treffer unauffindbar.
          (namespace === 'cachly:sem'
            ? `\nFiles indexed with index_project are stored in namespace "cachly:sem:code". Search there with namespace: "cachly:sem:code".`
            : '')
        );
      }

      const redis = await getConnection(instance_id);
      const lines: string[] = [
        `🔍 **Semantic search results** for: _"${query}"_`,
        `   Threshold: ${threshold} · Namespace: \`${namespace}\``,
        ``,
      ];

      for (const hit of results) {
        if (!hit.found || !hit.id) continue;
        const value = await redis.get(`${namespace}:val:${hit.id}`);
        lines.push(
          `**Match** (similarity: ${((hit.similarity ?? 0) * 100).toFixed(1)}%)`,
          `  Prompt: _"${hit.prompt ?? '(unknown)'}"_`,
          value ? `  Value:  \`${value.slice(0, 200)}${value.length > 200 ? '…' : ''}\`` : `  Value:  _(evicted from cache)_`,
          ``
        );
      }

      return lines.join('\n');
    }

    // ── Namespace Auto-Detection ──────────────────────────────────────────
    case 'detect_namespace': {
      const { prompt } = args as { prompt: string };
      const ns = detectNamespace(prompt);
      const typeLabel = ns.split(':').pop()!;
      const descriptions: Record<string, string> = {
        code:        '💻 Code — contains programming constructs or syntax',
        translation: '🌐 Translation — asks to translate between languages',
        summary:     '📝 Summary — requests a summary or key points (TL;DR)',
        qa:          '❓ Q&A — a direct question or query',
        creative:    '🎨 Creative — general, creative, or conversational prompt',
      };
      return [
        `**Detected namespace:** \`${ns}\``,
        `**Type:** ${descriptions[typeLabel] ?? typeLabel}`,
        ``,
        `_Prompt: "${prompt.slice(0, 120)}${prompt.length > 120 ? '…' : ''}"_`,
        ``,
        `💡 Use this namespace in \`semantic_search\` or \`cache_warmup\` for better hit rates.`,
        `   Set \`auto_namespace: true\` to apply this detection automatically.`,
      ].join('\n');
    }

    // ── Cache Warmup ───────────────────────────────────────────────────────
    case 'cache_warmup': {
      const {
        instance_id,
        entries: rawEntries,
        namespace: nsArg = 'cachly:sem',
        ttl,
        auto_namespace = false,
      } = args as {
        instance_id: string;
        entries: Array<{ prompt: string; value: string; namespace?: string }>;
        namespace?: string;
        ttl?: number;
        auto_namespace?: boolean;
      };

      if (!hasEmbedProvider()) {
        return (
          `❌ cache_warmup requires an embedding provider.\n\n` +
          `Current: ${embedProviderHint()}\n\n` +
          `Supported: openai (default) · mistral · cohere · ollama (local) · gemini\n` +
          `Set CACHLY_EMBED_PROVIDER and the matching API key env var.`
        );
      }

      const inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);
      const vectorUrl =
        process.env.CACHLY_VECTOR_URL ??
        (inst.vector_token ? `https://api.cachly.dev/v1/sem/${inst.vector_token}` : null);

      const redis = await getConnection(instance_id);

      let warmed = 0;
      let skipped = 0;
      const details: string[] = [];

      for (const entry of rawEntries) {
        // resolve namespace per entry
        const ns = entry.namespace ?? (auto_namespace ? detectNamespace(entry.prompt) : nsArg);

        // Compute embedding for this prompt
        const embedding = await computeEmbedding(entry.prompt);

        // Check if a very-similar entry already exists (threshold 0.98 → skip to avoid duplicates)
        let alreadyCached = false;
        if (vectorUrl) {
          const checkRes = await fetch(`${vectorUrl}/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ embedding, namespace: ns, threshold: 0.98 }),
            signal: AbortSignal.timeout(8000),
          }).catch(() => null);
          if (checkRes?.ok) {
            const results = (await checkRes.json()) as SemanticSearchResponse[];
            alreadyCached = results[0]?.found ?? false;
          }
        }

        if (alreadyCached) {
          skipped++;
          details.push(`  ⏭️  _"${entry.prompt.slice(0, 60)}${entry.prompt.length > 60 ? '…' : ''}"_ → already cached`);
          continue;
        }

        // Write value to Valkey
        const id = randomUUID();
        const vk = `${ns}:val:${id}`;
        if (ttl && ttl > 0) {
          await redis.set(vk, entry.value, 'EX', ttl);
        } else {
          await redis.set(vk, entry.value);
        }

        if (vectorUrl) {
          // pgvector path – index embedding in HNSW
          const body: Record<string, unknown> = { id, prompt: entry.prompt, namespace: ns, embedding };
          if (ttl && ttl > 0) {
            body['expires_at'] = new Date(Date.now() + ttl * 1000).toISOString();
          }
          await fetch(`${vectorUrl}/entries`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000),
          }).catch(() => undefined);
        } else {
          // Legacy SCAN path – write emb key to Valkey
          const embKey = `${ns}:emb:${id}`;
          const embPayload = JSON.stringify({ embedding, prompt: entry.prompt });
          if (ttl && ttl > 0) {
            await redis.set(embKey, embPayload, 'EX', ttl);
          } else {
            await redis.set(embKey, embPayload);
          }
        }

        warmed++;
        details.push(`  ✅ _"${entry.prompt.slice(0, 60)}${entry.prompt.length > 60 ? '…' : ''}"_ → \`${ns}\``);
      }

      return [
        `🔥 **Cache Warmup Complete**`,
        ``,
        `  ✅ Warmed:  **${warmed}** new entries`,
        `  ⏭️  Skipped: **${skipped}** (already cached at ≥ 0.98 similarity)`,
        `  📦 Total:   ${rawEntries.length}`,
        auto_namespace
          ? `  🏷️  Namespacing: auto-detected per prompt`
          : `  🏷️  Namespace: \`${nsArg}\``,
        vectorUrl
          ? `  🔍 Mode: pgvector HNSW`
          : `  🔍 Mode: Valkey SCAN (set CACHLY_VECTOR_URL for pgvector search)`,
        ``,
        ...details,
      ].join('\n');
    }

    // ── index_project – Codebase Indexing ─────────────────────────────────────
    case 'index_project': {
      const {
        instance_id,
        dir: dirArg,
        extensions: extArg,
        max_files = 100,
        ttl = 86400,
        summary_chars = 1200,
        namespace: nsArg = 'cachly:sem:code',
        hintergrund = false,
      } = args as {
        instance_id: string;
        dir: string;
        extensions?: string[];
        max_files?: number;
        ttl?: number;
        summary_chars?: number;
        namespace?: string;
        /** Automatischer Lauf beim Sitzungsstart: Einbettungen im Takt (einbett-takt.ts). */
        hintergrund?: boolean;
      };

      let dir = dirArg;
      const ALLOWED_EXT = new Set(
        (extArg ?? ['ts', 'js', 'tsx', 'jsx', 'go', 'py', 'java', 'rs', 'md', 'kt', 'swift']).map(
          (e) => (e.startsWith('.') ? e : `.${e}`),
        ),
      );

      // Recursively collect files up to max_files limit
      const files: string[] = [];
      async function walk(d: string): Promise<void> {
        if (files.length >= max_files) return;
        const entries = await readdir(d, { withFileTypes: true }).catch(() => null);
        if (!entries) return;
        for (const entry of entries) {
          if (files.length >= max_files) break;
          const full = join(d, entry.name as unknown as string);
          if (entry.isDirectory()) {
            // Punkt-Ordner (.git, .venv, .ssh, .config, .claude ...) sind nie Projektcode.
            const name = String(entry.name);
            if (name.startsWith('.') || ['node_modules', 'dist', 'build', '__pycache__', 'vendor'].includes(name))
              continue;
            await walk(full);
          } else if (entry.isFile() && ALLOWED_EXT.has(extname(entry.name as unknown as string).toLowerCase())
            && !istGeheimnisDatei(String(entry.name))) {
            files.push(full);
          }
        }
      }
      // 04.11.2026 (team-index-dir): ohne dir (oder mit "path") lief walk(undefined) und die KI las
      // "No matching files found in `undefined`". Jetzt: Pfad-Alias annehmen, sonst klar sagen, was fehlt.
      if (typeof dir !== 'string' || !dir.trim()) {
        const alias = (args as { path?: unknown }).path;
        if (typeof alias === 'string' && alias.trim()) dir = alias;
        else return '❌ index_project needs `dir`: the absolute path of the folder to index.';
      }
      // Heimverzeichnis, alles darueber und Wurzeln: auch nicht auf Zuruf (index-ordner.ts).
      const sperre = indexSperre(dir);
      if (sperre) {
        return `❌ index_project does not read ${sperre} (\`${dir}\`): private files would be copied into your Brain. Pass the folder of one project as \`dir\`.`;
      }
      await walk(dir);

      if (files.length === 0) {
        return `❌ No matching files found in \`${dir}\`.\nExtensions checked: ${[...ALLOWED_EXT].join(', ')}`;
      }

      const inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);
      const vectorUrl =
        process.env.CACHLY_VECTOR_URL ??
        (inst.vector_token ? `https://api.cachly.dev/v1/sem/${inst.vector_token}` : null);
      const canEmbed = vectorUrl && hasEmbedProvider();

      let indexed = 0;
      let skipped = 0;
      let errors = 0;
      let semanticIndexed = 0;
      let semanticFailed = 0;
      let semanticGrund: string | undefined;
      let unchanged = 0;
      const details: string[] = [];
      const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
      const redis = await getConnection(instance_id);
      // Code-Dateien teilen sich das Kontingent (60 je Minute) mit den Lektionen
      // und lassen ihnen den Vortritt: im Hintergrund im Takt, nach einem 429
      // nur noch Wortindex (einbett-takt.ts).
      const takt = einbettTakt({ hintergrund });

      for (const filePath of files) {
        const relPath = relative(dir, filePath);
        let content: string;
        let fileSize: number;
        try {
          const s = await stat(filePath);
          if (s.size > 200_000) { skipped++; continue; } // skip files >200 KB
          fileSize = s.size;
          content = await readFile(filePath, 'utf-8');
        } catch {
          errors++;
          continue;
        }

        // ── Smart invalidation: hash-based change detection ──
        // Compute a simple hash of file content to skip unchanged files
        const hashKey = `cachly:idx:hash:${relPath}`;
        const contentHash = `${fileSize}:${content.length}:${simpleHash(content)}`;
        const existingHash = await redis.get(hashKey);
        if (existingHash === contentHash) {
          // File unchanged — refresh TTL but skip re-indexing
          const idxKey = `cachly:idx:${relPath}`;
          if (ttl > 0) await redis.expire(idxKey, ttl);
          if (ttl > 0) await redis.expire(hashKey, ttl);
          unchanged++;
          continue;
        }

        // Schluessel im Quelltext kommen nie ins Brain (geheimnis-filter.ts). Erst schwaerzen, dann
        // kuerzen: ein an der Grenze halbierter Schluessel passte auf kein Muster mehr.
        const excerpt = schwaerze(content.slice(0, summary_chars + 4096)).text
          .slice(0, summary_chars).replace(/\s+/g, ' ').trim();

        // ── Layer 1: Keyword index in Valkey (always works, no embedding needed) ──
        const idxKey = `cachly:idx:${relPath}`;
        const idxValue = `File: ${relPath}\n${excerpt}`;
        if (ttl > 0) {
          await redis.set(idxKey, idxValue, 'EX', ttl);
        } else {
          await redis.set(idxKey, idxValue);
        }
        // Store content hash for smart invalidation on next run
        if (ttl > 0) {
          await redis.set(hashKey, contentHash, 'EX', ttl);
        } else {
          await redis.set(hashKey, contentHash);
        }
        indexed++;
        details.push(`  ✅ ${relPath}`);

        // ── Layer 2: Semantic vector index (optional, only if embedding available) ──
        if (canEmbed && takt.darf()) {
          try {
            const prompt = `File: ${relPath}\n${excerpt}`;
            await takt.warte();
            const embedding = await computeEmbedding(prompt).catch((fehler: unknown) => {
              takt.fehler(fehler);
              throw fehler;
            });
            const id = randomUUID();
            const antwort = await fetch(`${vectorUrl}/entries`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id, prompt, namespace: nsArg, embedding, expires_at: expiresAt }),
              signal: AbortSignal.timeout(8000),
            });
            // 04.11.2026 (team-index-vektor): ein 400 (z. B. Vektorgroesse ueber dem Tarif) zaehlte
            // frueher als "vector-searchable". Jetzt zaehlt nur, was der Server angenommen hat.
            if (!antwort.ok) {
              const text = (await antwort.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
              throw new Error(`HTTP ${antwort.status}${text ? `: ${text}` : ''}`);
            }
            await redis.set(`${nsArg}:val:${id}`, relPath, 'EX', ttl);
            semanticIndexed++;
          } catch (fehler) {
            // Semantic indexing failed — keyword index is enough. Der Pruefwert wird entfernt,
            // damit der naechste Lauf die Datei erneut versucht statt sie "unveraendert" zu ueberspringen.
            semanticFailed++;
            semanticGrund ??= fehler instanceof Error ? fehler.message : String(fehler);
            await redis.del(hashKey).catch(() => undefined);
          }
        }
      }

      const mode = canEmbed ? '🔍 Keyword + 🎯 Semantic' : '🔍 Keyword only (no embedding provider)';

      return [
        `📂 **index_project Complete** — ${mode}`,
        ``,
        `  📁 Dir:       ${dir}`,
        `  ✅ Indexed:   **${indexed}** files (new/changed)`,
        `  ♻️  Unchanged: ${unchanged} files (hash match — skipped)`,
        ...(canEmbed ? [`  🎯 Semantic:  **${semanticIndexed}** files (vector-searchable)`] : []),
        ...(semanticFailed > 0 ? [`  ⚠️  Semantic failed for ${semanticFailed} file(s): ${semanticGrund}. The keyword index still works (brain_search).`] : []),
        `  ⏭️  Skipped:   ${skipped} (too large or filtered)`,
        `  ❌ Errors:    ${errors}`,
        `  ⏱️  TTL:       ${ttl}s (${Math.round(ttl / 3600)}h)`,
        ``,
        `💡 **Next steps:**`,
        `   1. Use \`smart_recall("how does auth work")\` to find relevant files.`,
        `   2. Re-run index_project after major refactors.`,
        ...(canEmbed ? [] : [`   3. Sign in (CACHLY_JWT) or set OLLAMA_BASE_URL to also enable semantic search.`]),
        ``,
        ...(details.length <= 20 ? details : [...details.slice(0, 20), `  … and ${details.length - 20} more`]),
      ].join('\n');
    }

    // ── Bulk / Lock / Stream tools ──────────────────────────────────────────
    case 'cache_mset': {
      const { instance_id, items } = args as { instance_id: string; items: Array<{ key: string; value: unknown; ttl?: number }> };
      if (!Array.isArray(items) || items.length === 0) return '⚠️ No items provided.';
      const gesperrt = gesperrteLektionen(items.map((i) => i.key));
      if (gesperrt) return gesperrt;
      const redis = await getConnection(instance_id);
      const pipe = redis.pipeline();
      for (const item of items) {
        const serialized = typeof item.value === 'string' ? item.value : JSON.stringify(item.value);
        if (item.ttl && item.ttl > 0) { pipe.set(item.key, serialized, 'EX', item.ttl); }
        else { pipe.set(item.key, serialized); }
      }
      await pipe.exec();
      return `✅ **cache_mset** – ${items.length} key(s) written in one pipeline round-trip.\n` +
        items.map(i => `  • \`${i.key}\`${i.ttl ? ` (TTL ${i.ttl}s)` : ''}`).join('\n');
    }

    case 'cache_mget': {
      const { instance_id, keys } = args as { instance_id: string; keys: string[] };
      if (!Array.isArray(keys) || keys.length === 0) return '⚠️ No keys provided.';
      const redis = await getConnection(instance_id);
      const raws = await redis.mget(...keys);
      const result = keys.map((k, i) => {
        const raw = raws[i];
        if (raw === null) return `  • \`${k}\`: _null (miss)_`;
        return `  • \`${k}\`: ${lesbarerWert(k, raw)}`;
      });
      return `✅ **cache_mget** – ${keys.length} key(s) fetched in one round-trip.\n` + result.join('\n');
    }

    case 'cache_lock_acquire': {
      const { instance_id, key, ttl_ms = 5000, retries = 3, retry_delay_ms = 50 } =
        args as { instance_id: string; key: string; ttl_ms?: number; retries?: number; retry_delay_ms?: number };
      const redis = await getConnection(instance_id);
      const lockKey = `cachly:lock:${key}`;
      const token = randomUUID();
      for (let attempt = 0; attempt <= retries; attempt++) {
        const result = await redis.set(lockKey, token, 'PX', ttl_ms, 'NX');
        if (result === 'OK') {
          return `🔒 **cache_lock_acquire** – Lock acquired!\n\n  Key:   \`${key}\`\n  Token: \`${token}\`\n  TTL:   ${ttl_ms} ms\n\n💡 Use **cache_lock_release** with this token to release early.`;
        }
        if (attempt < retries) await new Promise(r => setTimeout(r, retry_delay_ms));
      }
      return `❌ **cache_lock_acquire** – Could not acquire lock for \`${key}\` after ${retries + 1} attempts.`;
    }

    case 'cache_lock_release': {
      const { instance_id, key, token } = args as { instance_id: string; key: string; token: string };
      const redis = await getConnection(instance_id);
      const script = `if redis.call("get",KEYS[1])==ARGV[1] then return redis.call("del",KEYS[1]) else return 0 end`;
      const released = await redis.eval(script, 1, `cachly:lock:${key}`, token);
      return released === 1
        ? `🔓 **cache_lock_release** – Lock \`${key}\` released.`
        : `⚠️ **cache_lock_release** – Lock \`${key}\` expired or token mismatch.`;
    }

    case 'cache_stream_set': {
      const { instance_id, key, chunks, ttl } = args as { instance_id: string; key: string; chunks: string[]; ttl?: number };
      if (!Array.isArray(chunks) || chunks.length === 0) return '⚠️ No chunks provided.';
      const redis = await getConnection(instance_id);
      const listKey = `cachly:stream:${key}`;
      await redis.del(listKey);
      const pipe = redis.pipeline();
      for (const chunk of chunks) pipe.rpush(listKey, chunk);
      if (ttl && ttl > 0) pipe.expire(listKey, ttl);
      await pipe.exec();
      return `✅ **cache_stream_set** – ${chunks.length} chunk(s) stored.\n  Key: \`${key}\`\n${ttl ? `  TTL: ${ttl}s\n` : ''}  Total size: ${chunks.reduce((a, c) => a + c.length, 0)} chars`;
    }

    case 'cache_stream_get': {
      const { instance_id, key } = args as { instance_id: string; key: string };
      const redis = await getConnection(instance_id);
      const listKey = `cachly:stream:${key}`;
      const len = await redis.llen(listKey);
      if (len === 0) return `⚠️ **cache_stream_get** – Cache miss for key \`${key}\`.`;
      const chunks = await redis.lrange(listKey, 0, -1);
      const full = chunks.join('');
      const preview = full.slice(0, 500);
      return `✅ **cache_stream_get** – ${len} chunk(s) retrieved for \`${key}\`.\n\n**Preview** (first 500 chars):\n\`\`\`\n${preview}${preview.length < full.length ? '…' : ''}\n\`\`\``;
    }

    case 'cache_org_stats': {
      const { instance_id, org_id } = args as { instance_id: string; org_id: string };
      const redis = await getConnection(instance_id);
      const namespace = `org:${org_id}:sem`;
      const keys = await scanKeys(redis, `${namespace}:*`, { max: 10000, timeoutMs: 5000 });
      const entryCount = keys.length;
      const lines = [
        `🏢 Org Cache Stats for org \`${org_id}\`:`,
        `  📦 Shared entries:  ${entryCount}`,
        `  🔑 Namespace:       ${namespace}`,
        `  👥 Benefit:         All instances sharing this org_id serve from the same cache`,
        ``,
        `💡 To enable sharing: set org_id="${org_id}" in cache_set calls`,
      ];

      // Org-wide savings aggregation (API endpoint may not be deployed yet,
      // or the caller may not be an org member — fail silently in that case).
      try {
        const savings = await apiFetch<{
          org_id: string;
          instance_count: number;
          total_hits: number;
          hits_last_24h: number;
          estimated_total_saved_usd: number;
          estimated_monthly_saved_usd: number;
          per_instance: Array<{
            instance_id: string;
            name: string;
            total_hits: number;
            estimated_total_saved_usd: number;
          }>;
        }>(`/api/v1/orgs/${pfadTeil(org_id, 'org_id')}/savings`);

        lines.push(
          ``,
          `Org-wide cache usage:`,
          `  🖥️ Instances:        ${savings.instance_count}`,
          `  🎯 Total cache hits:  ${savings.total_hits.toLocaleString('en-US')}`,
          `  ⏱️ Hits last 24h:     ${savings.hits_last_24h.toLocaleString('en-US')}`,
        );
        const top = [...(savings.per_instance ?? [])]
          .sort((a, b) => b.total_hits - a.total_hits)
          .slice(0, 5);
        if (top.length > 0) {
          lines.push(``, `  Top instances by hits:`);
          for (const inst of top) {
            lines.push(`    • ${inst.name || inst.instance_id}: ${inst.total_hits.toLocaleString('en-US')} hits`);
          }
        }
      } catch {
        // Endpoint unavailable / not a member / network error → Redis-only output.
      }

      return lines.join('\n');
    }

    case 'set_cost_per_call': {
      const { instance_id, cost_per_call_usd } = args as { instance_id: string; cost_per_call_usd: number };
      if (!cost_per_call_usd || cost_per_call_usd <= 0 || cost_per_call_usd > 100) {
        throw new McpError(ErrorCode.InvalidParams, 'cost_per_call_usd must be a positive number ≤ 100');
      }
      await apiFetch<unknown>(`/api/v1/instances/${instance_id}/cost-per-call`, {
        method: 'PUT',
        body: JSON.stringify({ cost_per_call_usd }),
      });
      // Seit 02.11.2026 zeigt cachly keine Geld-Schaetzung mehr; der Wert wird
      // nur noch gespeichert, damit bestehende Skripte weiterlaufen.
      return [
        `✅ **Cost per call stored** — $${cost_per_call_usd.toFixed(4)}`,
        ``,
        `cachly shows counted cache hits only, no money estimate.`,
        `\`cache_stats\` lists hits, entries and the change against the previous week.`,
      ].join('\n');
    }

    default:
      return null;
  }
}
