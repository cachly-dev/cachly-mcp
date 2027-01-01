import { aendereEintrag, zaehleAbruf } from '../lektion-tauschen.js';
import { merkeVorfassung } from '../vorfassungen.js';
import { textListe } from '../text-liste.js';
import { readFileSync } from 'node:fs';
import { bauabdruck, formatiereBauabdruck } from '../bauabdruck.js';
import { beurteileSpeicher, zahlAusInfo } from '../speicherlage.js';
import { beurteileDeckung } from '../eingaenge.js';
import { VEKTOR_NACHTRAG, NAME_VEKTOR_NACHTRAG, ZWEIT_VEKTOR_NACHTRAG } from '../bedeutung.js';
import { hasEmbedProvider, EMBED_PROVIDER } from '../embeddings.js';
import { meldeBestandsAenderung } from '../search.js';
import { join } from 'node:path';
import type { Redis } from 'ioredis';
import { calculateConfidence, CONFIDENCE_STALE_VALUE, CONFIDENCE_WARN_VALUE,
         CONFIDENCE_WARN_DAYS, CONFIDENCE_STALE_DAYS } from '../confidence.js';
import type { Instance } from './brain.js';
import { safeJsonParse, leseOderNull, darfHeraus, teamweitLesbar } from '../utils.js';
import { ersparteMinuten, istStarterLektion, fmtStunden } from '../wertbeitrag.js';
import {
  CURSOR_MDC_FRONTMATTER, buildClaudeMdBlock, setzeAnweisungsblock,
} from '../projektdateien.js';
import { aussetzerEinzelheit, aussetzerErklaerung, leseVermerke } from '../aussetzer.js';
import { schwaerzeFelder } from '../geheimnis-filter.js';
import { pruefeRegeldateien, leseRegeldateien, regelHygieneZeilen } from '../regel-hygiene.js';
import { istMehrmandant } from '../remote-zugang.js';
import { indexSperre } from '../index-ordner.js';
import { holePersonendatenArten, personendatenHinweis, schwaerzePersonendatenLektion } from '../personendaten-stufe.js';
import { VERDACHT_TAG, verdachtsWarnung } from '../tuersteher.js';
import { pruefeFelder } from '../schreibweg.js';
import { fuerZusammenfassung, hinweise, istMarkiert, markiert, weitergabeHinweis, zurueckgehaltenZeile } from '../schreibtor.js';
import { fuerEigenenSpeicher, fuerWeitergabe } from '../schreibweg.js';
// Stufe 2 (PR 2): Rolle aus der API statt aus dem Hash; Mitglieder schreiben ueber die API.
import { holeRolle, istMitglied, rolleFuer, lerneUeberApi, bestaetigeUeberApi, ROLLEN_SEITE, type RollenAuskunft } from '../rolle.js';
import { kontoSchluessel } from '../konto-bereich.js';
import { loescheKlartextSchicht } from '../lesbare-schicht.js';
import { stempelFuer } from '../server-bereich.js';

type GetConnection = (instanceId: string) => Promise<Redis>;
type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const TEAM_TOOL_NAMES = new Set([
  'sync_file_changes', 'team_learn', 'team_confirm', 'team_recall', 'team_synthesize', 'memory_crystalize', 'team_crystallize',
  'brain_doctor', 'brain_hygiene', 'recall_at', 'trace_dependency', 'global_learn', 'global_recall',
  'publish_lesson', 'import_public_brain', 'setup_ai_memory',
  'team_assign_role', 'team_whoami', 'team_roster',
  'team_grant_scope', 'team_scopes', 'team_audit',
]);

// ── Role model helpers ────────────────────────────────────────────────────────
// Roles: admin > reviewer > contributor > viewer
// Stored in a Redis hash: cachly:team:roles:{instance_id}  →  handle → role

export type TeamRole = 'admin' | 'reviewer' | 'contributor' | 'viewer';

const ROLE_RANK: Record<TeamRole, number> = {
  admin: 4, reviewer: 3, contributor: 2, viewer: 1,
};

export const ROLE_BADGE: Record<TeamRole, string> = {
  admin: '👑', reviewer: '🛡️', contributor: '✏️', viewer: '👁️',
};

const ROLE_CAPABILITIES: Record<TeamRole, string> = {
  admin:       'assign roles · delete lessons · all reviewer + contributor actions',
  reviewer:    'senior-review lessons (🛡️) · all contributor actions',
  contributor: 'store lessons · peer-review lessons (✔️) · recall',
  viewer:      'recall only — cannot store or review lessons',
};

export const ROLES_KEY = (instanceId: string) => `cachly:team:roles:${instanceId}`;

/**
 * Die Rolle, die im Hash fuer einen Namen eingetragen ist. Seit Stufe 2 ist
 * das KEINE geltende Rolle mehr, sobald die API Rollen kennt (rolle.ts): der
 * Hash war von jedem mit dem Passwort faelschbar. Fuer die eigene Rolle gilt
 * eigeneRolle(); getRole bleibt fuer alte APIs und fuer Listen.
 */
export async function getRole(redis: import('ioredis').Redis, instanceId: string, handle: string): Promise<TeamRole | null> {
  const raw = await redis.hget(ROLES_KEY(instanceId), handle.toLowerCase()).catch(() => null);
  return (raw as TeamRole | null);
}

/**
 * Die geltende Rolle dessen, der gerade fragt (Stufe 2, Bauplan A5).
 *
 * Kennt die API Rollen (GET /instances/:id/role), gilt NUR ihre Antwort: die
 * Rolle des Kontos hinter dem Schluessel, egal welcher Name als `handle`
 * mitkommt. Ein gefaelschter Eintrag im Hash aendert nichts. Antwortet die
 * API mit 404 (alte API), gilt wie bisher der Hash fuer `handle`.
 */
export async function eigeneRolle(
  redis: import('ioredis').Redis,
  instanceId: string,
  handle: string,
): Promise<TeamRole | null> {
  const api = await holeRolle(instanceId);
  if (api) return api.role;
  return handle ? getRole(redis, instanceId, handle) : null;
}

const HERKUNFT_TEXT: Record<string, string> = {
  owner: 'owner of this brain',
  org_admin: 'organisation admin',
  assigned: 'assigned by an admin',
  default: 'default for members',
};

/** "contributor (default for members)" — fuer Saetze an die KI. */
function rolleMitHerkunft(a: RollenAuskunft): string {
  const h = HERKUNFT_TEXT[a.source] ?? a.source;
  return h ? `${a.role} (${h})` : a.role;
}

/** True when `actorRole` is at least as powerful as `requiredRole`. */
export function hasPermission(actorRole: TeamRole | null, required: TeamRole): boolean {
  if (!actorRole) return false;
  return (ROLE_RANK[actorRole] ?? 0) >= (ROLE_RANK[required] ?? 0);
}

/** The review level a role warrants in team_confirm. */
export function roleToReviewLevel(role: TeamRole | null): 'senior' | 'peer' {
  return role === 'admin' || role === 'reviewer' ? 'senior' : 'peer';
}

// ── RBAC enforcement (W6) ──────────────────────────────────────────────────────
// Governance "activates" once an admin is bootstrapped on a brain (the same
// signal team_assign_role uses). Before that, the team is open and every tool
// behaves exactly as before — so existing single-user and small-team flows are
// untouched. Once an admin exists, write/review tools enforce role minimums.

/**
 * True once governance is on. Seit Stufe 2: immer, sobald die API Rollen kennt
 * (die Rolle steht dann in Postgres). Bei einer alten API wie bisher: sobald
 * im Hash ein Admin steht.
 */
export async function rbacActive(redis: import('ioredis').Redis, instanceId: string): Promise<boolean> {
  if (await holeRolle(instanceId)) return true;
  const allRoles = await redis.hgetall(ROLES_KEY(instanceId)).catch(() => ({} as Record<string, string>));
  return Object.values(allRoles).includes('admin');
}

/**
 * Enforce that `handle` holds at least `required` — but only when governance is
 * active. Returns null when the action is permitted, or a clear refusal message
 * (never throws — a denied write must not break the agent call). `action` is a
 * short human phrase, e.g. "store team lessons".
 */
export async function requireRole(
  redis: import('ioredis').Redis,
  instanceId: string,
  handle: string,
  required: TeamRole,
  action: string,
): Promise<string | null> {
  // Stufe 2: Kennt die API Rollen, entscheidet nur sie (rolle.ts), nie der Hash.
  const api = await holeRolle(instanceId);
  if (api) {
    if (hasPermission(api.role, required)) return null;
    return [
      `🔒 **Permission denied** — to ${action} you need at least \`${required}\` ${ROLE_BADGE[required]} (your role: ${ROLE_BADGE[api.role]} ${rolleMitHerkunft(api)}).`,
      ``,
      `Roles are set by the brain owner or an organisation admin in the dashboard: ${ROLLEN_SEITE}`,
      `_Run \`team_whoami\` to check your role._`,
    ].join('\n');
  }
  if (!(await rbacActive(redis, instanceId))) return null; // open team — allow
  const role = handle ? await getRole(redis, instanceId, handle) : null;
  if (hasPermission(role, required)) return null;
  const have = role ? `${ROLE_BADGE[role]} ${role}` : 'no role';
  return [
    `🔒 **Permission denied** — to ${action} you need at least \`${required}\` ${ROLE_BADGE[required]} (you have: ${have}).`,
    ``,
    `Ask an admin to grant it:`,
    `\`team_assign_role(instance_id="${instanceId}", handle="${handle || '<your-handle>'}", role="${required}", assigned_by="<admin>")\``,
    `_Governance is active on this brain. Run \`team_whoami\` to check your role._`,
  ].join('\n');
}

/** Append an immutable governance-audit entry (role changes, gated actions). */
export async function auditLog(
  redis: import('ioredis').Redis,
  instanceId: string,
  entry: Record<string, unknown>,
): Promise<void> {
  const key = `cachly:team:audit:${instanceId}`;
  const rec = JSON.stringify({ ...entry, ts: new Date().toISOString() });
  await redis.rpush(key, rec).catch(() => {});
  await redis.ltrim(key, -500, -1).catch(() => {});
  await redis.expire(key, 365 * 2 * 86400).catch(() => {}); // 2-year retention
}

// ── Lessons-Review workflow (P1-1) ────────────────────────────────────────────
// When an org enables pending-mode (PUT /orgs/:id/lesson-review), the API
// mirrors the setting onto each org instance's Valkey as REVIEW_MODE_KEY = "1".
// Team-shared lesson writes then land under PROPOSED_LESSON_PREFIX instead of
// cachly:lesson:best:*, so every recall path (which reads best:*) automatically
// ignores them until an org owner/admin approves the proposal in the dashboard
// (Team → Review). Key absent = direct writes, exactly as before.

export const REVIEW_MODE_KEY = 'cachly:team:review_mode';
export const PROPOSED_LESSON_PREFIX = 'cachly:lesson:proposed:';
// Proposals expire after 90 days (same window as the lesson history lists) so
// an abandoned review queue cleans itself up.
const PROPOSAL_TTL_SECONDS = 90 * 86400;

/** True when the org has turned on review-required mode for this brain. */
export async function reviewModeEnabled(redis: import('ioredis').Redis, instanceId?: string): Promise<boolean> {
  void instanceId; // per-instance flag; id only kept for future API fallback
  const raw = await redis.get(REVIEW_MODE_KEY).catch(() => null);
  return raw === '1' || raw === 'true' || raw === 'on';
}

/**
 * Store a lesson as a pending proposal (one per topic, latest wins — mirroring
 * the upsert semantics of cachly:lesson:best:<topic>) and tell the caller what
 * happens next. Never throws — a queued lesson must not break the agent call.
 */
export async function storeLessonProposal(
  redis: import('ioredis').Redis,
  topic: string,
  record: Record<string, unknown>,
): Promise<string> {
  const proposal = { ...record, proposed_at: new Date().toISOString(), status: 'pending' };
  await redis
    .set(`${PROPOSED_LESSON_PREFIX}${topic}`, JSON.stringify(proposal), 'EX', PROPOSAL_TTL_SECONDS)
    .catch(() => {});
  const author = typeof record.author === 'string' && record.author ? ` by **${record.author}**` : '';
  return [
    `📝 **Lesson submitted for review** — \`${topic}\`${author} is now a pending proposal.`,
    ``,
    `This team requires review before knowledge enters the Team Brain (org setting).`,
    `An org owner/admin can approve or reject it in the dashboard under **Team → Review**.`,
    `Until approved it will NOT surface in \`smart_recall\` / \`team_recall\`.`,
  ].join('\n');
}

// ── Team-level visibility scopes (groups) ─────────────────────────────────────
// A named sub-team (e.g. "backend", "security"). Lessons can be scoped to a group
// via `group` on learn_from_attempts; they then only surface in recall for members
// of that group (admins see everything). Orthogonal to lesson-level `private`.
//   cachly:team:groups:{instance}            → set of group names
//   cachly:team:group:{instance}:{group}     → set of member handles

export const GROUPS_INDEX_KEY = (instanceId: string) => `cachly:team:groups:${instanceId}`;
export const GROUP_KEY = (instanceId: string, group: string) =>
  `cachly:team:group:${instanceId}:${group.toLowerCase()}`;

/** Return the set of group names `handle` belongs to (lower-cased). */
export async function getScopes(redis: import('ioredis').Redis, instanceId: string, handle: string): Promise<Set<string>> {
  const groups = await redis.smembers(GROUPS_INDEX_KEY(instanceId)).catch(() => [] as string[]);
  // Alle Gruppen gleichzeitig fragen (12.12.2026): vorher eine Runde je Gruppe.
  // Ein Fehler zaehlt wie vorher als "kein Mitglied"; die Reihenfolge bleibt.
  const mitglied = await Promise.all(groups.map((g) =>
    redis.sismember(GROUP_KEY(instanceId, g), handle.toLowerCase()).catch(() => 0)));
  const out = new Set<string>();
  groups.forEach((g, i) => { if (mitglied[i]) out.add(g.toLowerCase()); });
  return out;
}

/**
 * Can a requester (with `requesterScopes`, possibly admin) see a lesson scoped to
 * `lessonGroup`? Team-wide lessons (no group) are always visible; group-scoped
 * lessons require membership. Admins see everything. Pure + testable.
 */
export function lessonVisibleToScope(
  lessonGroup: string | undefined | null,
  requesterScopes: Set<string>,
  isAdmin: boolean,
): boolean {
  if (!lessonGroup) return true;
  if (isAdmin) return true;
  return requesterScopes.has(lessonGroup.toLowerCase());
}

/**
 * Wer fragt — so weit das Brain es weiss (12.11.2026).
 *
 * `author` ist freier Text und kein gepruefter Ausweis. Er reicht trotzdem fuer
 * die Gruppen-Frage, denn die Mitgliedschaft liegt im selben Brain: wer sich als
 * jemand anderes ausgibt, koennte den Speicher auch direkt lesen. Ohne `author`
 * ist der Fragende NIEMAND: keine Gruppe, kein Admin.
 */
export interface Fragender { scopes: Set<string>; isAdmin: boolean }
export const NIEMAND: Fragender = Object.freeze({ scopes: new Set<string>(), isAdmin: false }) as Fragender;

export async function fragenderAusweis(
  redis: import('ioredis').Redis,
  instanceId: string,
  author: string | undefined | null,
): Promise<Fragender> {
  // Stufe 2: Ob der Fragende Admin ist, sagt die API ueber das Konto hinter
  // dem Schluessel, nicht der freie Name `author`. Die Gruppen haengen weiter
  // am Namen (cachly:team:group:*).
  const wer = (author ?? '').trim();
  // Rolle (API) und Gruppen (Speicher) gleichzeitig (12.12.2026).
  const [api, scopes] = await Promise.all([
    holeRolle(instanceId),
    wer ? getScopes(redis, instanceId, wer).catch(() => new Set<string>()) : Promise.resolve(new Set<string>()),
  ]);
  if (!wer) return api?.role === 'admin' ? { scopes: new Set<string>(), isAdmin: true } : NIEMAND;
  const isAdmin = api
    ? api.role === 'admin'
    : (await getRole(redis, instanceId, wer).catch(() => null)) === 'admin';
  return { scopes, isAdmin };
}

/**
 * Darf diese Lektion in eine Liste, Suche, Zusammenfassung oder Vorhersage fuer
 * DIESEN Fragenden? Die eine Regel aller Lesepfade ausser dem exakten Namen:
 *   - unlesbar: nein (im Zweifel zu),
 *   - privat: nie — "private" heisst laut Werkzeugbeschreibung "only via exact
 *     recall_best_solution", also nirgends gelistet,
 *   - Gruppe: nur fuer Mitglieder und Admins.
 * Fuer NIEMAND ist das genau istTeamweit (utils.ts).
 */
export function sichtbarFuer<T extends { visibility?: string; group?: unknown; tags?: unknown }>(
  lektion: T | null,
  fragender: Fragender,
  mitMarkierten = false,
): lektion is T {
  if (!darfHeraus(lektion)) return false;
  // Beschluss 01.12.2026: eine beim Speichern markierte Lektion (tuersteher:verdacht) erreicht NIE ein
  // Modell. Wer sie selbst zaehlen und durch eine Zeile ersetzen will, setzt `mitMarkierten`.
  if (!mitMarkierten && istMarkiert(lektion)) return false;
  const gruppe = typeof lektion.group === 'string' ? lektion.group.trim() : lektion.group ? String(lektion.group) : '';
  return lessonVisibleToScope(gruppe || null, fragender.scopes, fragender.isAdmin);
}

/**
 * Darf der NAME dieses Themas in einer Ausgabe stehen? Fuer Knoten, Kanten,
 * Konflikte und Vorhersagen, die nur ein Thema nennen (12.11.2026). Gibt es
 * keine Lektion dieses Namens, verraet der Name nichts: ja. Gibt es eine, gilt
 * sichtbarFuer. Ein Pruefer je Anfrage, mit eigenem Zwischenspeicher.
 */
