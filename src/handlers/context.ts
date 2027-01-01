import type { Redis } from 'ioredis';
import { computeEmbedding } from '../embeddings.js';
import type { Instance } from './brain.js';
import { schwaerzeFelder } from '../geheimnis-filter.js';
import { schwaerzePersonendatenFelder } from '../personendaten-filter.js';
import { holePersonendatenArten, personendatenHinweis } from '../personendaten-stufe.js';
import { NOTIZ_WARNUNG, NOTIZ_ZURUECKGEHALTEN, verdaechtigeNotizen } from '../schreibtor.js';
import { verdachtsWarnung } from '../tuersteher.js';
import { pruefeFelder, pruefeSchreibweg } from '../schreibweg.js';
import { sofortAntwortNeuesBrain } from '../leeres-brain.js';
import { kontoBereichVon, kontoSchluessel, alterSchluessel } from '../konto-bereich.js';

type GetConnection = (instanceId: string) => Promise<Redis>;
type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const CONTEXT_TOOL_NAMES = new Set([
  'remember_context', 'recall_context', 'list_remembered', 'forget_context',
]);

const LISTE_HOECHSTENS = 200;

export async function handleContextTool(
  name: string,
  args: Record<string, unknown>,
  getConnection: GetConnection,
  apiFetch: ApiFetch,
): Promise<string | null> {
  switch (name) {
    case 'remember_context': {
      const ohneGeheimnis = schwaerzeFelder(args as Record<string, unknown>).felder;
      const personen = schwaerzePersonendatenFelder(
        { key: ohneGeheimnis.key, content: ohneGeheimnis.content },
        await holePersonendatenArten(String(args.instance_id ?? ''), apiFetch),
      );
      const geschwaerzt: Record<string, unknown> = { ...ohneGeheimnis, ...personen.felder };
      // Tuersteher: markieren (meta.verdacht + Warnung), nicht verwerfen (tuersteher.ts).
      const verdacht = [
        ...pruefeFelder(geschwaerzt),
        ...pruefeSchreibweg(String(geschwaerzt.key ?? '')).map((f) => `key: ${f.art}/${f.regel}`),
      ];
      const {
        instance_id,
        key,
        content,
        category = 'custom',
        ttl = 86400,
      } = geschwaerzt as {
        instance_id: string;
        key: string;
        content: string;
        category?: string;
        ttl?: number;
      };

      const redis = await getConnection(instance_id);
      const cacheKey = kontoSchluessel(redis, `cachly:ctx:${category}:${key}`);
      const meta = JSON.stringify({
        key,
        category,
        size: content.length,
        created: new Date().toISOString(),
        ...(verdacht.length ? { verdacht } : {}),
      });

      if (ttl && ttl > 0) {
        await redis.set(cacheKey, content, 'EX', ttl);
        await redis.set(`${cacheKey}:meta`, meta, 'EX', ttl);
      } else {
        await redis.set(cacheKey, content);
        await redis.set(`${cacheKey}:meta`, meta);
      }

      // Also index semantically for smart_recall (if vector available)
      const inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);
      if (inst.vector_token && !kontoBereichVon(redis)) {
        try {
          const embedding = await computeEmbedding(`${key}: ${content.slice(0, 500)}`);
          const vectorUrl = `https://api.cachly.dev/v1/sem/${inst.vector_token}`;
          const body: Record<string, unknown> = {
            id: `ctx:${category}:${key}`,
            prompt: key,
            namespace: kontoSchluessel(redis, 'cachly:ctx:').slice(0, -1),
            embedding,
          };
          if (ttl && ttl > 0) {
            body['expires_at'] = new Date(Date.now() + ttl * 1000).toISOString();
          }
          const res = await fetch(`${vectorUrl}/entries`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            process.stderr.write(`[cachly] semantic index skipped (HTTP ${res.status}) — smart_recall on this context will be keyword-only\n`);
          }
        } catch (e) {
          // Embedding is optional — keyword recall still works. Log so it's debuggable.
          process.stderr.write(`[cachly] semantic index failed: ${e instanceof Error ? e.message : String(e)} — smart_recall on this context will be keyword-only\n`);
        }
      }

      return [
        `🧠 **Context Saved**`,
        ``,
        `  Key:      \`${key}\``,
        `  Category: ${category}`,
        `  Size:     ${content.length} chars`,
        `  TTL:      ${ttl > 0 ? `${ttl}s (${Math.round(ttl / 3600)}h)` : 'no expiry'}`,
        ``,
        `💡 Use \`recall_context("${key}")\` to retrieve this later.`,
        `   Or \`smart_recall("${key.split('_').join(' ')}")\` for semantic search.`,
        ...(personen.arten.length ? [personendatenHinweis(personen.arten)] : []),
        ...(verdacht.length ? [verdachtsWarnung(verdacht)] : []),
      ].join('\n');
    }

    case 'recall_context': {
      const { instance_id, key } = args as { instance_id: string; key: string };
      // Ein neues Brain, das noch startet, ist leer (leeres-brain.ts).
      const sofort = await sofortAntwortNeuesBrain(instance_id, apiFetch,
        `⚠️ No cached context found ${key.includes('*') ? 'matching pattern' : 'for key'} \`${key}\`.`);
      if (sofort) return sofort;
      const redis = await getConnection(instance_id);

      // Check if key is a glob pattern
      if (key.includes('*')) {
        const keys: string[] = [];
        const stream = redis.scanStream({ match: kontoSchluessel(redis, `cachly:ctx:*:${key}`), count: 100 });
        await new Promise<void>((resolve, reject) => {
          stream.on('data', (batch: string[]) => {
            keys.push(...batch.filter((k: string) => !k.endsWith(':meta')));
            if (keys.length >= 20) { stream.destroy(); resolve(); }
          });
          stream.on('end', resolve);
          stream.on('error', reject);
        });

        if (keys.length === 0) return `⚠️ No cached context found matching pattern \`${key}\`.`;

        const auffaellig = await verdaechtigeNotizen(redis, keys.slice(0, 10));
        const results: string[] = [`🧠 **Recalled ${keys.length} context entries matching \`${key}\`:**\n`];
        for (const k of keys.slice(0, 10)) {
          const content = await redis.get(k);
          const shortKey = alterSchluessel(redis, k).replace('cachly:ctx:', '');
          if (auffaellig.has(k)) {
            results.push(`### ${shortKey}\n${NOTIZ_ZURUECKGEHALTEN}\n`);
            continue;
          }
          results.push(`### ${shortKey}\n\`\`\`\n${content?.slice(0, 500)}${(content?.length ?? 0) > 500 ? '…' : ''}\n\`\`\`\n`);
        }
        if (keys.length > 10) results.push(`_(+${keys.length - 10} more matches)_`);
        return results.join('\n');
      }

      // Try exact match across categories
      const categories = ['overview', 'architecture', 'file_summary', 'dependency', 'thinking', 'custom'];
      for (const cat of categories) {
        const content = await redis.get(kontoSchluessel(redis, `cachly:ctx:${cat}:${key}`));
        if (content) {
          const ttl = await redis.ttl(kontoSchluessel(redis, `cachly:ctx:${cat}:${key}`));
          const voll = kontoSchluessel(redis, `cachly:ctx:${cat}:${key}`);
          const auffaellig = (await verdaechtigeNotizen(redis, [voll])).has(voll);
          return [
            `🧠 **Recalled Context: \`${key}\`**`,
            ``,
            `  Category: ${cat}`,
            `  Size:     ${content.length} chars`,
            `  TTL:      ${ttl === -1 ? 'no expiry' : ttl === -2 ? 'expired' : `${ttl}s remaining`}`,
            ``,
            `---`,
            ``,
            ...(auffaellig ? [NOTIZ_WARNUNG, ``] : []),
            content,
          ].join('\n');
        }
      }

      return `⚠️ No cached context found for key \`${key}\`.\n\nUse \`list_remembered\` to see available cached context.`;
    }

    case 'list_remembered': {
      const {
        instance_id,
        category = 'all',
      } = args as { instance_id: string; category?: string };
      // Je Eintrag zwei Abfragen: ohne Obergrenze hielt limit=1e9 Server und Speicher auf (Audit 12/2026).
      const gewuenscht = Math.floor(Number((args as { limit?: unknown }).limit ?? 50));
      const limit = Number.isFinite(gewuenscht) ? Math.min(LISTE_HOECHSTENS, Math.max(1, gewuenscht)) : 50;

      const sofort = await sofortAntwortNeuesBrain(instance_id, apiFetch, '📭 No cached context found.');
      if (sofort) return sofort;
      const redis = await getConnection(instance_id);
      const pattern = kontoSchluessel(redis, category === 'all' ? 'cachly:ctx:*' : `cachly:ctx:${category}:*`);
      const keys: string[] = [];
      const stream = redis.scanStream({ match: pattern, count: 100 });
      await new Promise<void>((resolve, reject) => {
        stream.on('data', (batch: string[]) => {
          keys.push(...batch.filter((k: string) => !k.endsWith(':meta')));
          if (keys.length >= limit) { stream.destroy(); resolve(); }
        });
        stream.on('end', resolve);
        stream.on('error', reject);
      });

      if (keys.length === 0) {
        return `📭 No cached context found.\n\nUse \`remember_context\` to cache context for faster future access.`;
      }

      const auffaellig = await verdaechtigeNotizen(redis, keys.slice(0, limit));
      const lines: string[] = [`🧠 **Cached Context** (${keys.length} entries):\n`];
      for (const k of keys.slice(0, limit)) {
        const ttl = await redis.ttl(k);
        const content = await redis.get(k);
        const parts = alterSchluessel(redis, k).replace('cachly:ctx:', '').split(':');
        const cat = parts[0];
        const key = parts.slice(1).join(':');
        const preview = auffaellig.has(k) ? '⚠ flagged when saved, preview withheld' : content?.slice(0, 80).replace(/\n/g, ' ') ?? '';
        lines.push(
          `  • **${key}** (${cat})`,
          `    Size: ${content?.length ?? 0} chars · TTL: ${ttl === -1 ? '∞' : `${Math.round(ttl / 60)}m`}`,
          `    _"${preview}${(content?.length ?? 0) > 80 ? '…' : ''}"_`,
          ``
        );
      }

      return lines.join('\n');
    }

    case 'forget_context': {
      const { instance_id } = args as { instance_id: string };
      // 04.11.2026 (team-forget-keys): eine KI schreibt oft `key: "wip:x"` (wie bei recall_context) oder
      // einen einzelnen String. Das warf "n is not iterable" und loeschte nichts. Jetzt: beides annehmen,
      // sonst klar sagen, was fehlt.
      const roh = (args as { keys?: unknown; key?: unknown }).keys ?? (args as { key?: unknown }).key;
      const keys = (Array.isArray(roh) ? roh : [roh]).filter((k): k is string => typeof k === 'string' && k.trim() !== '');
      if (keys.length === 0) {
        return '❌ forget_context needs `keys`: a list of context keys to delete, e.g. keys: ["wip:billing"]. Use list_remembered to see the keys.';
      }
      const redis = await getConnection(instance_id);
      let deleted = 0;

      for (const key of keys) {
        if (key.includes('*')) {
          // Glob delete
          const toDelete: string[] = [];
          const stream = redis.scanStream({ match: kontoSchluessel(redis, `cachly:ctx:*:${key}*`), count: 100 });
          await new Promise<void>((resolve, reject) => {
            stream.on('data', (batch: string[]) => toDelete.push(...batch));
            stream.on('end', resolve);
            stream.on('error', reject);
          });
          if (toDelete.length > 0) {
            deleted += await redis.del(...toDelete);
          }
        } else {
          // Try all categories
          const categories = ['overview', 'architecture', 'file_summary', 'dependency', 'thinking', 'custom'];
          for (const cat of categories) {
            deleted += await redis.del(kontoSchluessel(redis, `cachly:ctx:${cat}:${key}`), kontoSchluessel(redis, `cachly:ctx:${cat}:${key}:meta`));
          }
        }
      }

      return `🗑️ **Forgot ${deleted} context entries.**\n\nKeys: ${keys.map(k => `\`${k}\``).join(', ')}`;
    }

    default:
      return null;
  }
}