export function namensPruefer(
  redis: Pick<import('ioredis').Redis, 'get'>,
  fragender: Fragender = NIEMAND,
): (thema: string) => Promise<boolean> {
  const gemerkt = new Map<string, boolean>();
  return async (thema: string) => {
    const bekannt = gemerkt.get(thema);
    if (bekannt !== undefined) return bekannt;
    const roh = await redis.get(`cachly:lesson:best:${thema}`).catch(() => null);
    const ok = roh === null || sichtbarFuer(leseOderNull<{ visibility?: string; group?: unknown }>(roh), fragender);
    gemerkt.set(thema, ok);
    return ok;
  };
}

/**
 * Darf diese Lektion in eine Ausgabe, die das GANZE Team sieht?
 *
 * ── Karte pguy341m6u7s, dritter Teil (09.11.2026) ─────────────────────────
 *
 * `smart_recall` und `recall_best_solution` ziehen die Grenzen zur Lesezeit.
 * Vier Werkzeuge in dieser Datei taten es nicht: `team_recall`,
 * `sync_file_changes`, `memory_crystalize` und `team_crystallize` lasen jede
 * Lektion unter `cachly:lesson:best:*` und gaben `what_worked` aus — private
 * und gruppen-beschraenkte eingeschlossen. Die Kristalle werden sogar
 * gespeichert und stehen danach in jedem Briefing.
 *
 * Keines dieser Werkzeuge weiss, WER fragt. Deshalb im Zweifel schliessen:
 *   - unlesbar heisst NEIN (leseOderNull + darfHeraus, wie smart_recall),
 *   - privat heisst NEIN (die Werkzeugbeschreibung sagt seit jeher "never
 *     surfaced in smart_recall or team_recall"),
 *   - gruppen-beschraenkt heisst NEIN — ohne Ausweis des Fragenden kann
 *     niemand pruefen, ob er Mitglied ist. Mitglieder lesen ihre
 *     Gruppen-Lektionen ueber smart_recall / recall_best_solution mit `author`.
 *
 * Die Regel selbst steht seit 11.11.2026 in utils.ts (istTeamweit /
 * teamweitLesbar); hier nur weitergereicht, damit bestehende Importe bleiben.
 */
export { teamweitLesbar };

/**
 * Welche Themen darf eine Liste in `brain_doctor` / `brain_hygiene` beim
 * Namen nennen?
 *
 * ── Karte pguy341m6u7s, vierter Teil (10.11.2026) ─────────────────────────
 *
 * Beide Werkzeuge muessen JEDE Lektion lesen: Zaehlen und Pflegen geht nur
 * ueber den ganzen Bestand. Sie nannten dabei aber Themen beim Namen —
 * offene Fehlschlaege, veraltete, vorlaeufige, archivierte —, private und
 * gruppen-beschraenkte eingeschlossen. `recall_best_solution` verschweigt
 * sogar, OB es eine solche Lektion gibt (Absage wortgleich mit "not found");
 * ein Name in dieser Liste hob das wieder auf.
 *
 * Deshalb: zaehlen ja, nennen nur, was `teamweitLesbar` ist. `davonVerborgen`
 * sagt, wie viele der Liste nicht genannt werden — die Zahl steht ohnehin in
 * der Gesamtzaehlung, ein fehlender Name ohne Erklaerung wuerde nur verwirren.
 */
export function teamweiteNamen(
  themen: readonly string[],
  nichtTeamweit: ReadonlySet<string>,
  hoechstens: number,
): { namen: string[]; rest: number; davonVerborgen: number } {
  const nennbar = themen.filter((t) => !nichtTeamweit.has(t));
  const namen = nennbar.slice(0, hoechstens);
  return {
    namen,
    rest: themen.length - namen.length,
    davonVerborgen: themen.length - nennbar.length,
  };
}

export async function handleTeamTool(
  name: string,
  args: Record<string, unknown>,
  getConnection: GetConnection,
  apiFetch: ApiFetch,
): Promise<string | null> {
  switch (name) {
    case 'sync_file_changes': {
      const { instance_id, changed_files: rohDateien, git_diff_stat: rohStat, commit_msg: rohMsg } = args as {
        instance_id: string;
        changed_files: string[];
        git_diff_stat?: string;
        commit_msg?: string;
      };
      // Commit-Text und Diff-Zusammenfassung werden abgelegt: Geheimnisse schwaerzen, Verdacht
      // vermerken (schreibtor.ts).
      const tor = fuerEigenenSpeicher({ changed_files: rohDateien, git_diff_stat: rohStat, commit_msg: rohMsg });
      const { changed_files, git_diff_stat, commit_msg } = tor.felder;
      const redis = await getConnection(instance_id);

      // Store file change event in session history
      const changeRecord = {
        ts: new Date().toISOString(),
        files: changed_files,
        commit_msg,
        diff_stat: git_diff_stat?.slice(0, 500),
        ...(tor.verdacht.length ? { verdacht: tor.verdacht } : {}),
      };
      await redis.lpush(kontoSchluessel(redis, 'cachly:session:file_changes'), JSON.stringify(changeRecord));
      await redis.ltrim(kontoSchluessel(redis, 'cachly:session:file_changes'), 0, 99);
      await redis.expire(kontoSchluessel(redis, 'cachly:session:file_changes'), 30 * 86400);

      // Find lessons relevant to the changed files
      const lessonKeys: string[] = [];
      const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((resolve, reject) => {
        lStream.on('data', (batch: string[]) => lessonKeys.push(...batch));
        lStream.on('end', resolve);
        lStream.on('error', reject);
      });

      type Lesson = { topic: string; what_worked: string; outcome: string; file_paths?: string[] };
      const relevant: string[] = [];
      const sfZurueck: Array<Record<string, unknown>> = [];
      const sfRaws = lessonKeys.length > 0 ? await redis.mget(...lessonKeys) : [];
      for (const raw of sfRaws) {
        // Privat, gruppen-beschraenkt oder unlesbar bleibt draussen (teamweitLesbar).
        const lesson = teamweitLesbar<Lesson>(raw, true);
        if (!lesson) continue;
        // Beim Speichern markiert (tuersteher:verdacht): kein Wort davon geht an ein Modell (Beschluss 01.12.2026).
        if (istMarkiert(lesson as { tags?: unknown })) { sfZurueck.push(lesson as unknown as Record<string, unknown>); continue; }
        // Match by file_paths stored in lesson OR by topic keywords matching file name
        const topicWords = lesson.topic.toLowerCase().split(/[:\-_]/);
        const fileMatches = changed_files.some(f => {
          const fname = f.split('/').pop()?.replace(/\.[^.]+$/, '').toLowerCase() ?? '';
          return topicWords.some(w => w.length > 3 && fname.includes(w))
            || textListe(lesson.file_paths).some(lf => f.includes(lf) || lf.includes(f));
        });
        if (fileMatches) {
          const emoji = lesson.outcome === 'success' ? '✅' : '⚠️';
          relevant.push(`  ${emoji} \`${lesson.topic}\` — ${lesson.what_worked.slice(0, 80)}`);
        }
      }

      const lines = [
        `📁 **File sync recorded**: ${changed_files.length} files`,
        commit_msg ? `📝 Commit: "${commit_msg}"` : '',
        '',
        `**Changed:** ${changed_files.slice(0, 8).map(f => `\`${f}\``).join(', ')}${changed_files.length > 8 ? ` +${changed_files.length - 8} more` : ''}`,
        '',
        ...hinweise(tor, 'notiz'),
      ];
      if (relevant.length > 0) {
        lines.push(`🧠 **Relevant brain lessons (${relevant.length}):**`, ...relevant);
      } else {
        lines.push(`💡 No existing lessons match these files yet. Add them with \`learn_from_attempts\`.`);
      }
      if (sfZurueck.length > 0) lines.push(zurueckgehaltenZeile(sfZurueck));
      return lines.filter(Boolean).join('\n');
    }

    // ── team_learn ────────────────────────────────────────────────────────────
    case 'team_learn': {
      const teamGeheimnis = schwaerzeFelder(args as Record<string, unknown>).felder;
      // Personendaten-Filter je Organisation (personendaten-stufe.ts).
      const teamPersonen = await schwaerzePersonendatenLektion(
        teamGeheimnis as Record<string, unknown>,
        String((args as { instance_id?: unknown }).instance_id ?? ''),
        apiFetch,
      );
      const teamFelder = teamPersonen.felder;
      // Tuersteher: markieren, nicht verwerfen (tuersteher.ts).
      const verdacht = pruefeFelder(teamFelder);
      const { instance_id, author, topic, outcome, what_worked, what_failed, severity, file_paths, commands, tags } = teamFelder as {
        instance_id: string; author: string; topic: string; outcome: string;
        what_worked: string; what_failed?: string; severity?: string;
        file_paths?: string[]; commands?: string[]; tags?: string[];
      };
      const tlSicht = (args as { visibility?: unknown }).visibility === 'private' ? 'private' : undefined;
      const tlGruppe = String((args as { group?: unknown }).group ?? '').trim().toLowerCase();
      const tlTeamweit = tlSicht !== 'private' && !tlGruppe;
      if (!author || !topic || !outcome || !what_worked) {
        return '❌ Required: author, topic, outcome, what_worked';
      }
      // 04.11.2026 (team-learn-eingabe): "bogus" als outcome und ein Autor aus Leerzeichen wurden
      // gespeichert und liefen danach als "❌"-Lektion bzw. als leerer Autor durch team_recall.
      if (!['success', 'failure', 'partial'].includes(outcome)) {
        return '❌ outcome must be one of: success, failure, partial';
      }
      if (!author.trim()) return '❌ Required: author (a name or handle, not blank)';
      const iid = instance_id;
      if (!iid) return '❌ instance_id required';

      // W6 enforcement: once governance is active, a viewer (recall-only) cannot
      // store team lessons — contributor+ required. Open teams are unaffected.
      const redisTL = await getConnection(iid);
      const learnDenied = await requireRole(redisTL, iid, author, 'contributor', 'store team lessons');
      if (learnDenied) return learnDenied;

      // Stufe 2: Ein Mitglied schreibt Lektionen nur ueber die API (POST /learn).
      // Sie prueft Rolle und Freigabepflicht und setzt den Autor aus dem Konto.
      const tlUeberApi = istMitglied(redisTL) || (!tlTeamweit && (await holeRolle(iid))?.rooms === true);
      if (tlUeberApi) {
        if (!tlTeamweit && (await holeRolle(iid))?.rooms !== true) {
          return [
            '⚠️ Not saved: the API of this Brain has no private rooms or group rooms yet.',
            'Store it again without `visibility`/`group` if the whole team may see the lesson.',
          ].join('\n');
        }
        return lerneUeberApi(apiFetch, iid, {
          topic, outcome, what_worked, what_failed: what_failed ?? '', severity: severity ?? 'minor',
          file_paths: file_paths ?? [], commands: commands ?? [],
          tags: [...(tags ?? []), 'team', ...(verdacht.length ? [VERDACHT_TAG] : [])],
          author,
          ...(!tlTeamweit ? { visibility: tlSicht ?? 'team', ...(tlGruppe ? { group: tlGruppe } : {}) } : {}),
        }, rolleFuer(redisTL));
      }

      // Store with author attribution via the same learn_from_attempts Redis structure
      const lesson = {
        topic, outcome, what_worked,
        what_failed: what_failed ?? '',
        severity: severity ?? 'minor',
        author,
        file_paths: file_paths ?? [],
        commands: commands ?? [],
        tags: [...(tags ?? []), 'team', ...(verdacht.length ? [VERDACHT_TAG] : [])],
        // 04.11.2026 (team-nan-alter): team_recall liest `ts`; ohne dieses Feld stand "NaNd ago" da.
        // `timestamp` bleibt fuer alte Leser erhalten.
        timestamp: new Date().toISOString(),
        ts: new Date().toISOString(),
        recall_count: 0,
        version: 2,
        ...stempelFuer(null, { topic, tags, file_paths }),
      };

      // P1-1 Lessons-Review: when the org enabled pending-mode, the lesson
      // becomes a proposal (cachly:lesson:proposed:<topic>) instead of landing
      // in the recall keyspace. Default (flag absent) = direct write, as before.
      if (await reviewModeEnabled(redisTL, iid)) {
        return storeLessonProposal(redisTL, topic, lesson);
      }

      await merkeVorfassung(redisTL, topic, JSON.stringify(lesson));
      if (outcome === 'success') {
        await redisTL.set(`cachly:lesson:best:${topic}`, JSON.stringify(lesson));
        // Neuer Text: Klartext-Zusammenfassung des alten Textes weg (beide Schluesselformen).
        await loescheKlartextSchicht(redisTL, topic);
        // Eigener und fremde Prozesse sehen die neue Lektion sofort im Wortbestand (search.ts).
        await meldeBestandsAenderung(redisTL);
        // Vermerk fuer die Vektoren (02.12.2026, Befund Antigravity): dieser Weg schrieb
        // bisher keinen Vektor und keinen Vermerk. Die Lektion blieb fuer immer ohne
        // Bedeutungsteil und konkurrierte in smart_recall nur ueber Woerter, waehrend
        // learn_from_attempts-Lektionen beides hatten. Mit dem Vermerk (wie in brain.ts,
        // learn_from_attempts) holt heileVektorNachtrag die Vektoren beim naechsten smart_recall nach.
        if (hasEmbedProvider()) {
          try {
            await redisTL.sadd(VEKTOR_NACHTRAG, topic);
            await redisTL.sadd(NAME_VEKTOR_NACHTRAG, topic);
            if (EMBED_PROVIDER === 'cachly' || EMBED_PROVIDER === 'ollama') {
              await redisTL.sadd(ZWEIT_VEKTOR_NACHTRAG, topic);
            }
          } catch { /* Der Vermerk darf das Speichern nie kippen. */ }
        }
      }

      return `✅ Team lesson stored by **${author}**: \`${topic}\` (${outcome})\n💡 ${what_worked.slice(0, 120)}${teamPersonen.arten.length ? `\n${personendatenHinweis(teamPersonen.arten)}` : ''}${verdacht.length ? `\n${verdachtsWarnung(verdacht)}` : ''}`;
    }

    // ── team_confirm — knowledge governance (Phase 3) ─────────────────────────
    // A human reviewer endorses a stored lesson. The endorsement raises the
    // lesson's recall ranking (see src/rerank.ts), so trusted, reviewed knowledge
    // surfaces above unreviewed auto-learned entries.
    case 'team_confirm': {
      const { instance_id, topic, reviewer, level, note: rohNotiz = '' } = args as {
        instance_id: string; topic: string; reviewer: string;
        level?: 'senior' | 'peer'; note?: string;
      };
      // Die Anmerkung des Pruefers wird abgelegt und angezeigt: Geheimnisse schwaerzen, Verdacht
      // vermerken (schreibtor.ts).
      const torNotiz = fuerEigenenSpeicher({ note: rohNotiz });
      const note = torNotiz.felder.note;
      if (!instance_id) return '❌ instance_id required';
      if (!topic || !reviewer) return '❌ Required: topic, reviewer';
      const redis = await getConnection(instance_id);
      // W6 enforcement: once governance is active, only reviewer+ may confirm
      // lessons (vision: "nur reviewer dürfen team_confirm"). Open teams are
      // unaffected. A denied confirm returns guidance, never throws.
      const confirmDenied = await requireRole(redis, instance_id, reviewer, 'reviewer', 'confirm team lessons');
      if (confirmDenied) return confirmDenied;
      // Stufe 2: Ein Mitglied bestaetigt ueber die API (POST /lessons/confirm).
      // Der Pruefer ist dort das Konto, kein frei gewaehlter Name.
      if (istMitglied(redis)) {
        return bestaetigeUeberApi(apiFetch, instance_id, {
          topic, ...(level ? { tier: level } : {}), ...(note ? { note: note.slice(0, 280) } : {}),
        }, rolleFuer(redis));
      }
      // Role-aware review level: if the reviewer has an assigned role, that determines
      // weight (admin/reviewer → senior, contributor → peer). The caller can still
      // pass `level` explicitly to override (e.g. a guest reviewer without a role).
      // This prevents self-promotion — you can't claim senior by just passing level="senior".
      // Stufe 2: die Rolle aus der API, wenn sie Rollen kennt (eigeneRolle).
      const assignedRole = await eigeneRolle(redis, instance_id, reviewer);
      const autoLevel = roleToReviewLevel(assignedRole);
      // If the caller explicitly asked for 'peer' on a senior-role reviewer,
      // honour that (downgrade is allowed; upgrade is not — unless they have the role).
      const reviewLevel: 'senior' | 'peer' =
        level === 'peer' ? 'peer'
        : level === 'senior' && hasPermission(assignedRole, 'reviewer') ? 'senior'
        : autoLevel;
      const roleNote = assignedRole
        ? ` (role: ${ROLE_BADGE[assignedRole]} ${assignedRole})`
        : ` (no role assigned — peer weight applied)`;

      const key = `cachly:lesson:best:${topic}`;
      const raw = await redis.get(key);
      const lesson = safeJsonParse<Record<string, unknown> | null>(raw, null);
      if (!lesson) {
        return `📭 No best-solution lesson found for \`${topic}\`.\n\nA lesson must exist (store one with \`team_learn\` / \`learn_from_attempts\`) before it can be confirmed.`;
      }

      // Track distinct reviewers so endorsements can't be inflated by one person.
      const endorsersKey = `cachly:lesson:endorsers:${topic}`;
      const isNewEndorser = (await redis.sadd(endorsersKey, reviewer)) === 1;
      await redis.expire(endorsersKey, 365 * 86400);
      const endorsements = await redis.scard(endorsersKey);

      // Senior beats peer; never downgrade an existing senior review to peer.
      const prevLevel = (lesson.review_level as string) ?? '';
      const effectiveLevel = prevLevel === 'senior' ? 'senior' : reviewLevel;

      const updated = {
        ...lesson,
        reviewed_by: reviewer,
        review_level: effectiveLevel,
        endorsements,
        reviewed_at: new Date().toISOString(),
      };
      await redis.set(key, JSON.stringify(updated));

      // Append an immutable review record for the audit trail.
      const reviewLog = {
        reviewer, level: reviewLevel, note: note.slice(0, 280), ts: new Date().toISOString(),
        ...(torNotiz.verdacht.length ? { verdacht: torNotiz.verdacht } : {}),
      };
      const logKey = `cachly:lesson:reviews:${topic}`;
      await redis.rpush(logKey, JSON.stringify(reviewLog));
      await redis.ltrim(logKey, -50, -1);
      await redis.expire(logKey, 365 * 86400);

      // Governance audit trail (W6): every confirm is recorded brain-wide so an
      // admin can answer "who endorsed what, and when" for compliance.
      await auditLog(redis, instance_id, {
        action: 'team_confirm', actor: reviewer, topic, level: effectiveLevel,
      });

      const badge = effectiveLevel === 'senior' ? '🛡️ senior-reviewed' : '✔️ peer-reviewed';
      const alreadyNote = isNewEndorser ? '' : ` (already endorsed by ${reviewer} — no change to rank)`;
      return `${badge} — \`${topic}\` confirmed by **${reviewer}**${roleNote} (${endorsements} distinct endorsement${endorsements === 1 ? '' : 's'})${alreadyNote}.\n📈 This lesson now ranks higher in \`smart_recall\` / \`team_recall\`.${note ? `\n📝 ${note.slice(0, 200)}` : ''}${hinweise(torNotiz, 'notiz').map(z => `\n${z}`).join('')}`;
    }

    // ── team_recall ───────────────────────────────────────────────────────────
    case 'team_recall': {
      const { instance_id, author, limit: limitRoh = 10 } = args as {
        instance_id: string;
        author?: string;
        limit?: number;
      };
      // 04.11.2026 (team-recall-query): eine KI schreibt hier oft `query` statt `topic` (wie bei
      // smart_recall). Das wurde ignoriert und es kamen alle Lektionen, egal was gefragt war.
      const topic = (args as { topic?: string }).topic
        ?? (typeof (args as { query?: unknown }).query === 'string' ? (args as { query: string }).query : undefined);
      // limit 0, negativ oder Text: sonst "Cannot read properties of undefined (reading 'slice')" bzw. leere Liste.
      const limit = Number.isFinite(Number(limitRoh)) && Number(limitRoh) >= 1 ? Math.floor(Number(limitRoh)) : 10;
      const redis = await getConnection(instance_id);

      const lessonKeys: string[] = [];
      const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((resolve, reject) => {
        lStream.on('data', (batch: string[]) => lessonKeys.push(...batch));
        lStream.on('end', resolve);
        lStream.on('error', reject);
      });

      type TeamLesson = {
        topic: string; outcome: string; what_worked: string;
        ts?: string; timestamp?: string; severity?: string; recall_count?: number;
        author?: string; tags?: string[];
        reviewed_by?: string; review_level?: string; endorsements?: number;
      };
      let lessons: TeamLesson[] = [];
      if (lessonKeys.length > 0) {
        const raws = await redis.mget(...lessonKeys);
        for (const raw of raws) {
          // Bis 09.11.2026 kam hier JEDE Lektion heraus, private und
          // gruppen-beschraenkte eingeschlossen (teamweitLesbar erklaert, warum).
          const l = teamweitLesbar<TeamLesson>(raw, true);
          if (l) lessons.push(l);
        }
      }

      // Filter
      if (topic) {
        const t = topic.toLowerCase();
        lessons = lessons.filter(l =>
          l.topic.toLowerCase().includes(t) ||
          textListe(l.tags).some((tag: string) => tag.toLowerCase().includes(t))
        );
      }
      if (author) {
        const a = author.toLowerCase();
        lessons = lessons.filter(l => l.author?.toLowerCase().includes(a));
      }

      // Beim Speichern als verdaechtig markiert (tuersteher:verdacht): erreicht kein Modell, auch nicht
      // auf ausdruecklichen Abruf (Beschluss 01.12.2026). Eine Zeile statt Thema und Text.
      const zurueckgehalten = lessons.filter((l) => istMarkiert(l));
      lessons = lessons.filter((l) => !istMarkiert(l));
      const zurueckZeile = zurueckgehaltenZeile(zurueckgehalten as unknown as Array<Record<string, unknown>>);

      // Reihenfolge. "popular" (Standard, wie bisher): gepruefte zuerst (senior > peer), dann nach
      // recall_count. "recent": neueste zuerst. 02.12.2026 (Antigravity-Befund): bei "popular" stand eine
      // Lektion mit 111 Abrufen von vor 155 Tagen oben; die Uebergabe von heute (0 Abrufe) kam nie
      // unter die ersten 5. Unbekannter Wert -> "popular", damit kein Aufruf scheitert.
      const sortierung = String((args as { sort?: unknown }).sort ?? '').trim().toLowerCase() === 'recent' ? 'recent' : 'popular';
      const zeitVon = (l: TeamLesson) => {
        const ms = new Date(l.ts ?? l.timestamp ?? '').getTime();
        return Number.isNaN(ms) ? -Infinity : ms; // ohne lesbare Zeit ganz nach hinten
      };
      const reviewRank = (l: TeamLesson) => l.reviewed_by ? (l.review_level === 'senior' ? 2 : 1) : 0;
      lessons.sort(sortierung === 'recent'
        ? (a, b) => (zeitVon(b) - zeitVon(a)) || ((b.recall_count ?? 0) - (a.recall_count ?? 0))
        : (a, b) => (reviewRank(b) - reviewRank(a)) || ((b.recall_count ?? 0) - (a.recall_count ?? 0)));
      lessons = lessons.slice(0, limit);

      if (lessons.length === 0 && zurueckZeile) return zurueckZeile;
      if (lessons.length === 0) {
        // 04.11.2026: Filter nach Autor allein meldete "No lessons in this brain yet" — falsch, das Brain hat Lektionen.
        return topic || author
          ? `📭 No team lessons found for ${[topic && `topic \`${topic}\``, author && `author \`${author}\``].filter(Boolean).join(' and ')}.\n\nAdd lessons with \`team_learn\` (requires an \`author\`).`
          : `📭 No lessons in this brain yet.\n\nAll team members sharing this instance will see lessons here.`;
      }

      const lines = [`👥 **Team Brain** — ${lessons.length} lesson${lessons.length > 1 ? 's' : ''}${sortierung === 'recent' ? ' · newest first' : ''}`, ''];
      for (const l of lessons) {
        const emoji = l.outcome === 'success' ? '✅' : l.outcome === 'partial' ? '⚠️' : '❌';
        const sev = l.severity === 'critical' ? '🔴 ' : l.severity === 'major' ? '🟡 ' : '';
        const reviewBadge = l.reviewed_by
          ? (l.review_level === 'senior' ? ' 🛡️' : ' ✔️')
          : '';
        const authorStr = l.author ? ` · _by ${l.author}_` : '';
        const reviewStr = l.reviewed_by
          ? ` · reviewed by ${l.reviewed_by}${(l.endorsements ?? 0) > 1 ? ` +${(l.endorsements ?? 0) - 1}` : ''}`
          : '';
        const recallStr = (l.recall_count ?? 0) > 0 ? ` · in ${l.recall_count} answers` : '';
        // 04.11.2026 (team-nan-alter): aeltere team_learn-Lektionen tragen nur `timestamp`; ohne
        // lesbare Zeit lassen wir die Altersangabe weg statt "NaNd ago" zu zeigen.
        const zeitMs = new Date(l.ts ?? l.timestamp ?? '').getTime();
        const ago = Math.max(0, Math.round((Date.now() - zeitMs) / 86400000));
        const agoStr = Number.isNaN(zeitMs) ? '' : ago === 0 ? ' · today' : ago === 1 ? ' · yesterday' : ` · ${ago}d ago`;
        lines.push(`${emoji} ${sev}**\`${l.topic}\`**${reviewBadge}${authorStr}${reviewStr}${recallStr}${agoStr}`);
        lines.push(`   ${l.what_worked.slice(0, 120)}`);
        lines.push('');
      }
      if (zurueckZeile) lines.push(zurueckZeile);
      return lines.join('\n');
    }

    // ── team_synthesize — Team Brain Synthesis ────────────────────────────────
    case 'team_synthesize': {
      const { instance_id, topic } = args as { instance_id: string; topic: string };
      const redis = await getConnection(instance_id);

      // Load history list for this topic (all authors' contributions).
      // Nur teamweite Beitraege (12.11.2026): die Synthese ist fuer das ganze
      // Team und soll als kanonische Fassung gespeichert werden — ein privater
      // Beitrag eines Kollegen gehoert nicht hinein.
      const listKey = `cachly:lessons:${topic}`;
      const all = (await redis.lrange(listKey, 0, -1)).filter((r) => teamweitLesbar(r) !== null);
      if (all.length < 2) {
        return `📭 Need at least 2 entries for topic \`${topic}\` to synthesize.\n\nCurrently: ${all.length} entr${all.length === 1 ? 'y' : 'ies'}.\n\nHave team members store lessons via \`learn_from_attempts(topic="${topic}", ...)\`.`;
      }

      type Entry = { outcome: string; what_worked: string; what_failed?: string; author?: string; ts: string; severity?: string };
      const entries: Entry[] = all.map(r => { try { return JSON.parse(r) as Entry; } catch { return null; } }).filter((e): e is Entry => e !== null);

      // Group by outcome
      const successes = entries.filter(e => e.outcome === 'success');
      const failures  = entries.filter(e => e.outcome === 'failure');
      const partials  = entries.filter(e => e.outcome === 'partial');

      const authors = [...new Set(entries.map(e => e.author).filter(Boolean))];
      const hasMultiAuthor = authors.length > 1;

      // Build canonical merged version
      // what_worked: pick the most recent success, or longest for most detail
      const bestSuccess = successes.sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime())[0];
      const whatWorkedCandidates = successes.map(e => e.what_worked).filter(w => w && w.length > 10);
      const canonicalWorked = whatWorkedCandidates.sort((a, b) => b.length - a.length)[0] ?? bestSuccess?.what_worked ?? '';

      // what_failed: union of all unique failure reasons
      const allFailed = [...new Set(
        [...failures, ...partials].map(e => e.what_failed).filter((w): w is string => !!w && w.length > 5)
      )];

      const severities = entries.map(e => e.severity).filter(Boolean);
      const canonicalSeverity = severities.includes('critical') ? 'critical' : severities.includes('major') ? 'major' : 'minor';

      const lines = [
        `🧬 **Team Brain Synthesis: \`${topic}\`**`,
        `_${entries.length} entries from ${authors.length} author${authors.length === 1 ? '' : 's'}${hasMultiAuthor ? ` (${authors.join(', ')})` : ''} · ${successes.length} success · ${failures.length} failure · ${partials.length} partial_`,
        '',
        `**Canonical "what worked":**`,
        `> ${canonicalWorked}`,
        '',
        allFailed.length > 0 ? `**Avoid (combined failures):**` : '',
        ...allFailed.map(f => `> ❌ ${f}`),
        allFailed.length > 0 ? '' : '',
        `**Suggested canonical lesson:**`,
        '```',
        `learn_from_attempts(`,
        `  topic       = "${topic}",`,
        `  outcome     = "success",`,
        `  what_worked = "${canonicalWorked.replace(/"/g, "'")}",`,
        allFailed.length > 0 ? `  what_failed = "${allFailed[0].replace(/"/g, "'")}",` : '',
        `  severity    = "${canonicalSeverity}",`,
        `)`,
        '```',
        '',
        hasMultiAuthor
          ? `💡 _${authors.length} team members contributed to this synthesis. Store the canonical version to replace individual entries._`
          : `💡 _Single author — more value when multiple team members contribute to the same topic._`,
      ].filter(l => l !== undefined).join('\n');
      return lines;
    }

    // ── brain_doctor ──────────────────────────────────────────────────────────
    // ── memory_crystalize ─────────────────────────────────────────────────────
    case 'memory_crystalize': {
      const { instance_id, label: crystalLabel = '' } = args as { instance_id: string; label?: string };
      const redis = await getConnection(instance_id);
      const now = new Date();
      const week = `${now.getFullYear()}-W${String(Math.ceil((now.getDate() - now.getDay() + 10) / 7)).padStart(2, '0')}`;
      const effectiveLabel = crystalLabel || `${now.toISOString().slice(0, 7)} Crystal`;

      // Read session history
      const sessionHistory = await redis.lrange(kontoSchluessel(redis, 'cachly:session:history'), 0, 49);

      // Read all auto-learned lessons
      const allLessonKeys: string[] = [];
      const ls = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((res, rej) => {
        ls.on('data', (b: string[]) => allLessonKeys.push(...b));
        ls.on('end', res);
        ls.on('error', rej);
      });

      type RawLesson = { topic: string; outcome: string; what_worked: string; severity?: string; ts: string; auto_learned?: boolean };
      const allLessons: RawLesson[] = [];
      // Der Kristall wird gespeichert und steht in jedem kuenftigen Briefing. Er fasst auch Lektionen
      // aus der Zeit vor dem Geheimnis-Filter und dem Tuersteher zusammen: markierte und verdaechtige
      // bleiben draussen, Geheimnisse werden vorher geschwaerzt (schreibtor.ts: fuerZusammenfassung).
      let ausgelassen = 0;
      let geschwaerztInLektionen = 0;
      if (allLessonKeys.length > 0) {
        const raws = await redis.mget(...allLessonKeys);
        for (const raw of raws) {
          // Der Kristall steht in jedem kuenftigen Briefing: privat, gruppen-beschraenkt
          // oder unlesbar darf nicht hinein (teamweitLesbar).
          const roh = teamweitLesbar<RawLesson>(raw, true);
          if (!roh) continue;
          const tor = fuerZusammenfassung(roh);
          if (!tor) { ausgelassen++; continue; }
          if (tor.geschwaerzt) geschwaerztInLektionen++;
          allLessons.push(tor.lektion);
        }
      }

      // Group lessons by top-level category
      const categoryMap = new Map<string, RawLesson[]>();
      for (const l of allLessons) {
        const cat = l.topic.split(':')[0] || 'misc';
        if (!categoryMap.has(cat)) categoryMap.set(cat, []);
        categoryMap.get(cat)!.push(l);
      }

      // Build top patterns (most frequent categories with a representative insight)
      const topPatterns: Array<{ category: string; insight: string; count: number }> = [];
      for (const [cat, catLessons] of [...categoryMap.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) {
        const successLessons = catLessons.filter(l => l.outcome === 'success');
        const best = successLessons[0] ?? catLessons[0];
        if (!best) continue;
        topPatterns.push({
          category: cat,
          insight: best.what_worked.slice(0, 120),
          count: catLessons.length,
        });
      }

      const crystal = {
        label: effectiveLabel,
        ts: now.toISOString(),
        session_count: sessionHistory.length,
        lesson_count: allLessons.length,
        top_patterns: topPatterns,
        categories: [...categoryMap.keys()],
        created_from: `${sessionHistory.length} sessions, ${allLessons.length} lessons`,
        ...(ausgelassen > 0 ? { ausgelassen } : {}),
      };

      const crystalJson = JSON.stringify(crystal);
      await redis.set('cachly:crystal:latest', crystalJson);
      await redis.expire('cachly:crystal:latest', 90 * 86400);
      await redis.set(`cachly:crystal:${week}`, crystalJson);
      await redis.expire(`cachly:crystal:${week}`, 365 * 86400);

      const lines = [
        `💎 **Memory Crystal created: ${effectiveLabel}**`,
        ``,
        `📊 Compressed: **${sessionHistory.length} sessions** + **${allLessons.length} lessons** → ${topPatterns.length} top patterns`,
        ``,
        `**Top patterns by category:**`,
        ...topPatterns.slice(0, 6).map(p => `  • **${p.category}** (${p.count}×): ${p.insight.slice(0, 90)}`),
        ``,
        `💡 This crystal will appear in every future \`session_start\` briefing.`,
        `💡 Re-run \`memory_crystalize\` monthly to keep it fresh.`,
        ...(ausgelassen > 0
          ? [``, `⚠ ${ausgelassen} lesson(s) not summarized: flagged as suspicious when saved, or detected today by the Tuersteher (security gate) as an instruction/dangerous command. Check them or save them again.`]
          : []),
        ...(geschwaerztInLektionen > 0
          ? [`🔒 ${geschwaerztInLektionen} lesson(s) contained secrets — redacted before summarizing (the lessons themselves stay unchanged).`]
          : []),
      ];
      return lines.join('\n');
    }

    // ── team_crystallize (W8) ───────────────────────────────────────────────────
    // The team-wide, causal counter to per-user "Dreaming". Where memory_crystalize
    // compresses ONE brain by category, team_crystallize surfaces what a single-user
    // background process structurally cannot: which fixes solved structurally
    // SIMILAR problems across MULTIPLE people. A pattern only crystallizes when ≥2
    // distinct authors converged on it — that cross-person signal is the moat.
    case 'team_crystallize': {
      const { instance_id, min_authors = 2, label: tcLabel = '' } = args as {
        instance_id: string; min_authors?: number; label?: string;
      };
      const redis = await getConnection(instance_id);
      const now = new Date();
      const minAuthors = Math.max(2, Number(min_authors) || 2);

      // Load every best-lesson with its author + tags (the cross-person signal).
      const keys: string[] = [];
      const stream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((res, rej) => {
        stream.on('data', (b: string[]) => keys.push(...b));
        stream.on('end', res);
        stream.on('error', rej);
      });

      type TCLesson = {
        topic: string; outcome: string; what_worked: string; severity?: string;
        author?: string; tags?: string[]; confirm_count?: number; endorsements?: number;
        review_level?: string; ts?: string;
      };
      const lessons: TCLesson[] = [];
      // Wie memory_crystalize: markierte und verdaechtige Lektionen bleiben draussen, Geheimnisse
      // werden vor dem Zusammenfassen geschwaerzt (schreibtor.ts: fuerZusammenfassung).
      let ausgelassen = 0;
      let geschwaerztInLektionen = 0;
      if (keys.length > 0) {
        const raws = await redis.mget(...keys);
        for (const raw of raws) {
          // Wie memory_crystalize: nur, was das ganze Team sehen darf (teamweitLesbar).
          const roh = teamweitLesbar<TCLesson>(raw, true);
          if (!roh || roh.outcome !== 'success' || !roh.author) continue;
          const tor = fuerZusammenfassung(roh);
          if (!tor) { ausgelassen++; continue; }
          if (tor.geschwaerzt) geschwaerztInLektionen++;
          lessons.push(tor.lektion);
        }
      }
      const zusammenfassungsHinweise = [
        ...(ausgelassen > 0
          ? [`⚠ ${ausgelassen} lesson(s) not summarized: flagged as suspicious when saved, or detected today by the Tuersteher (security gate) as an instruction/dangerous command. Check them or save them again.`]
          : []),
        ...(geschwaerztInLektionen > 0
          ? [`🔒 ${geschwaerztInLektionen} lesson(s) contained secrets — redacted before summarizing (the lessons themselves stay unchanged).`]
          : []),
      ];

      // Derive a structural "concept key" for each lesson: the topic namespace plus
      // its most significant problem token, so "db:pool-exhaustion" and
      // "payments:connection-pool" can converge via the shared "pool" concept.
      const STOP = new Set(['the','and','for','with','from','that','this','fix','bug','error','issue','use','via','add','set','team']);
      const conceptOf = (l: TCLesson): string => {
        const [ns, ...rest] = l.topic.split(':');
        // Tags are deliberate concept markers — two people who both tag a lesson
        // "pool" intend the same concept even when their topics differ. Prefer a
        // shared, intentional tag over a topic-derived token. Alphabetically-first
        // significant tag keeps the choice deterministic across authors.
        const sigTags = textListe(l.tags)
          .map(t => t.toLowerCase().trim())
          .filter(t => t.length > 3 && !STOP.has(t))
          .sort();
        if (sigTags.length > 0) return sigTags[0];
        // No usable tag — fall back to the longest topic-tail token.
        const tail = rest.join('-').toLowerCase();
        const tokens = tail.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/)
          .filter(t => t.length > 3 && !STOP.has(t));
        return tokens.sort((a, b) => b.length - a.length || a.localeCompare(b))[0] ?? ns;
      };

      type Cluster = {
        concept: string; authors: Set<string>; lessons: TCLesson[];
        namespaces: Set<string>; bestFix: TCLesson;
      };
      const clusters = new Map<string, Cluster>();
      for (const l of lessons) {
        const concept = conceptOf(l);
        let c = clusters.get(concept);
        if (!c) {
          c = { concept, authors: new Set(), lessons: [], namespaces: new Set(), bestFix: l };
          clusters.set(concept, c);
        }
        c.authors.add(l.author!.toLowerCase());
        c.lessons.push(l);
        c.namespaces.add(l.topic.split(':')[0] || 'misc');
        // Best fix = highest community trust (endorsements > confirm_count), senior-reviewed wins ties.
        const score = (x: TCLesson) => (x.endorsements ?? 0) * 10 + (x.confirm_count ?? 0) + (x.review_level === 'senior' ? 5 : 0);
        if (score(l) > score(c.bestFix)) c.bestFix = l;
      }

      // A pattern crystallizes only when enough DISTINCT people converged on it.
      const crossPerson = [...clusters.values()]
        .filter(c => c.authors.size >= minAuthors)
        .sort((a, b) => (b.authors.size - a.authors.size) || (b.lessons.length - a.lessons.length));

      const patterns = crossPerson.slice(0, 10).map(c => ({
        concept: c.concept,
        author_count: c.authors.size,
        authors: [...c.authors],
        lesson_count: c.lessons.length,
        spans: [...c.namespaces],
        convergent_fix: c.bestFix.what_worked.slice(0, 200),
        fix_topic: c.bestFix.topic,
      }));

      // Persist the team crystal alongside (not overwriting) the per-brain crystal.
      const effectiveLabel = tcLabel || `${now.toISOString().slice(0, 7)} Team Crystal`;
      const crystal = {
        label: effectiveLabel, ts: now.toISOString(), kind: 'team',
        contributors: new Set(lessons.map(l => l.author!.toLowerCase())).size,
        analysed: lessons.length, patterns,
        ...(ausgelassen > 0 ? { ausgelassen } : {}),
      };
      await redis.set('cachly:crystal:team:latest', JSON.stringify(crystal));
      await redis.expire('cachly:crystal:team:latest', 180 * 86400);

      if (patterns.length === 0) {
        return [
          `💠 **Team Crystal — not enough cross-person convergence yet**`,
          ``,
          `Analysed **${lessons.length}** attributed success lessons from **${crystal.contributors}** contributor${crystal.contributors !== 1 ? 's' : ''}, but no concept had **${minAuthors}+ distinct authors** converge on it yet.`,
          ``,
          `This is the one thing a per-user memory can't build — it needs your team to accumulate shared, attributed lessons.`,
          `Keep using \`learn_from_attempts(author="...")\` / \`team_learn\`; re-run as the team grows.`,
          ...(zusammenfassungsHinweise.length ? ['', ...zusammenfassungsHinweise] : []),
        ].join('\n');
      }

      const lines = [
        `💠 **Team Crystal created: ${effectiveLabel}**`,
        ``,
        `🧬 **${patterns.length} cross-person pattern${patterns.length !== 1 ? 's' : ''}** — fixes that ${minAuthors}+ teammates independently converged on.`,
        `_Compressed from ${lessons.length} attributed lessons across ${crystal.contributors} contributors. This is the team-wide, causal layer a per-user "Dreaming" process structurally cannot produce._`,
        ``,
      ];
      for (const p of patterns.slice(0, 6)) {
        const spanNote = p.spans.length > 1 ? ` · spans ${p.spans.map(s => `\`${s}\``).join(', ')}` : '';
        lines.push(
          `### 🧩 \`${p.concept}\` — ${p.author_count} people converged${spanNote}`,
          `**Convergent fix** (from \`${p.fix_topic}\`): ${p.convergent_fix}`,
          `**Who solved it together:** ${p.authors.map(a => `@${a}`).join(', ')} _(ask them — they've each hit this)_`,
          ``,
        );
      }
      lines.push(
        `---`,
        `💡 Surfaces in \`crystal_view\` and onboarding. Re-run \`team_crystallize\` monthly.`,
        ...(zusammenfassungsHinweise.length ? ['', ...zusammenfassungsHinweise] : []),
      );
      return lines.join('\n');
    }

    case 'brain_doctor': {
      const { instance_id, workspace_path: drWorkspacePath = '', cwd: drCwd = '' } = args as { instance_id: string; workspace_path?: string; cwd?: string };
      const redis = await getConnection(instance_id);
      const issues: string[] = [];
      const checks: string[] = [];

      // Count lessons
      const lessonKeys: string[] = [];
      const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((resolve, reject) => {
        lStream.on('data', (batch: string[]) => lessonKeys.push(...batch));
        lStream.on('end', resolve);
        lStream.on('error', reject);
      });

      // Count context
      let ctxCount = 0;
      const ctxStream = redis.scanStream({ match: kontoSchluessel(redis, 'cachly:ctx:*'), count: 200 });
      await new Promise<void>((resolve, reject) => {
        ctxStream.on('data', (batch: string[]) => {
          ctxCount += batch.filter((k: string) => !k.endsWith(':meta')).length;
        });
        ctxStream.on('end', resolve);
        ctxStream.on('error', reject);
      });

      // Load lessons for analysis
      type DrLesson = {
        topic: string; outcome: string; recall_count?: number; ts: string;
        verified_at?: string; severity?: string; audit_trail?: unknown[];
      };
      const lessons: DrLesson[] = [];
      // Gezaehlt wird alles, genannt nur, was das ganze Team sehen darf (teamweiteNamen).
      const nichtTeamweit = new Set<string>();
      if (lessonKeys.length > 0) {
        const raws = await redis.mget(...lessonKeys);
        for (const raw of raws) {
          const l = safeJsonParse<DrLesson | null>(raw ?? null, null);
          if (l) {
            lessons.push(l);
            if (!teamweitLesbar(raw)) nichtTeamweit.add(l.topic);
          }
        }
      }
      const nenne = (liste: DrLesson[]): string => {
        const { namen, davonVerborgen } = teamweiteNamen(liste.map((l) => l.topic), nichtTeamweit, 3);
        const teile = namen.map((t) => `\`${t}\``);
        if (davonVerborgen > 0) teile.push(`${davonVerborgen} private or group-only, not named`);
        return teile.join(', ');
      };

      // Last session
      const lastSessionRaw = await redis.get(kontoSchluessel(redis, 'cachly:session:last'));
      const lastSession = safeJsonParse<{ ts: string; summary: string } | null>(lastSessionRaw, null);

      // Open failures
      const openFailures = lessons.filter(l => l.outcome === 'failure' || l.outcome === 'partial');
      // Unused lessons (never recalled)
      const unusedLessons = lessons.filter(l => (l.recall_count ?? 0) === 0);
      // Critical lessons
      const criticalLessons = lessons.filter(l => l.severity === 'critical');
      // Confidence decay analysis.
      // calculateConfidence haelt AN den Grenzwerten an: ab CONFIDENCE_WARN_DAYS genau
      // CONFIDENCE_WARN_VALUE, ab CONFIDENCE_STALE_DAYS genau CONFIDENCE_STALE_VALUE. Darum
      // `<=`. Bis 0.10.269 stand hier `<`: "stale" war nie erreichbar, und 10 Tage alte
      // Lektionen liefen als "aging", 5 bis 10 Tage alte gar nicht. Das Abzeichen beim Abruf
      // (confidence.ts, grundBadge) zeigt STALE ab 10 Tagen; hier gilt jetzt dieselbe Grenze.
      const staleLessons  = lessons.filter(l => l.outcome === 'success' && calculateConfidence(l) <= CONFIDENCE_STALE_VALUE);
      const warnLessons   = lessons.filter(l => l.outcome === 'success' && calculateConfidence(l) > CONFIDENCE_STALE_VALUE && calculateConfidence(l) <= CONFIDENCE_WARN_VALUE);
      const withAudit     = lessons.filter(l => (l.audit_trail ?? []).length > 1);
      // Team lessons
      type DrLessonWithAuthor = DrLesson & { author?: string };
      const teamLessons = (lessons as DrLessonWithAuthor[]).filter(l => l.author);
      const uniqueAuthors = new Set((lessons as DrLessonWithAuthor[]).map(l => l.author).filter(Boolean));
      // Effective IQ boost: total recalls / lessons (how much the brain actually helped)
      const totalRecalls = lessons.reduce((sum, l) => sum + (l.recall_count ?? 0), 0);
      const iqBoostPct = lessons.length > 0 ? Math.min(100, Math.round((totalRecalls / lessons.length) * 10)) : 0;

      // ── Deckung des Bedeutungsabgleichs ─────────────────────────────────
      //
      // Gemessen am 20.08.2026 gegen die Produktion: `cachly:lesson:vec:*` war
      // LEER — 0 Vektoren bei 506 Lektionen. Damit lief der Bedeutungsabgleich
      // dort nie: `brain.ts` steigt bei `vektorbestand.groesse === 0` aus und
      // faellt auf den reinen Wortabgleich zurueck.
      //
      // Von aussen war dieser Zustand von "alles in Ordnung" nicht zu
      // unterscheiden — die Suche lieferte weiter Ergebnisse, nur schlechtere.
      // Genau das ist die Fehlerklasse "Stille wird als gruen gebucht": es gab
      // eine Zahl fuer alles Moegliche, aber keine fuer DAS.
      const zaehleSchluessel = async (muster: string): Promise<number> => {
        let n = 0;
        const st = redis.scanStream({ match: muster, count: 200 });
        await new Promise<void>((resolve, reject) => {
          st.on('data', (batch: string[]) => { n += batch.length; });
          st.on('end', resolve);
          st.on('error', reject);
        });
        return n;
      };
      const vektorZahl = await zaehleSchluessel('cachly:lesson:vec:*');
      const namensZahl = await zaehleSchluessel('cachly:lesson:vecname:*');
      const eingangZahl = await zaehleSchluessel('cachly:lesson:eing:*');
      const pfadZahl = await zaehleSchluessel('cachly:lesson:pfad:*');
      // Karte cgf6kcyrg02s: das Zweitmodell sortiert erst ab 80 % Deckung mit.
      // Darunter ist es AUS — und von aussen nicht von 'an' zu unterscheiden.
      const zweitZahl = await zaehleSchluessel('cachly:lesson:vec2:*');
      const zweitDeckungPct = vektorZahl > 0 ? Math.round((zweitZahl / vektorZahl) * 100) : 0;
      if (vektorZahl > 0) {
        checks.push(zweitDeckungPct >= 80
          ? `✅ **Second-model coverage: ${zweitDeckungPct}%** — ${zweitZahl} of ${vektorZahl} embedded lessons also carry the second-model vector; the second ranking feature is ON`
          : `🟡 **Second-model coverage: ${zweitDeckungPct}%** — ${vektorZahl - zweitZahl} lessons still lack the second-model vector; the second ranking feature stays OFF below 80% and backfills three lessons per recall`);
      }
      // Ausstehende Nachtraege (21.10.2026): Vektoren, deren Schreiben scheiterte
      // und die beim naechsten Schreiben oder Lesen nachgeholt werden. Faellt die
      // Zahl nicht, heilt nichts — dann fehlt Schreib- oder Leseverkehr.
      // smembers statt scard: die Sets sind klein, und der Test-Ersatz kennt scard nicht.
      const offen = await Promise.all([VEKTOR_NACHTRAG, NAME_VEKTOR_NACHTRAG, ZWEIT_VEKTOR_NACHTRAG]
        .map((s) => redis.smembers(s).then((m) => m.length).catch(() => 0)));
      if (offen.some((n) => n > 0)) {
        checks.push(`🟡 **Vector backfill pending:** ${offen[0]} full-text, ${offen[1]} topic-name, `
          + `${offen[2]} second-model — retried on the next write or recall`);
      }
      // Die Zahl, die sagt, ob das Brain vollstaendig ist: Lektionen mit
      // Volltext-Vektor, aber OHNE Namens-Vektor. Davon sind `offen[1]` vorgemerkt
      // und heilen von selbst; der Rest stammt aus der Zeit vor dem Nachtrag
      // (0.10.214) und hat keinen Vermerk — ihn holt nichts nach.
      if (vektorZahl > 0) {
        const namenFehlt = Math.max(0, vektorZahl - namensZahl);
        const ohneVermerk = Math.max(0, namenFehlt - offen[1]);
        if (namenFehlt === 0) {
          checks.push(`✅ **Topic-name coverage: 100%** — all ${vektorZahl} embedded lessons carry a topic-name vector`);
        } else {
          checks.push(`🟡 **Topic-name coverage: ${Math.round((namensZahl / vektorZahl) * 100)}%** — ${namenFehlt} of ${vektorZahl} embedded lessons lack a topic-name vector `
            + `(${Math.min(namenFehlt, offen[1])} queued and healed on the next write or recall`
            + (ohneVermerk > 0 ? `, ${ohneVermerk} older ones not queued and not healed automatically` : '') + ')');
        }
      }
      const deckung = lessonKeys.length > 0
        ? Math.round((vektorZahl / lessonKeys.length) * 100)
        : 100;
      const urteil = beurteileDeckung(lessonKeys.length, vektorZahl);

      if (lessonKeys.length > 0) {
        if (urteil === 'aus') {
          issues.push(
            'semantic search is OFF: not a single lesson has an embedding '
            + `(0 of ${lessonKeys.length}). Recall falls back to keyword matching only. `
            + 'Fix: run the backfill (sdk/mcp/src/eingaenge-nachruesten.ts).',
          );
          checks.push(`🔴 **Semantic search: OFF** — 0 of ${lessonKeys.length} lessons have an embedding`);
        } else if (urteil === 'luecke') {
          issues.push(
            `only ${deckung}% of lessons have an embedding (${vektorZahl} of ${lessonKeys.length}) — `
            + 'the rest can never be found by meaning.',
          );
          checks.push(`🟡 **Semantic coverage: ${deckung}%** — ${lessonKeys.length - vektorZahl} lessons without an embedding`);
        } else {
          checks.push(
            `✅ **Semantic coverage: ${deckung}%** — ${vektorZahl} full-text, `
            + `${namensZahl} topic-name, ${eingangZahl} with error-text entries`
            + (pfadZahl > 0 ? `, ${pfadZahl} with learned question paths` : ''),
          );
          // Die Trampelpfade sind das einzige, was MIT DER NUTZUNG waechst.
          // Steht die Zahl auf null, obwohl schon lange gesucht wird, lernt
          // das Gedaechtnis nichts dazu — das ist eine eigene Auskunft.
          if (pfadZahl === 0 && lessonKeys.length >= 20) {
            checks.push(
              '💤 **No learned question paths yet** — a question that finds the same '
              + 'lesson twice becomes its own entry. Needs repeated real use.',
            );
          }
        }
      }

      // Die GRUENDE zu den Luecken (Karte hcg8neyut0kd): Der Schreibpfad
      // vermerkt Aussetzer seit 26.08. dauerhaft in Valkey (meldeUndVermerke)
      // — vorher lebten sie nur im Prozess-Speicher und jeder Neustart
      // loeschte das Warum. Der Doctor zaehlte Luecken, konnte aber nie sagen,
      // WOHER sie kamen. Jetzt stehen Grund, Anzahl und letzter Zeitpunkt
      // direkt neben der Deckungszahl.
      try {
        const vermerke = await leseVermerke(redis);
        for (const v of vermerke ?? []) {
          // Englisch erklaert statt interner deutscher Schluessel (ki-10, 04.11.2026).
          const einzelheit = aussetzerEinzelheit(v.text);
          checks.push(
            `⚠️ **Failure noted:** ${aussetzerErklaerung(v.grund)} — ${v.anzahl}× (last: ${v.zuletzt})`
            + (einzelheit ? ` · ${einzelheit}` : ''),
          );
          issues.push(`failures recorded (${v.anzahl}×): ${aussetzerErklaerung(v.grund)} — see the check above.`);
        }
      } catch {
        // Vermerke sind Auskunft, kein Gate — ein Lesefehler hier darf den
        // Doctor nicht kippen (dieselbe Regel wie beim stillen Rueckfall des
        // Kartenbezug-Waechters: Auskunftswege duerfen nie selbst ausfallen).
      }

      // Quality score (0-100)
      let score = 50;
      if (lessonKeys.length >= 5)  score += 10;
      if (lessonKeys.length >= 20) score += 10;
      if (ctxCount >= 3)           score += 10;
      if (ctxCount >= 10)          score += 5;
      if (lastSession)             score += 10;
      if (openFailures.length === 0) score += 5;
      const unusedRatio = lessons.length > 0 ? unusedLessons.length / lessons.length : 0;
      if (unusedRatio < 0.5)       score += 10;
      if (staleLessons.length === 0) score += 5;
      if (uniqueAuthors.size >= 2) score += 5; // team collaboration bonus
      // Ohne Einbettungen laeuft die halbe Suche nicht — das darf keine
      // Randnotiz sein, sondern muss die Zahl druecken, die oben steht.
      if (urteil !== 'gut') score -= 20;
      score = Math.max(0, Math.min(100, score));

      const scoreEmoji = score >= 80 ? '🟢' : score >= 50 ? '🟡' : '🔴';
      const iqEmoji = iqBoostPct >= 50 ? '🚀' : iqBoostPct >= 20 ? '📈' : '💤';

      checks.push(`${scoreEmoji} **Brain Quality Score: ${score}/100**`);
      checks.push(`${iqEmoji} **Effective IQ Boost: ${iqBoostPct}%** (${totalRecalls} recalls across ${lessons.length} lessons)`);
      // ── Karte 0u9s8qoopwhr: Rang-Abstand der letzten Abrufe ─────────────
      // Wenn Rang 1 und Rang 5 gleich scoren, rankt nichts mehr. Die Schwelle
      // 0,05 ist VORLAEUFIG (uebernommen aus Mudassir Khans Vorschlag) und wird
      // nach der Kontrollprobe 20 vs. 2.000 Lektionen an eigenen Instanzen
      // festgelegt — bis dahin warnt sie nur, sie urteilt nicht.
      try {
        const spreadRaw = await redis.lrange('cachly:recall:spread', 0, 199);
        const spreads = spreadRaw
          .map((e) => safeJsonParse<{ spread?: number } | null>(e, null)?.spread)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        if (spreads.length === 0) {
          checks.push('📏 **Rank spread:** not measured yet — recorded from the next `smart_recall` on (score gap rank 1 → rank 5).');
        } else {
          const mittel = spreads.reduce((a, b) => a + b, 0) / spreads.length;
          const flach = spreads.filter((v) => v < 0.05).length;
          const text = `mean ${mittel.toFixed(3)} over ${spreads.length} recall${spreads.length === 1 ? '' : 's'} (${flach} flat, < 0.05)`;
          if (spreads.length >= 20 && mittel < 0.05) {
            checks.push(`🟡 **Rank spread: ${text}** — ranking has stopped separating hits; provisional threshold, see card 0u9s8qoopwhr`);
            issues.push('Rank spread is flat: the top hits score alike. Check whether the store has grown past what the ranking separates (near-duplicates, one embedding for everything).');
          } else {
            checks.push(`📏 **Rank spread:** ${text}`);
          }
        }
      } catch { /* Kennzahl fehlt, Doctor laeuft weiter */ }

      checks.push(`📚 **Lessons:** ${lessonKeys.length} (${criticalLessons.length} critical · ${withAudit.length} with audit trail · ${teamLessons.length} from team)`);
      checks.push(`💾 **Context entries:** ${ctxCount}`);
      checks.push(`🎯 **Confidence:** ${lessons.length - staleLessons.length - warnLessons.length} fresh · ${warnLessons.length} warn · ${staleLessons.length} stale`);
      checks.push(`⏱️ **Decay config:** warn after ${CONFIDENCE_WARN_DAYS}d · stale after ${CONFIDENCE_STALE_DAYS}d`);
      checks.push(formatiereBauabdruck(bauabdruck));

      // ── Was tut der Speicher WIRKLICH ────────────────────────────────────
      //
      // Neu am 20.08.2026. Bis dahin meldete brain_doctor, wie viele Lektionen
      // da sind — aber nicht, ob der Speicher sie behaelt. Eine Instanz lief
      // monatelang auf `allkeys-lru` und haette bei Platzmangel die aeltesten
      // Lektionen still geloescht. Der Code war seit April richtig; ein
      // Container behaelt aber den Startbefehl, mit dem er erzeugt wurde.
      //
      // Ein Test beweist die Absicht. Diese Zeilen messen den Zustand.
      try {
        const info = await redis.info('memory');
        let richtlinie: string | null = null;
        // Stufe 2: Ein Mitglied darf CONFIG nicht (ACL -@admin). Es liest die
        // Richtlinie aus INFO memory (Feld maxmemory_policy), statt abgewiesen zu werden.
        if (istMitglied(redis)) {
          richtlinie = /^maxmemory_policy:(\S+)/m.exec(String(info))?.[1] ?? null;
        } else {
          try {
            const cfg = await redis.config('GET', 'maxmemory-policy') as unknown as string[];
            richtlinie = Array.isArray(cfg) && cfg.length > 1 ? String(cfg[1]) : null;
          } catch {
            // CONFIG GET ist auf manchen verwalteten Speichern gesperrt. Dann
            // bleibt richtlinie null — und beurteileSpeicher sagt "nicht
            // gemessen" statt "in Ordnung".
            richtlinie = null;
          }
        }
        const lage = {
          benutzt: zahlAusInfo(info, 'used_memory'),
          grenze: zahlAusInfo(info, 'maxmemory'),
          richtlinie,
        };
        for (const u of beurteileSpeicher(lage)) {
          const zeichen = u.art === 'fehler' ? '🔴' : u.art === 'hinweis' ? '🟡' : u.art === 'ungemessen' ? '⚪' : '🟢';
          const zeile = `${zeichen} **Storage:** ${u.text}`;
          if (u.art === 'fehler' || u.art === 'ungemessen') issues.push(zeile); else checks.push(zeile);
        }
      } catch {
        // Auch das Scheitern der Messung ist eine Nachricht, keine Stille.
        issues.push('⚪ **Storage:** state could not be read — unknown whether this store silently deletes when it is full.');
      }
      if (uniqueAuthors.size >= 2) {
        checks.push(`👥 **Team:** ${uniqueAuthors.size} contributors (${[...uniqueAuthors].join(', ')})`);
      }

      // Stale index detection
      try {
        const lastIndexRaw = await redis.get('cachly:index:last_run');
        if (lastIndexRaw) {
          const lastIndexAge = Math.round((Date.now() - new Date(lastIndexRaw).getTime()) / 86_400_000);
          if (lastIndexAge > 7) {
            issues.push(`🔄 Index is ${lastIndexAge}d stale — run \`index_project\` to re-sync semantic search`);
          } else {
            checks.push(`🗂️ **Semantic index:** ${lastIndexAge}d old (fresh)`);
          }
        } else {
          issues.push(`💡 No semantic index — run \`index_project(dir="<your-src>")\` to enable semantic search`);
        }
      } catch { /* non-critical */ }

      // Memory crystal status
      try {
        const crystalRaw = await redis.get('cachly:crystal:latest');
        if (crystalRaw) {
          const crystal = JSON.parse(crystalRaw) as { ts: string; label: string };
          const crystalAge = Math.round((Date.now() - new Date(crystal.ts).getTime()) / 86_400_000);
          checks.push(`💎 **Memory Crystal:** ${crystal.label} (${crystalAge}d ago)`);
          if (crystalAge > 30) issues.push(`💡 Memory Crystal is ${crystalAge}d old — re-run \`memory_crystalize\` to compress new sessions`);
        } else if (lessonKeys.length >= 10) {
          issues.push(`💡 ${lessonKeys.length} lessons but no Memory Crystal — run \`memory_crystalize\` to compress wisdom`);
        }
      } catch { /* non-critical */ }

      // openclaw cross-promo (check package.json in workspace)
      if (drWorkspacePath) {
        try {
          const pkgPath = drWorkspacePath.replace(/\/$/, '') + '/package.json';
          const pkgRaw = readFileSync(pkgPath, 'utf-8');
          const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
          const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
          const hasLLMDep = ['openai', '@anthropic-ai/sdk', '@google/generative-ai', 'mistralai', 'cohere-ai'].some(d => d in allDeps);
          const hasOpenclaw = '@cachly-dev/openclaw' in allDeps;
          if (hasLLMDep && !hasOpenclaw) {
            issues.push(`💡 **openclaw missing:** you use LLM APIs (${Object.keys(allDeps).filter(d => ['openai','@anthropic-ai/sdk'].includes(d)).join(', ')}) but not \`@cachly-dev/openclaw\``);
            issues.push(`   → \`npm install @cachly-dev/openclaw\` cuts LLM costs 60–90% with 3 lines of code`);
          } else if (hasOpenclaw) {
            checks.push(`✅ **@cachly-dev/openclaw installed** (LLM cost caching active)`);
          }
        } catch { /* no package.json or unreadable */ }
      }

      // ── Regeldateien (regel-hygiene.ts) ──────────────────────────────────
      //
      // Der Doctor las bisher nur den Speicher. Die Dateien, die den Agenten
      // steuern, sah er nie: ein Schluessel in CLAUDE.md, ein versteckter
      // Befehl im HTML-Kommentar, zwei Regeldateien ohne Bezug. Sechs feste
      // Dateien, nur lesen, kein Netz, nie ein Schluesselwert in der Ausgabe.
      //
      // Im Mehrmandanten-Betrieb (HTTP) laeuft der Server auf FREMDEM Boden:
      // der Pfad kaeme vom Client, gelesen wuerde die Platte des Servers. Dort
      // entfaellt die Pruefung ganz, auch ohne Pfad (kein Rueckfall auf cwd).
      //
      // Ohne ausdruecklichen Pfad gilt das Arbeitsverzeichnis, aber nie das
      // Heimverzeichnis oder eine Laufwerks-Wurzel (index-ordner.ts): Dort sind
      // .cursor/mcp.json und .gemini/settings.json die GLOBALEN Dateien des
      // Nutzers, keine des Projekts. Ein genannter Pfad gilt immer.
      if (!istMehrmandant()) {
        try {
          const genannt = drWorkspacePath || drCwd;
          const wurzel = genannt || process.env.CACHLY_WORKSPACE || process.cwd();
          if (genannt || !indexSperre(wurzel)) {
            const rh = regelHygieneZeilen(pruefeRegeldateien(leseRegeldateien(wurzel)));
            checks.push(...rh.gesund);
            issues.push(...rh.massnahmen);
          }
        } catch { /* Auskunft, kein Gate: ein Lesefehler kippt den Doctor nicht */ }
      }

      if (lastSession) {
        const ageMin = Math.round((Date.now() - new Date(lastSession.ts).getTime()) / 60000);
        const ageStr = ageMin < 60 ? `${ageMin}m` : ageMin < 1440 ? `${Math.round(ageMin / 60)}h` : `${Math.round(ageMin / 1440)}d`;
        checks.push(`🕐 **Last session:** ${ageStr} ago`);
      } else {
        issues.push('❌ No session history — call `session_start` + `session_end` to start tracking');
      }

      if (lessonKeys.length === 0) {
        issues.push('❌ No lessons — call `learn_from_attempts` after solving bugs');
      } else if (lessonKeys.length < 5) {
        issues.push(`💡 Only ${lessonKeys.length} lessons — add more after each problem solved`);
      }

      if (iqBoostPct === 0 && lessons.length >= 5) {
        issues.push(`💤 **IQ Boost is 0%** — lessons exist but are never recalled. Use \`recall_best_solution\` BEFORE tasks.`);
      }

      if (ctxCount === 0) {
        issues.push('💡 No context — use `remember_context` to cache architecture docs, ADRs, etc.');
      }

      if (openFailures.length > 0) {
        issues.push(`⚠️ ${openFailures.length} unresolved failure${openFailures.length > 1 ? 's' : ''}: ${nenne(openFailures)}`);
      }

      if (staleLessons.length > 0) {
        issues.push(`🔴 ${staleLessons.length} STALE lesson${staleLessons.length > 1 ? 's' : ''} (${CONFIDENCE_STALE_DAYS}d+ since written or checked, confidence ${CONFIDENCE_STALE_VALUE * 100}%): ${nenne(staleLessons)}`);
        issues.push(`   → Re-run each check, then confirm with \`lesson_verified\` (recalling does not reset the clock)`);
      }

      if (warnLessons.length > 0) {
        issues.push(`⚠️ ${warnLessons.length} lesson${warnLessons.length > 1 ? 's' : ''} aging (${CONFIDENCE_WARN_DAYS}d+): ${nenne(warnLessons)}`);
      }

      if (unusedRatio > 0.7 && lessons.length > 5) {
        issues.push(`💡 ${unusedLessons.length} lessons never recalled — verify topics match your workflow`);
      }

      const divider = '─'.repeat(48);
      const lines = [
        `🩺 **Brain Doctor**`,
        `\`${divider}\``,
        '',
        '**📊 Health Checks**',
        ...checks.map(c => '  ' + c),
        '',
      ];
      if (issues.length > 0) {
        lines.push(`**🔧 Action Items** (${issues.length} issue${issues.length > 1 ? 's' : ''})`);
        issues.forEach((item, idx) => lines.push(`  ${idx + 1}. ${item}`));
        lines.push('');
        // brain_doctor liest nur und aendert nichts; "Fix" klang nach Selbstreparatur (ki-10, 04.11.2026).
        lines.push(`_brain_doctor only reports and changes nothing. Act on the items above, then run it again to check._`);
      } else {
        lines.push('**✅ All checks passed** — Brain is healthy!');
        lines.push('');
        lines.push('_Keep the brain sharp: `session_start` → work → `learn_from_attempts` → `session_end`_');
      }
      return lines.join('\n');
    }

    // ── brain_hygiene — autonomous Brain maintenance sweep ────────────────────
    //
    // Runs a full lesson sweep and applies three automated hygiene rules:
    //
    //  1. Decay flagging: lessons where confidence < PROVISIONAL_THRESHOLD
    //     (default 0.5) are marked state="provisional". They still appear in
    //     smart_recall with a ⚠️ badge but callers know to re-verify.
    //
    //  2. Archival: lessons that are provisional AND have recall_count < 2 AND
    //     are older than ARCHIVE_DAYS (default 30) are moved to state="archived".
    //     Archiving is a label, not a removal: archived lessons STILL appear
    //     in smart_recall and recall_best_solution (no read path filters on
    //     state). Decision 23.11.2026: a sweep that only counts recalls and
    //     age must not hide knowledge nobody judged wrong. Taking a lesson out
    //     of recall is a human act with a reason: "mark as wrong" in the
    //     dashboard (cachly:withdrawn:*, PR #1196).
    //
    //  3. Contradiction auto-resolution: when the same topic has both a failure
    //     and a success lesson, and the success has recall_count ≥ 3× the
    //     failure's recall_count, the failure lesson is archived automatically.
    //     The resolution is recorded in both lessons' audit_trail.
    //
    // dry_run=true (default false) reports what would change without writing.
    case 'brain_hygiene': {
      const {
        instance_id,
        dry_run = false,
        provisional_threshold = 0.5,
        archive_days = 30,
      } = args as {
        instance_id: string;
        dry_run?: boolean;
        provisional_threshold?: number;
        archive_days?: number;
      };

      const redis = await getConnection(instance_id);

      // ── Load all lessons ──────────────────────────────────────────────────
      type HygieneLesson = {
        topic: string;
        outcome: string;
        what_worked?: string;
        what_failed?: string;
        recall_count?: number;
        ts: string;
        verified_at?: string;
        severity?: string;
        state?: string; // 'active' | 'provisional' | 'archived'
        audit_trail?: Array<{ ts: string; action: string; prev_state?: string }>;
        [k: string]: unknown;
      };

      const lessonKeys: string[] = [];
      const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((resolve, reject) => {
        lStream.on('data', (batch: string[]) => lessonKeys.push(...batch));
        lStream.on('end', resolve);
        lStream.on('error', reject);
      });

      if (lessonKeys.length === 0) {
        return '🧹 **Brain Hygiene** — no lessons found. Nothing to sweep.';
      }

      const rawValues = await redis.mget(...lessonKeys);
      const lessons: (HygieneLesson & { _key: string })[] = [];
      // Gepflegt wird alles, genannt nur, was das ganze Team sehen darf (teamweiteNamen).
      const nichtTeamweit = new Set<string>();
      for (let i = 0; i < lessonKeys.length; i++) {
        const raw = rawValues[i];
        const l = safeJsonParse<HygieneLesson | null>(raw ?? null, null);
        if (l) {
          lessons.push({ ...l, _key: lessonKeys[i] });
          if (!teamweitLesbar(raw)) nichtTeamweit.add(l.topic);
        }
      }

      const nowMs = Date.now();
      const provisionalKeys: string[] = [];
      const archivedKeys: string[] = [];
      const conflictResolutions: { topic: string; text: string }[] = [];
      const updates = new Map<string, HygieneLesson>(); // key → updated lesson

      // ── Rule 1 + 2: decay flagging + archival ─────────────────────────────
      for (const lesson of lessons) {
        const currentState = lesson.state ?? 'active';
        if (currentState === 'archived') continue; // already done

        const conf = calculateConfidence(lesson);
        const refMs = new Date(lesson.verified_at ?? lesson.ts).getTime();
        const ageDays = (nowMs - refMs) / 86400000;

        if (conf <= provisional_threshold) {
          const recallCount = lesson.recall_count ?? 0;
          const shouldArchive =
            currentState === 'provisional' &&
            recallCount < 2 &&
            ageDays > archive_days;

          if (shouldArchive) {
            archivedKeys.push(lesson.topic);
            if (!dry_run) {
              const updated: HygieneLesson = {
                ...lesson,
                state: 'archived',
                audit_trail: [
                  ...(lesson.audit_trail ?? []),
                  { ts: new Date().toISOString(), action: 'archived', prev_state: 'provisional' },
                ],
              };
              updates.set(lesson._key, updated);
            }
          } else if (currentState === 'active') {
            provisionalKeys.push(lesson.topic);
            if (!dry_run) {
              const updated: HygieneLesson = {
                ...lesson,
                state: 'provisional',
                audit_trail: [
                  ...(lesson.audit_trail ?? []),
                  { ts: new Date().toISOString(), action: 'flagged_provisional', prev_state: 'active' },
                ],
              };
              updates.set(lesson._key, updated);
            }
          }
        }
      }

      // ── Rule 3: orphan-failure cleanup ────────────────────────────────────
      // Each topic has exactly one `best` lesson (upsert-on-write model).
      // A failure lesson that was never recalled (recall_count === 0) and is
      // older than archive_days days represents an unresolved one-off error
      // that no one ever found useful. Archive it to keep the recall surface clean.
      for (const lesson of lessons) {
        const currentState = lesson.state ?? 'active';
        if (currentState === 'archived') continue;
        // Skip if Rule 1/2 already scheduled archival for this key.
        if (updates.has(lesson._key) && (updates.get(lesson._key) as HygieneLesson).state === 'archived') continue;
        if (lesson.outcome !== 'failure') continue;
        const recallCount = lesson.recall_count ?? 0;
        if (recallCount > 0) continue; // still useful
        const refMs = new Date(lesson.verified_at ?? lesson.ts).getTime();
        const ageDays = (nowMs - refMs) / 86400000;
        if (ageDays <= archive_days) continue;

        // Remove from provisionalKeys if Rule 1 already staged it — Rule 3 wins with archived.
        const provIdx = provisionalKeys.indexOf(lesson.topic);
        if (provIdx !== -1) provisionalKeys.splice(provIdx, 1);

        conflictResolutions.push({
          topic: lesson.topic,
          text: `${lesson.topic} (failure, never recalled, ${Math.round(ageDays)}d old)`,
        });
        if (!dry_run) {
          const base = updates.get(lesson._key) ?? lesson;
          const updated: HygieneLesson = {
            ...base,
            state: 'archived',
            audit_trail: [
              ...((base as HygieneLesson).audit_trail ?? []),
              { ts: new Date().toISOString(), action: 'orphan_failure_archived', prev_state: currentState },
            ],
          };
          updates.set(lesson._key, updated);
        }
      }

      // ── Regel 4: Startvorrat entwerten und Zeitersparnis neu rechnen ──────
      //
      // ANLASS (17.08.2026): Ein Brain mit 475 Lektionen zeigte 54 Tage
      // eingesparte Entwicklerzeit und 97.237,50 € Gegenwert. Nachgerechnet kam
      // praktisch alles aus dem mitgelieferten Startvorrat — `docker:layer-cache`
      // bei 973 Abrufen, `cache:stampede` bei 971, dahinter neun weitere bei je
      // rund 208. Die echten Lektionen standen bei zwei bis fünf.
      //
      // Ab jetzt zählen Starter-Abrufe nicht mehr mit (wertbeitrag.ts). Das
      // stoppt aber nur das Weiterwachsen; die aufgelaufenen Zähler bleiben und
      // tragen die Zahl weiter. Deshalb hier zweierlei:
      //
      //  1. Starter-Zähler auf 0. Sie sind keine Leistung dieses Teams.
      //  2. time_saved_mins NEU BERECHNEN statt zu korrigieren. Die alte Summe
      //     ist nicht rekonstruierbar (sie wurde im Juli schon einmal
      //     zurückgesetzt und geht nicht mit der Summe der Einzelzähler auf).
      //     Etwas davon abzuziehen ergäbe eine Zahl, die genauso erfunden wäre
      //     wie die alte — nur unauffälliger. Neu gerechnet ist sie prüfbar.
      //
      // NACHTRAG 22.08.2026: Der Filter oben erwischte den größten Posten
      // nicht — `import_public_brain` schreibt `source: 'public_brain'`, und
      // verglichen wurde mit `=== 'starter'`. Und die Zeile darunter rechnete
      // ABRUFZAHL MAL STAFFEL. Beides zusammen machte das Aufräumen zu einer
      // Verschlimmerung: 1664 h → 6445 h.
      //
      // Die Rechnung lautet jetzt: Summe über alle NICHT fremden Lektionen,
      // die mindestens einmal geholfen haben — JEDE GENAU EINMAL. Recherchiert
      // wird einmal; der neunhundertste Blick auf dieselbe Lektion spart keine
      // neunhundertste Recherche. Damit ist die Zahl nach oben durch den
      // Wissensstand begrenzt statt durch die Nutzung.
      let starterZurueckgesetzt = 0;
      let minutenNeu = 0;
      const minutenAlt = parseFloat((await redis.get(`cachly:stats:time_saved_mins:${instance_id}`)) ?? '0') || 0;

      for (const lesson of lessons) {
        if (istStarterLektion(lesson)) {
          if ((lesson.recall_count ?? 0) > 0) {
            starterZurueckgesetzt++;
            const bisher = updates.get(lesson._key) ?? lesson;
            updates.set(lesson._key, { ...bisher, recall_count: 0 });
          }
          continue;
        }
        // NICHT mal Abrufzahl. Recherchiert wird einmal; der neunhundertste
        // Blick auf dieselbe Lektion spart keine neunhundertste Recherche.
        // Zaehlt also jede Lektion einmal, sobald sie ueberhaupt geholfen hat.
        if ((lesson.recall_count ?? 0) > 0) minutenNeu += ersparteMinuten(lesson);
      }

      if (!dry_run) {
        await redis.set(`cachly:stats:time_saved_mins:${instance_id}`, String(minutenNeu)).catch(() => {});
      }

      // ── Flush updates ─────────────────────────────────────────────────────
      if (!dry_run && updates.size > 0) {
        // Nur, was der Durchgang entscheidet, und nur auf die Fassung, die er beurteilt hat: zwischen Lesen und
        // Schreiben liegen bei grossen Brains Sekunden. Geloeschtes bleibt geloescht, Neues bleibt neu.
        const eintraege = [...updates] as Array<[string, HygieneLesson]>;
        for (let i = 0; i < eintraege.length; i += 100) {
          const teil = eintraege.slice(i, i + 100);
          const roh = await redis.mget(...teil.map(([k]) => k));
          await Promise.all(teil.map(([key, u], j) => roh[j]
            ? aendereEintrag<HygieneLesson>(redis, key, roh[j]!, (jetzt) => (jetzt.ts !== u.ts ? null : {
              ...jetzt,
              ...(u.state !== undefined ? { state: u.state } : {}),
              ...(u.audit_trail !== undefined ? { audit_trail: u.audit_trail } : {}),
              ...(u.recall_count === 0 ? { recall_count: 0 } : {}),
            }))
            : null));
        }
      }

      // ── Report ────────────────────────────────────────────────────────────
      const prefix = dry_run ? '🔍 **Brain Hygiene (dry run)**' : '🧹 **Brain Hygiene**';
      const lines = [
        `${prefix} — scanned **${lessons.length}** lessons`,
        '',
        `| Action | Count |`,
        `|---|---|`,
        `| Flagged provisional (confidence < ${provisional_threshold}) | ${provisionalKeys.length} |`,
        `| Archived (stale + low-recall + age > ${archive_days}d) | ${archivedKeys.length} |`,
        `| Contradictions auto-resolved | ${conflictResolutions.length} |`,
        `| Startvorrat entwertet (Zähler auf 0) | ${starterZurueckgesetzt} |`,
        '',
      ];

      if (Math.round(minutenAlt) !== Math.round(minutenNeu)) {
        // Die Zahl beim Namen nennen, nicht nur still korrigieren. Wer morgen
        // eine kleinere Ersparnis im Panel sieht, soll hier lesen koennen warum.
        lines.push(
          `**⏱️ Zeitersparnis neu gerechnet:** ${fmtStunden(minutenAlt)} → **${fmtStunden(minutenNeu)}**`,
          `_Nur eigene Lektionen, und jede genau einmal. Der mitgelieferte Startvorrat ist Allgemeinwissen, kein gelerntes; und wer dieselbe Lektion zum zweiten Mal liest, spart keine zweite Recherche._`,
          '',
        );
      }

      // Nennt hoechstens `max` Themen, die das ganze Team sehen darf; der Rest wird gezaehlt.
      const liste = (themen: string[], max: number, zeile: (thema: string) => string) => {
        const { namen, rest, davonVerborgen } = teamweiteNamen(themen, nichtTeamweit, max);
        namen.forEach((t) => lines.push(`  - ${zeile(t)}`));
        if (rest > 0) {
          const hinweis = davonVerborgen > 0 ? ` (${davonVerborgen} of them private or group-only, not named)` : '';
          lines.push(`  - _…and ${rest} more${hinweis}_`);
        }
      };
      if (provisionalKeys.length > 0) {
        lines.push(`**⚠️ Provisional (verify or re-learn):**`);
        liste(provisionalKeys, 10, (t) => `\`${t}\``);
        lines.push('');
      }
      if (archivedKeys.length > 0) {
        lines.push(`**📦 Archived (excluded from recall):**`);
        liste(archivedKeys, 5, (t) => `\`${t}\``);
        lines.push('');
      }
      if (conflictResolutions.length > 0) {
        lines.push(`**⚔️ Contradictions resolved (failure archived, success kept):**`);
        const grund = new Map(conflictResolutions.map((r) => [r.topic, r.text]));
        liste(conflictResolutions.map((r) => r.topic), 5, (t) => grund.get(t) ?? `\`${t}\``);
        lines.push('');
      }

      if (dry_run) {
        lines.push(`_Run \`brain_hygiene(dry_run=false)\` to apply these changes._`);
      } else if (provisionalKeys.length + archivedKeys.length + conflictResolutions.length === 0) {
        lines.push(`✅ Brain is clean — no hygiene actions needed.`);
      } else {
        lines.push(`_Changes applied. Run \`brain_doctor\` to verify the updated health score._`);
      }

      return lines.join('\n');
    }

    // ── recall_at — Brain Archaeology ────────────────────────────────────────
    case 'recall_at': {
      const { instance_id, topic, date } = args as { instance_id: string; topic: string; date: string };
      const redis = await getConnection(instance_id);
      const cutoff = new Date(date).getTime();
      if (isNaN(cutoff)) return `❌ Invalid date "${date}". Use ISO format: "2026-01-15"`;

      // Haengt am exakten Namen wie recall_best_solution: Privates darf hier
      // stehen, die Gruppen-Grenze gilt (12.11.2026). Ohne Ausweis: keine Gruppe.
      const listKey = `cachly:lessons:${topic}`;
      const all = (await redis.lrange(listKey, 0, -1)).filter((r) => {
        const e = leseOderNull<{ group?: string; tags?: unknown }>(r);
        // Markierte Vorfassungen (tuersteher:verdacht) erreichen kein Modell (Beschluss 01.12.2026).
        return e !== null && !istMarkiert(e) && lessonVisibleToScope(e.group, NIEMAND.scopes, NIEMAND.isAdmin);
      });
      if (all.length === 0) return `📭 No history found for \`${topic}\`. Lessons are stored via \`learn_from_attempts\`.`;

      const before = all
        .map(raw => { try { return JSON.parse(raw) as { ts: string; outcome?: string; what_worked?: string; what_failed?: string }; } catch { return null; } })
        .filter((l): l is NonNullable<typeof l> => l !== null && new Date(l.ts).getTime() <= cutoff)
        .sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime());

      if (before.length === 0) {
        const first = safeJsonParse(all[0] ?? null, null as null | { ts?: string });
        const earliest = first?.ts ? new Date(first.ts).toLocaleDateString('de-DE') : 'unknown';
        return `📭 No entries for \`${topic}\` found before **${date}**. Earliest entry: ${earliest}.`;
      }

      const lines = [
        `🏺 **Brain Archaeology: \`${topic}\` before ${date}**`,
        `_${before.length} of ${all.length} total entries shown_`,
        '',
      ];
      for (const l of before.slice(-10)) {
        const emoji = l.outcome === 'success' ? '✅' : l.outcome === 'partial' ? '⚠️' : '❌';
        const d = new Date(l.ts).toLocaleDateString('de-DE');
        lines.push(`**${d}** ${emoji} ${l.outcome}`);
        if (l.what_worked) lines.push(`  → ${l.what_worked.slice(0, 100)}`);
        lines.push('');
      }
      lines.push(`_Full evolution: ${all.map(r => { try { const l = JSON.parse(r) as { outcome?: string }; return l.outcome === 'success' ? '✅' : l.outcome === 'partial' ? '⚠️' : '❌'; } catch { return '?'; } }).join(' → ')}_`);
      return lines.join('\n');
    }

    // ── trace_dependency — Causal Chain ──────────────────────────────────────
    case 'trace_dependency': {
      const { instance_id, dependency, mark_review = false } = args as { instance_id: string; dependency: string; mark_review?: boolean };
      const redis = await getConnection(instance_id);

      const depKey = `cachly:dep:${dependency}`;
      const raw = await redis.get(depKey);
      if (!raw) return `📭 No lessons found that depend on \`${dependency}\`.\n\nAdd dependencies via: \`learn_from_attempts(..., depends_on=["${dependency}"])\``;

      const topics: string[] = safeJsonParse<string[]>(raw, []);
      const lines = [
        `🔗 **Causal Chain: \`${dependency}\`** — ${topics.length} dependent lesson${topics.length === 1 ? '' : 's'}`,
        '',
      ];

      // Nicht teamweite Namen werden nicht genannt (12.11.2026). Zur Pruefung
      // vorgemerkt werden sie trotzdem — das hilft ihrem Autor und verraet nichts.
      let ungenannt = 0;
      const zurPruefung = (t: string, roh: string) =>
        aendereEintrag<Record<string, unknown>>(redis, `cachly:lesson:best:${t}`, roh, (l) => ({ ...l, needs_review: true }));
      for (const t of topics) {
        const lessonRaw = await redis.get(`cachly:lesson:best:${t}`);
        if (!lessonRaw) { lines.push(`  • \`${t}\` _(lesson deleted)_`); continue; }
        const lesson = safeJsonParse(lessonRaw, null as null | { outcome?: string; severity?: string; needs_review?: boolean });
        if (!lesson) { lines.push(`  • \`${t}\` _(lesson corrupted)_`); continue; }
        if (teamweitLesbar(lessonRaw) === null) {
          ungenannt++;
          if (mark_review) await zurPruefung(t, lessonRaw);
          continue;
        }
        const emoji = lesson.outcome === 'success' ? '✅' : lesson.outcome === 'partial' ? '⚠️' : '❌';
        const reviewBadge = lesson.needs_review ? ' 🔍 **needs_review**' : '';
        lines.push(`  ${emoji} \`${t}\` (${lesson.severity ?? 'major'})${reviewBadge}`);

        if (mark_review) {
          await zurPruefung(t, lessonRaw);
        }
      }
      if (ungenannt > 0) lines.push(`  🔒 ${ungenannt} private or group-only, not named.`);

      if (mark_review) {
        lines.push('', `🔍 All ${topics.length} lessons marked as **needs_review** — verify they still work with the changed dependency.`);
      } else {
        lines.push('', `_Run with \`mark_review: true\` to flag all dependent lessons for re-verification._`);
      }
      return lines.join('\n');
    }

    // ── global_learn ──────────────────────────────────────────────────────────
    case 'global_learn': {
      const { instance_id, topic: rohTopic, lesson: rohLektion, severity = 'minor', tags: rohTags = [] } = args as {
        instance_id: string;
        topic: string;
        lesson: string;
        severity?: string;
        tags?: string[];
      };
      // Die globale Lektion gilt in jedem Projekt: Geheimnisse schwaerzen, Verdacht markieren
      // (schreibtor.ts).
      const tor = fuerEigenenSpeicher({ topic: rohTopic, lesson: rohLektion, tags: rohTags }, await holePersonendatenArten(instance_id, apiFetch));
      const { topic, lesson } = tor.felder;
      const redis = await getConnection(instance_id);
      const key = `cachly:global:lesson:${topic}`;
      const record = {
        topic,
        lesson,
        severity,
        tags: markiert(tor.felder.tags, tor.verdacht),
        ts: new Date().toISOString(),
        scope: 'global',
        recall_count: 0,
      };
      // Preserve recall_count on update
      const existing = await redis.get(key);
      if (existing) {
        const prev = safeJsonParse(existing, null as null | { recall_count?: number });
        record.recall_count = prev?.recall_count ?? 0;
      }
      await redis.set(key, JSON.stringify(record));
      return [
        `🌐 **Global lesson stored**: \`${topic}\`\n\n${lesson}\n\nRecallable from any project via \`global_recall(topic="${topic}")\`.`,
        ...hinweise(tor),
      ].join('\n');
    }

    // ── global_recall ─────────────────────────────────────────────────────────
    case 'global_recall': {
      const { instance_id, topic } = args as { instance_id: string; topic?: string };
      const redis = await getConnection(instance_id);
      const keys: string[] = [];
      const gStream = redis.scanStream({ match: 'cachly:global:lesson:*', count: 200 });
      await new Promise<void>((resolve, reject) => {
        gStream.on('data', (batch: string[]) => keys.push(...batch));
        gStream.on('end', resolve);
        gStream.on('error', reject);
      });

      type GlobalLesson = { topic: string; lesson: string; severity?: string; ts: string; recall_count?: number };
      let lessons: GlobalLesson[] = [];
      if (keys.length > 0) {
        const raws = await redis.mget(...keys);
        for (const raw of raws) {
          const l = safeJsonParse<GlobalLesson | null>(raw ?? null, null);
          if (l) lessons.push(l);
        }
      }

      if (topic) {
        const t = topic.toLowerCase();
        lessons = lessons.filter(l => l.topic.toLowerCase().includes(t));
      }
      // Markierte Lektionen erreichen kein Modell (Beschluss 01.12.2026), auch auf diesem Weg.
      const globalZurueck = lessons.filter((l) => istMarkiert(l as { tags?: unknown }));
      lessons = lessons.filter((l) => !istMarkiert(l as { tags?: unknown }));
      if (lessons.length === 0 && globalZurueck.length > 0) return zurueckgehaltenZeile(globalZurueck);

      if (lessons.length === 0) {
        return `📭 No global lessons${topic ? ` for \`${topic}\`` : ''}.\n\nAdd cross-project knowledge with \`global_learn(topic="...", lesson="...")\`.`;
      }

      // Increment recall_count + stamp last_recalled_at (recall-recency signal)
      for (const l of lessons) {
        const k = `cachly:global:lesson:${l.topic}`;
        const raw = await redis.get(k);
        if (raw) {
          await zaehleAbruf(redis, k, raw);
        }
      }

      const lines = [`🌐 **Global Brain** — ${lessons.length} lesson${lessons.length > 1 ? 's' : ''}`, ''];
      for (const l of lessons) {
        const sev = l.severity === 'critical' ? '🔴 ' : l.severity === 'major' ? '🟡 ' : '';
        lines.push(`${sev}**\`${l.topic}\`**`);
        lines.push(l.lesson.slice(0, 200));
        lines.push('');
      }
      if (globalZurueck.length > 0) lines.push(zurueckgehaltenZeile(globalZurueck));
      return lines.join('\n');
    }

    // ── publish_lesson ────────────────────────────────────────────────────────
    case 'publish_lesson': {
      const { instance_id, topic: rohTopic, lesson: rohLektion, framework: rohFramework = 'general', severity = 'minor' } = args as {
        instance_id: string;
        topic: string;
        lesson: string;
        framework?: string;
        severity?: string;
      };
      // Tor zu den Fremden (schreibtor.ts): diese Lektion wird fuer andere Entwickler veroeffentlicht.
      // Geheimnisse werden geschwaerzt, ein Verdacht auf Anweisung oder Befehl stoppt die Veroeffentlichung.
      const ziel = fuerWeitergabe({ topic: rohTopic, lesson: rohLektion, framework: rohFramework }, 'the public library');
      if (!ziel.ok) return ziel.meldung;
      const { topic, lesson, framework } = ziel.felder;
      const redis = await getConnection(instance_id);

      // Strip potential PII patterns (emails, tokens, paths)
      const sanitized = lesson
        .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, '[email]')
        .replace(/\b(sk-|cky_live_|Bearer\s)[A-Za-z0-9_-]{8,}/g, '[token]')
        .replace(/\/Users\/[^\s/]+/g, '/Users/[user]')
        .replace(/\/home\/[^\s/]+/g, '/home/[user]');

      const publicLesson = {
        topic,
        lesson: sanitized,
        framework,
        severity,
        ts: new Date().toISOString(),
        published: true,
        votes: 0,
      };

      // Store locally with public flag (future: sync to Cachly public API)
      const key = `cachly:public:lesson:${framework}:${topic}`;
      await redis.set(key, JSON.stringify(publicLesson), 'EX', 365 * 86400);

      return [
        `📢 **Lesson published!**`,
        ``,
        `**Topic:** \`${topic}\``,
        `**Framework:** ${framework}`,
        `**Content:** ${sanitized.slice(0, 200)}${sanitized.length > 200 ? '…' : ''}`,
        ``,
        `This lesson is now available in the Public Brain for other developers.`,
        `Import it anywhere: \`import_public_brain(framework="${framework}")\``,
        ...(ziel.geschwaerzt.length ? [``, weitergabeHinweis(ziel.geschwaerzt)] : []),
      ].join('\n');
    }

    // ── import_public_brain ───────────────────────────────────────────────────
    case 'import_public_brain': {
      const { instance_id, framework, limit = 20 } = args as {
        instance_id: string;
        framework: string;
        limit?: number;
      };
      const redis = await getConnection(instance_id);

      // Community-curated lessons per framework
      const COMMUNITY_LESSONS: Record<string, Array<{ topic: string; lesson: string; severity: string }>> = {
        nextjs: [
          { topic: 'nextjs:image-layout', lesson: 'Use fill + relative parent instead of layout="fill" (deprecated since Next.js 13)', severity: 'major' },
          { topic: 'nextjs:app-router-fetch', lesson: 'fetch() in Server Components is cached by default — add {cache:"no-store"} for dynamic data', severity: 'major' },
          { topic: 'nextjs:metadata-export', lesson: 'Export metadata const or generateMetadata() — never both in same file', severity: 'minor' },
          { topic: 'nextjs:client-boundary', lesson: '"use client" propagates down — keep it at the lowest component, not at page level', severity: 'major' },
          { topic: 'nextjs:env-prefix', lesson: 'Only NEXT_PUBLIC_* env vars are exposed to client — others are server-only', severity: 'critical' },
          { topic: 'nextjs:revalidate', lesson: 'export const revalidate = 0 disables caching for entire route; use revalidatePath() for on-demand', severity: 'minor' },
        ],
        fastapi: [
          { topic: 'fastapi:async-db', lesson: 'Use async session with asyncpg — sync SQLAlchemy blocks the event loop', severity: 'critical' },
          { topic: 'fastapi:pydantic-v2', lesson: 'Pydantic v2: use model_validate() instead of parse_obj(), .dict() → .model_dump()', severity: 'major' },
          { topic: 'fastapi:lifespan', lesson: 'Use lifespan context manager instead of deprecated on_event startup/shutdown', severity: 'minor' },
          { topic: 'fastapi:background-tasks', lesson: 'BackgroundTasks run after response is sent — not in a separate thread pool', severity: 'major' },
          { topic: 'fastapi:cors-order', lesson: 'CORSMiddleware must be added before other middleware to work correctly', severity: 'critical' },
        ],
        go: [
          { topic: 'go:context-cancel', lesson: 'Always call cancel() from context.WithCancel — leak goroutines if not cancelled', severity: 'critical' },
          { topic: 'go:defer-in-loop', lesson: 'defer in a loop runs at function return, not loop iteration — use IIFE or explicit close', severity: 'major' },
          { topic: 'go:nil-interface', lesson: 'nil interface != interface containing nil pointer — use explicit nil checks', severity: 'major' },
          { topic: 'go:goroutine-leak', lesson: 'Goroutines with channel sends block forever if receiver is gone — use select with done chan', severity: 'critical' },
          { topic: 'go:embed-path', lesson: '//go:embed path must be relative and known at compile time — no os.Getenv', severity: 'minor' },
        ],
        docker: [
          { topic: 'docker:layer-cache', lesson: 'Copy package.json before source code — Docker caches layers, npm install only reruns on dep changes', severity: 'major' },
          { topic: 'docker:non-root', lesson: 'Run as non-root user (USER 1001) — some k8s clusters reject root containers by policy', severity: 'critical' },
          { topic: 'docker:build-arg-secret', lesson: 'Never use ARG for secrets — visible in image history. Use --secret mount instead', severity: 'critical' },
          { topic: 'docker:entrypoint-exec', lesson: 'Use exec form ["cmd","arg"] not shell form "cmd arg" — shell form ignores SIGTERM', severity: 'major' },
          { topic: 'docker:multi-stage', lesson: 'Multi-stage builds: copy only built artifacts to final stage — keep image small', severity: 'minor' },
        ],
        kubernetes: [
          { topic: 'k8s:resource-limits', lesson: 'Always set resource limits — unbounded pods cause node evictions and OOMKill', severity: 'critical' },
          { topic: 'k8s:liveness-vs-readiness', lesson: 'Liveness failures restart pod; Readiness failures remove from LB. Use different endpoints', severity: 'major' },
          { topic: 'k8s:imagepullpolicy', lesson: 'imagePullPolicy: Always in production — IfNotPresent can serve stale images', severity: 'major' },
          { topic: 'k8s:configmap-env', lesson: 'ConfigMap changes don\'t restart pods — use rollout restart or mount as volume', severity: 'critical' },
          { topic: 'k8s:pdb', lesson: 'Set PodDisruptionBudget for stateful apps — node drains kill all pods without it', severity: 'major' },
        ],
        react: [
          { topic: 'react:useeffect-deps', lesson: 'Omitting dependencies from useEffect deps array causes stale closure bugs — use exhaustive-deps ESLint rule', severity: 'critical' },
          { topic: 'react:key-index', lesson: 'Never use array index as key in lists — causes subtle re-render bugs on reorder/delete', severity: 'major' },
          { topic: 'react:setState-in-render', lesson: 'setState() during render causes infinite loop — move to useEffect or event handler', severity: 'critical' },
          { topic: 'react:memo-reference', lesson: 'Object/array literals in JSX recreate on every render — useMemo for expensive derived values', severity: 'minor' },
        ],
        typescript: [
          { topic: 'ts:type-guard', lesson: 'Use "x is Type" return type for type guard functions — not "boolean"', severity: 'minor' },
          { topic: 'ts:strict-null', lesson: 'Enable strictNullChecks in tsconfig — catches 90% of runtime null errors at compile time', severity: 'critical' },
          { topic: 'ts:enum-avoid', lesson: 'Prefer union types ("a"|"b") over enum — enums have surprising runtime behavior', severity: 'minor' },
          { topic: 'ts:satisfies', lesson: 'Use "satisfies" operator to validate type without widening — more precise than explicit annotation', severity: 'minor' },
        ],
        python: [
          { topic: 'python:mutable-default', lesson: 'Never use mutable default arguments (def f(x=[])) — shared across all calls. Use None + guard', severity: 'critical' },
          { topic: 'python:walrus-operator', lesson: ':= (walrus) assigns and returns — useful in while/comprehensions but hard to read in complex expr', severity: 'minor' },
          { topic: 'python:asyncio-run', lesson: 'asyncio.run() creates new event loop — calling it inside an existing loop raises RuntimeError', severity: 'major' },
          { topic: 'python:typing-optional', lesson: 'Optional[X] == Union[X, None] — in Python 3.10+ use X | None syntax', severity: 'minor' },
        ],
      };

      const fw = framework.toLowerCase();
      const lessons = COMMUNITY_LESSONS[fw];

      if (!lessons) {
        const available = Object.keys(COMMUNITY_LESSONS).join(', ');
        return `❌ No public brain available for \`${framework}\`.\n\nAvailable: ${available}\n\nOr publish your own: \`publish_lesson(framework="${framework}", ...)\``;
      }

      const toImport = lessons.slice(0, limit);
      let importedCount = 0;

      for (const l of toImport) {
        const key = `cachly:lesson:best:${l.topic}`;
        const existing = await redis.get(key);
        if (!existing) {
          await redis.set(key, JSON.stringify({
            ...l,
            what_worked: l.lesson,
            outcome: 'success',
            ts: new Date().toISOString(),
            recall_count: 0,
            source: 'public_brain',
            version: 2,
          }));
          importedCount++;
        }
      }

      const lines = [
        `📥 **Public Brain imported: ${framework}**`,
        ``,
        `${importedCount} new lessons added (${toImport.length - importedCount} already existed)`,
        ``,
        `**Imported topics:**`,
        ...toImport.map(l => {
          const sev = l.severity === 'critical' ? '🔴' : l.severity === 'major' ? '🟡' : '💡';
          return `  ${sev} \`${l.topic}\``;
        }),
        ``,
        `These lessons will now appear in \`session_start\` when relevant.`,
        `Recall any time: \`recall_best_solution(topic="${fw}:...")\``,
      ];
      return lines.join('\n');
    }

    // ── setup_ai_memory ───────────────────────────────────────────────────────
    case 'setup_ai_memory': {
      const {
        instance_id,
        project_dir,
        embed_provider: providerArg = 'openai',
        project_description = 'a software project',
      } = args as {
        instance_id: string;
        project_dir?: string;
        embed_provider?: string;
        project_description?: string;
      };

      const inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);

      // Provider-specific env var instructions
      const providerEnvMap: Record<string, { key: string; hint: string }> = {
        openai:  { key: 'OPENAI_API_KEY',  hint: 'Get at: https://platform.openai.com/api-keys' },
        mistral: { key: 'MISTRAL_API_KEY', hint: 'Get at: https://console.mistral.ai/api-keys' },
        cohere:  { key: 'COHERE_API_KEY',  hint: 'Get at: https://dashboard.cohere.com/api-keys' },
        ollama:  { key: 'OLLAMA_BASE_URL', hint: 'Run: brew install ollama && ollama serve  (free, local, no key needed)' },
        gemini:  { key: 'GEMINI_API_KEY',  hint: 'Get at: https://aistudio.google.com/app/apikey' },
      };
      const provInfo = providerEnvMap[providerArg] ?? providerEnvMap['openai'];
      const hasVector = !!inst.vector_token;

      // Generate .mcp.json snippet
      const mcpJsonSnippet = JSON.stringify({
        mcpServers: {
          cachly: {
            command: 'npx',
            args: ['-y', '@cachly-dev/mcp-server@latest'],
            env: {
              CACHLY_JWT: 'your-api-token-from-cachly.dev/settings',
              [provInfo.key]: providerArg === 'ollama' ? 'http://localhost:11434' : 'your-key-here',
              ...(providerArg !== 'openai' ? { CACHLY_EMBED_PROVIDER: providerArg } : {}),
            },
          },
        },
      }, null, 2);

      // Der Regelblock kommt aus derselben Quelle wie bei `init`/`autopilot`.
      const tier = inst.tier.toUpperCase();
      const block = buildClaudeMdBlock(instance_id);

      const lines: string[] = [
        `🧠 **cachly AI Memory Setup Complete**`,
        ``,
        `**Project:** ${project_description}`,
        `**Instance:** ${inst.name} (${tier}) · ID: \`${instance_id}\``,
        `**Embedding Provider:** ${providerArg}`,
        `**Semantic Search:** ${hasVector ? '✅ pgvector HNSW available' : '⚠️  needs a vector token — rotate it in the dashboard (every tier includes one)'}`,
        ``,
        `─────────────────────────────────────────────`,
        `**Step 1 — Add to .mcp.json:**`,
        `\`\`\`json`,
        mcpJsonSnippet,
        `\`\`\``,
        ``,
        `**Step 2 — Set your ${providerArg} key:**`,
        `\`\`\`bash`,
        `export ${provInfo.key}="your-key-here"`,
        `\`\`\``,
        `_(${provInfo.hint})_`,
        ``,
        `─────────────────────────────────────────────`,
        `**Step 3 — Brain rules (Layer 3 Autopilot):**`,
        ``,
        ...(project_dir
          ? [`🔍 Detecting IDEs in \`${project_dir}\`…`]
          : [`Copy this to \`.github/copilot-instructions.md\` (Copilot), \`CLAUDE.md\` (Claude Code), or \`.cursor/rules\` (Cursor) in your project:`]),
        ``,
        `\`\`\`markdown`,
        block,
        `\`\`\``,
        ``,
        `─────────────────────────────────────────────`,
        `**How the 3 layers work together:**`,
        `  Layer 1 → Your Valkey instance stores all lessons + context (persists forever)`,
        `  Layer 2 → MCP tools (learn_from_attempts, recall_best_solution, smart_recall) read/write it`,
        `  Layer 3 → copilot-instructions.md makes your AI run them automatically`,
        ``,
        `Result: Your AI never solves the same problem twice. 🚀`,
      ];

      // ── IDE auto-detection + file writing ────────────────────────────────
      if (project_dir) {
        const { access } = await import('node:fs/promises');
        const { constants } = await import('node:fs');
        const exists = async (p: string) => access(p, constants.F_OK).then(() => true).catch(() => false);

        // Wohin geschrieben wird — mit DEMSELBEN Schreiber wie `init`
        // (setzeAnweisungsblock): Block zwischen den cachly-Markern ersetzen oder
        // anhaengen, fremder Text bleibt. Bis 0.10.203 schrieb dieses Werkzeug die
        // Dateien neu (eine vorhandene CLAUDE.md war danach weg), ersetzte in
        // .claude/settings.json den GANZEN hooks-Schluessel und trug einen Stop-Hook
        // "npx … checkpoint" ein — einen Befehl, den es nicht gibt (16.10.2026).
        // Hooks richtet jetzt nur `init`/`autopilot` ein; settings.json bleibt hier unberuehrt.
        interface IdeTarget { ide: string; path: string; prefix?: string }
        const targets: IdeTarget[] = [
          // GitHub Copilot — always (universal fallback)
          { ide: 'GitHub Copilot', path: join(project_dir, '.github', 'copilot-instructions.md') },
        ];
        if (await exists(join(project_dir, 'CLAUDE.md')) || await exists(join(project_dir, '.claude'))) {
          targets.push({ ide: 'Claude Code', path: join(project_dir, 'CLAUDE.md') });
        }
        // Cursor liest Regeln aus .cursor/rules/*.mdc (ein Ordner, keine Datei "rules").
        if (await exists(join(project_dir, '.cursor')) || await exists(join(project_dir, '.cursorrules'))) {
          targets.push({ ide: 'Cursor', path: join(project_dir, '.cursor', 'rules', 'cachly.mdc'), prefix: CURSOR_MDC_FRONTMATTER });
        }
        if (await exists(join(project_dir, '.windsurfrules')) || await exists(join(project_dir, '.windsurf'))) {
          targets.push({ ide: 'Windsurf', path: join(project_dir, '.windsurfrules') });
        }

        const written: string[] = [];
        for (const target of targets) {
          const ergebnis = await setzeAnweisungsblock(target.path, block, target.prefix);
          const wie = ergebnis === 'written' ? 'written'
            : ergebnis === 'unchanged' ? 'already current, nothing changed'
            : ergebnis === 'updated' ? 'cachly block updated, rest of the file unchanged'
            : 'cachly block appended, your text kept';
          written.push(`✅ [${target.ide}] → \`${target.path.replace(project_dir, '.')}\` (${wie})`);
        }
        written.push('ℹ️ Hooks (session briefing, per-prompt recall) are set up by `npx -y @cachly-dev/mcp-server@latest init` or `autopilot`.');

        lines.push(...written);
      }

      return lines.join('\n');
    }

    // ── team_assign_role ──────────────────────────────────────────────────────
    // Assign a role (admin | reviewer | contributor | viewer) to a team member.
    // Only an existing admin can upgrade another member to admin or reviewer.
    // First call with role="admin" is bootstrapped (no auth required) so the
    // team can establish governance from a fresh brain.
    case 'team_assign_role': {
      const { instance_id, handle, role, assigned_by = '' } = args as {
        instance_id: string; handle: string;
        role: TeamRole; assigned_by?: string;
      };
      if (!instance_id || !handle || !role) return '❌ Required: instance_id, handle, role';
      const cleanRole = (['admin', 'reviewer', 'contributor', 'viewer'] as TeamRole[]).includes(role)
        ? role : null;
      if (!cleanRole) return `❌ Unknown role \`${role}\`. Valid: admin · reviewer · contributor · viewer`;

      // Stufe 2: Rollen stehen in der Datenbank der API und werden im Dashboard
      // gesetzt, nur mit Anmeldung. Dieses Werkzeug schreibt nichts mehr.
      const apiRolle = await holeRolle(instance_id);
      if (apiRolle) {
        return [
          `ℹ️ **Roles are no longer set here.** Nothing was changed.`,
          ``,
          `The brain owner or an organisation admin sets roles in the dashboard: ${ROLLEN_SEITE}`,
          `There, \`${handle}\` can be made \`${cleanRole}\` (the roles admin and owner come from the account and are not assigned).`,
          ``,
          `Your role: ${ROLE_BADGE[apiRolle.role]} ${rolleMitHerkunft(apiRolle)}. Run \`team_whoami\` to see what it allows.`,
        ].join('\n');
      }

      const redis = await getConnection(instance_id);

      // Bootstrap: if there are no admins yet, the first assignment is free.
      const allRoles = await redis.hgetall(ROLES_KEY(instance_id)).catch(() => ({} as Record<string, string>));
      const hasAdmin = Object.values(allRoles).includes('admin');

      if (hasAdmin) {
        // After bootstrap, only an admin can assign roles.
        const actorRole = assigned_by ? await getRole(redis, instance_id, assigned_by) : null;
        if (!hasPermission(actorRole, 'admin')) {
          return [
            `❌ **Permission denied** — only an \`admin\` can assign roles.`,
            ``,
            `Ask an existing admin to run:`,
            `\`team_assign_role(instance_id="${instance_id}", handle="${handle}", role="${role}", assigned_by="<their-handle>")\``,
          ].join('\n');
        }
      }

      const prevRole = allRoles[handle.toLowerCase()] ?? null;
      await redis.hset(ROLES_KEY(instance_id), handle.toLowerCase(), cleanRole);
      await redis.expire(ROLES_KEY(instance_id), 365 * 2 * 86400); // 2-year TTL

      // Governance audit trail (W6): record every role change with who made it.
      await auditLog(redis, instance_id, {
        action: 'team_assign_role', actor: assigned_by || '(bootstrap)',
        handle: handle.toLowerCase(), from: prevRole, to: cleanRole,
      });

      const isBootstrap = !hasAdmin;
      const badge = ROLE_BADGE[cleanRole];
      return [
        `${badge} **Role assigned** — **${handle}** is now a \`${cleanRole}\``,
        ``,
        `**Capabilities:** ${ROLE_CAPABILITIES[cleanRole]}`,
        ``,
        isBootstrap ? `_First admin bootstrapped — governance is now active on this brain._` : `_Assigned by ${assigned_by || '(bootstrap)'}_`,
        ``,
        `Run \`team_roster\` to see all current roles.`,
      ].join('\n');
    }

    // ── team_whoami ───────────────────────────────────────────────────────────
    // Shows a team member's own role and what they can do.
    case 'team_whoami': {
      const { instance_id, handle } = args as { instance_id: string; handle: string };
      if (!instance_id || !handle) return '❌ Required: instance_id, handle';

      // Stufe 2: Rolle und Herkunft aus der API (Konto hinter dem Schluessel).
      const apiRolle = await holeRolle(instance_id);
      if (apiRolle) {
        const k = apiRolle.can;
        const ja = (b: boolean) => (b ? 'yes' : 'no');
        const zeilen = [
          `## ${ROLE_BADGE[apiRolle.role]} ${handle} — \`${apiRolle.role}\``,
          ``,
          `**Where the role comes from:** ${HERKUNFT_TEXT[apiRolle.source] ?? (apiRolle.source || 'unknown')} (cachly API, not the brain store)`,
          `**You can:** ${ROLE_CAPABILITIES[apiRolle.role]}`,
          `**Allowed:** store lessons ${ja(k.learn)} · confirm ${ja(k.confirm)} · withdraw ${ja(k.withdraw)} · manage roles ${ja(k.manage)}`,
        ];
        if (apiRolle.review_mode) {
          zeilen.push(`**Review required:** lessons from contributors become proposals until an admin approves them.`);
        }
        zeilen.push(``, `Roles are set by the brain owner or an organisation admin: ${ROLLEN_SEITE}`);
        return zeilen.join('\n');
      }

      const redis = await getConnection(instance_id);
      const role = await getRole(redis, instance_id, handle);

      if (!role) {
        const allRoles = await redis.hgetall(ROLES_KEY(instance_id)).catch(() => ({} as Record<string, string>));
        const hasAdmin = Object.values(allRoles).includes('admin');
        return [
          `👁️ **${handle}** has no assigned role on this brain.`,
          ``,
          hasAdmin
            ? `Ask an admin to run \`team_assign_role(handle="${handle}", role="contributor")\` to add you.`
            : `This brain has no roles set up yet. Establish governance:\n\`team_assign_role(handle="${handle}", role="admin")\``,
        ].join('\n');
      }

      const badge = ROLE_BADGE[role];
      return [
        `## ${badge} ${handle} — \`${role}\``,
        ``,
        `**You can:** ${ROLE_CAPABILITIES[role]}`,
        ``,
        `Run \`team_roster\` to see all team members and their roles.`,
      ].join('\n');
    }

    // ── team_roster ───────────────────────────────────────────────────────────
    // Full view of all assigned roles, with last-active info from person nodes.
    case 'team_roster': {
      const { instance_id } = args as { instance_id: string };
      if (!instance_id) return '❌ Required: instance_id';

      // Stufe 2: Die geltenden Rollen nennt die API (GET /instances/:id/members).
      // Eintraege im Hash sind seither ungeprueft und werden nicht gezeigt.
      if (await holeRolle(instance_id)) {
        type Mitglied = { display_name?: string; role?: string; source?: string };
        let liste: Mitglied[] | null = null;
        try {
          const a = await apiFetch<{ members?: Mitglied[] }>(`/api/v1/instances/${encodeURIComponent(instance_id)}/members`);
          liste = Array.isArray(a?.members) ? a.members : null;
        } catch { liste = null; }
        if (!liste) {
          return `## 👥 Team Roster\n\nThe member list could not be loaded right now. Roles are managed in the dashboard: ${ROLLEN_SEITE}`;
        }
        const sortiert = [...liste].sort((a, b) =>
          ((ROLE_RANK[b.role as TeamRole] ?? 0) - (ROLE_RANK[a.role as TeamRole] ?? 0))
          || String(a.display_name ?? '').localeCompare(String(b.display_name ?? '')));
        const zeilen = [
          `## 👥 Team Roster (${sortiert.length} member${sortiert.length !== 1 ? 's' : ''})`,
          ``,
          `| Role | Member | Source |`,
          `|---|---|---|`,
          ...sortiert.map((m) => {
            const r = (m.role ?? '') as TeamRole;
            return `| ${ROLE_BADGE[r] ?? '?'} ${m.role ?? '?'} | **${m.display_name || '(no name)'}** | ${HERKUNFT_TEXT[m.source ?? ''] ?? (m.source || '')} |`;
          }),
          ``,
          `_Roles come from the cachly API. The owner or an organisation admin changes them at ${ROLLEN_SEITE}._`,
        ];
        return zeilen.join('\n');
      }

      const redis = await getConnection(instance_id);

      const allRoles = await redis.hgetall(ROLES_KEY(instance_id)).catch(() => ({} as Record<string, string>));
      if (Object.keys(allRoles).length === 0) {
        return [
          `## 👥 Team Roster`,
          ``,
          `No roles assigned yet. Establish governance with:`,
          `\`team_assign_role(instance_id="${instance_id}", handle="<your-handle>", role="admin")\``,
        ].join('\n');
      }

      // Sort by role rank desc, then handle alpha
      const members = Object.entries(allRoles)
        .map(([h, r]) => ({ handle: h, role: r as TeamRole }))
        .sort((a, b) => ((ROLE_RANK[b.role] ?? 0) - (ROLE_RANK[a.role] ?? 0)) || a.handle.localeCompare(b.handle));

      const lines = [
        `## 👥 Team Roster (${members.length} member${members.length !== 1 ? 's' : ''})`,
        ``,
        `| Role | Handle | Capabilities |`,
        `|---|---|---|`,
      ];
      for (const m of members) {
        const badge = ROLE_BADGE[m.role] ?? '?';
        lines.push(`| ${badge} ${m.role} | **${m.handle}** | ${ROLE_CAPABILITIES[m.role].split(' · ').slice(0, 2).join(', ')} |`);
      }
      lines.push(
        ``,
        `_Manage with \`team_assign_role\`. Any admin can add or change roles._`,
      );
      return lines.join('\n');
    }

    // ── team_audit ────────────────────────────────────────────────────────────
    // Governance/compliance trail (W6): who changed roles, who confirmed which
    // lessons, and when. Admin-gated once governance is active — the audit log is
    // sensitive (it reveals the team's review activity). Newest entries first.
    case 'team_audit': {
      const { instance_id, requester = '', limit = 50 } = args as {
        instance_id: string; requester?: string; limit?: number;
      };
      if (!instance_id) return '❌ Required: instance_id';
      const redis = await getConnection(instance_id);

      const denied = await requireRole(redis, instance_id, requester, 'admin', 'view the governance audit log');
      if (denied) return denied;

      const max = Math.min(Math.max(1, Number(limit) || 50), 200);
      const raw = await redis.lrange(`cachly:team:audit:${instance_id}`, -max, -1).catch(() => [] as string[]);
      if (raw.length === 0) {
        return [
          `## 📜 Governance Audit Log`,
          ``,
          `No governance events recorded yet.`,
          `Events are logged automatically on \`team_assign_role\` and \`team_confirm\`.`,
        ].join('\n');
      }

      type Audit = { action?: string; actor?: string; ts?: string; [k: string]: unknown };
      const entries = raw
        .map(r => safeJsonParse<Audit | null>(r, null))
        .filter((e): e is Audit => e !== null)
        .reverse(); // newest first

      const fmt = (e: Audit): string => {
        const when = e.ts ? new Date(e.ts).toISOString().replace('T', ' ').slice(0, 16) : '?';
        if (e.action === 'team_assign_role') {
          return `| ${when} | 👑 role | **${e.actor}** set \`${e.handle}\`: ${e.from ?? '—'} → **${e.to}** |`;
        }
        if (e.action === 'team_confirm') {
          return `| ${when} | ✅ confirm | **${e.actor}** confirmed \`${e.topic}\` (${e.level}) |`;
        }
        return `| ${when} | ${e.action ?? '?'} | ${e.actor ?? '?'} |`;
      };

      return [
        `## 📜 Governance Audit Log (${entries.length} event${entries.length !== 1 ? 's' : ''})`,
        ``,
        `| When (UTC) | Type | Detail |`,
        `|---|---|---|`,
        ...entries.map(fmt),
        ``,
        `_Immutable trail · 2-year retention · last ${max} events. Admin-only._`,
      ].join('\n');
    }

    // ── team_grant_scope ──────────────────────────────────────────────────────
    // Add (or remove) a member to a named group/sub-team. Group-scoped lessons
    // only surface in recall for members of that group. Admin-gated after the
    // role model is bootstrapped (consistent with team_assign_role).
    case 'team_grant_scope': {
      const { instance_id, handle, group, action = 'add', assigned_by = '' } = args as {
        instance_id: string; handle: string; group: string;
        action?: 'add' | 'remove'; assigned_by?: string;
      };
      if (!instance_id || !handle || !group) return '❌ Required: instance_id, handle, group';
      const grp = String(group).toLowerCase().trim();
      if (!grp) return '❌ `group` must be a non-empty name (e.g. "backend", "security")';

      const redis = await getConnection(instance_id);

      const apiRolle = await holeRolle(instance_id);
      if (apiRolle?.rooms === true) {
        return `Gruppen pflegt ein Admin auf der Rollen-Seite: ${ROLLEN_SEITE}`;
      }
      // Stufe 2: Kennt die API Rollen, darf nur ein admin Gruppen pflegen.
      if (apiRolle && apiRolle.role !== 'admin') {
        return `❌ **Permission denied** — only the brain owner or an organisation admin can manage group scopes (your role: ${rolleMitHerkunft(apiRolle)}).`;
      }

      // Admin gate (skipped during bootstrap, i.e. when no admin exists yet).
      const allRoles = apiRolle ? {} as Record<string, string> : await redis.hgetall(ROLES_KEY(instance_id)).catch(() => ({} as Record<string, string>));
      const hasAdmin = Object.values(allRoles).includes('admin');
      if (hasAdmin) {
        const actorRole = assigned_by ? await getRole(redis, instance_id, assigned_by) : null;
        if (!hasPermission(actorRole, 'admin')) {
          return `❌ **Permission denied** — only an \`admin\` can manage group scopes. Ask an admin to set \`assigned_by\`.`;
        }
      }

      if (action === 'remove') {
        await redis.srem(GROUP_KEY(instance_id, grp), handle.toLowerCase());
        return `🔓 **${handle}** removed from group \`${grp}\`.`;
      }

      await redis.sadd(GROUPS_INDEX_KEY(instance_id), grp);
      await redis.sadd(GROUP_KEY(instance_id, grp), handle.toLowerCase());
      await redis.expire(GROUPS_INDEX_KEY(instance_id), 365 * 2 * 86400);
      await redis.expire(GROUP_KEY(instance_id, grp), 365 * 2 * 86400);
      return [
        `🔐 **Scope granted** — **${handle}** is now in group \`${grp}\`.`,
        ``,
        `Lessons stored with \`group="${grp}"\` will surface in recall for ${handle} (and other \`${grp}\` members + admins) only.`,
        ``,
        `Store a scoped lesson: \`learn_from_attempts(topic="...", group="${grp}", ...)\``,
      ].join('\n');
    }

    // ── team_scopes ───────────────────────────────────────────────────────────
    // List all groups + members, or the groups a specific handle belongs to.
    case 'team_scopes': {
      const { instance_id, handle } = args as { instance_id: string; handle?: string };
      if (!instance_id) return '❌ Required: instance_id';
      const redis = await getConnection(instance_id);

      if (handle) {
        const scopes = await getScopes(redis, instance_id, handle);
        if (scopes.size === 0) {
          return `👁️ **${handle}** is in no groups — sees only team-wide + public lessons.`;
        }
        return `🔐 **${handle}** belongs to: ${[...scopes].map(g => `\`${g}\``).join(', ')}`;
      }

      const groups = await redis.smembers(GROUPS_INDEX_KEY(instance_id)).catch(() => [] as string[]);
      if (groups.length === 0) {
        return [
          `## 🔐 Team Scopes`,
          ``,
          `No groups defined yet. Create one by adding a member:`,
          `\`team_grant_scope(instance_id="${instance_id}", handle="alice", group="backend")\``,
        ].join('\n');
      }
      const lines = [`## 🔐 Team Scopes (${groups.length} group${groups.length !== 1 ? 's' : ''})`, ``];
      for (const g of groups.sort()) {
        const members = await redis.smembers(GROUP_KEY(instance_id, g)).catch(() => [] as string[]);
        lines.push(`- **\`${g}\`** (${members.length}): ${members.length ? members.map(m => `**${m}**`).join(', ') : '_empty_'}`);
      }
      lines.push(``, `_Scope a lesson to a group with \`learn_from_attempts(group="...")\`. Members + admins see it; others don't._`);
      return lines.join('\n');
    }

    default:
      return null;
  }
}

