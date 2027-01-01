import { merkeVorfassung } from '../vorfassungen.js';
import { createHmac } from 'node:crypto';
import type { Redis } from 'ioredis';
import { ckgSlug, commitThema, extractProblemConcept, ckgUpsertNode, ckgUpdateEdge,
         ckgUpsertPersonNode, ckgUpsertFileNode, ckgRecordCollaboration } from '../ckg.js';
import type { CKGEdge, CKGNode } from '../ckg.js';
import { istTeamweit, safeJsonParse, teamweitLesbar } from '../utils.js';
import { namensPruefer } from './team.js';
import { buildClsPostCommitHook } from '../cls-hook.js';
import { alsShellWort, beginntMitBindestrich, gitLesen, instanzIdFuerSkript, istCommitHash, pruefeOrdner } from '../git-ohne-shell.js';
import { installBrainWatchHook } from '../brain-watch-hook.js';
import { keywordSearch, meldeBestandsAenderung } from '../search.js';
import { buildFirstContactReport, suggestRecallQueries, type FirstContactProof } from '../first-contact.js';
import { holePersonendatenArten } from '../personendaten-stufe.js';
import { gitLogArgumente, leseCommits } from '../git-lektionen.js';
import { commitAlsLektion } from '../schreibweg.js';
import { alterStartpunktSchluessel, startpunktSchluessel } from '../git-startpunkt.js';
import { VEKTOR_NACHTRAG } from '../bedeutung.js';
import { teamEinladungFuerRepo } from '../team-einladung.js';
import { kontoSchluessel } from '../konto-bereich.js';
import { schutzAn, mitUngeprueft, vormerken } from '../erweiterter-schutz.js';
import { leseStand, serverBereich, stempelAus, stempelFuer, waehleStand } from '../server-bereich.js';
import { fremdesProjekt, nenntFremdes, trenne } from '../projekt-bereich.js';
import { baueAnker } from '../anker.js';
import { ankerNachVerdichtung } from '../sitzungs-epoche.js';
import { darfEingeblendetWerden } from '../einblendung-zulassung.js';
import type { KritischeLektion } from '../kritische-regeln.js';
import { istMehrmandant } from '../remote-zugang.js';
import { VERDACHT_TAG, hinweise, istMarkiert, markiert, notizVerdacht, weitergabeHinweis, zaehlHinweise } from '../schreibtor.js';
import { fuerEigenenSpeicher, fuerWeitergabe } from '../schreibweg.js';

// Last brain_from_git category counts — set after each run so index.ts can include them in telemetry
export let _lastBrainFromGitCounts: { fixes: number; features: number; refactors: number; total: number } | null = null;
/** Was der letzte Import wirklich neu abgelegt hat, fuer die Quittung der Einrichtung. Das Thema geht nie in die Telemetrie. */
export let letzteGitAblage: { neu: number; thema: string } | null = null;

// Last brain_from_ci counts — set after each run so index.ts can include them in telemetry
export let _lastBrainFromCiCounts: { fixes: number; breaks: number; stable: number; total: number } | null = null;

// Git concurrency semaphore (for brain_from_git parallel workers)
let _gitSemCount = 0;
const _GIT_SEM_MAX = 10;
const _gitSemQueue: Array<() => void> = [];
function _gitSemAcquire(): Promise<void> {
  if (_gitSemCount < _GIT_SEM_MAX) { _gitSemCount++; return Promise.resolve(); }
  return new Promise(resolve => _gitSemQueue.push(resolve));
}
function _gitSemRelease(): void {
  const next = _gitSemQueue.shift();
  if (next) { next(); } else { _gitSemCount--; }
}

type GetConnection = (instanceId: string) => Promise<Redis>;
type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const FEDBRAIN_TOOL_NAMES = new Set([
  'madc_deliberate', 'cls_ingest', 'cls_install_hooks', 'fedbrain_contribute', 'fedbrain_search',
  'fedbrain_confirm', 'fedbrain_status', 'brain_federate', 'crystal_view', 'compact_recover',
  'brain_from_git', 'brain_from_ci', 'brain_predict_failures',
  'brain_contribute_signal', 'brain_import_meta', 'brain_watch',
]);

/** Jede teamweite Lektion (12.11.2026: private und Gruppen-Lektionen nie). Ein SCAN, dann alles in einem MGET. */
async function leseLektionen(redis: Redis): Promise<KritischeLektion[]> {
  const schluessel: string[] = [];
  const strom = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
  await new Promise<void>((res, rej) => { strom.on('data', (b: string[]) => schluessel.push(...b)); strom.on('end', res); strom.on('error', rej); });
  const werte = schluessel.length ? await redis.mget(...schluessel) : [];
  return werte.map((roh) => teamweitLesbar<KritischeLektion>(roh)).filter((l): l is KritischeLektion => l !== null);
}

export async function handleFedbrainTool(
  name: string,
  args: Record<string, unknown>,
  getConnection: GetConnection,
  apiFetch: ApiFetch,
): Promise<string | null> {
  switch (name) {
    case 'madc_deliberate': {
      const { instance_id, topic } = args as { instance_id: string; topic: string };
      const redis = await getConnection(instance_id);

      // ── Sichtbarkeit (13.11.2026, Befund Sitzung cachly-e4) ─────────────
      // madc zeigt what_worked aus dem Verlauf. Bis 0.10.252 ungeprueft: wer
      // den Themennamen kannte, las den Inhalt einer privaten Lektion. Privat
      // heisst "nur ueber den exakten recall_best_solution" (team.ts,
      // sichtbarFuer) — madc ist eine andere Ausgabe. Ist die Hauptlektion
      // privat oder an eine Gruppe gebunden, gibt es keine Beratung; die Absage
      // ist wortgleich mit "kein Verlauf" und verraet so nichts. Damit fallen
      // auch alte Team-Kopien privater Lektionen (bis 0.10.251, ohne
      // visibility) mit. Einzelne Eintraege filtert istTeamweit.
      const themaSichtbar = await namensPruefer(redis)(topic);
      const historyRaw = themaSichtbar ? await redis.lrange(`cachly:lessons:${topic}`, 0, -1) : [];
      const history = historyRaw
        .map(r => { try { return JSON.parse(r) as { outcome: string; what_worked?: string; what_failed?: string; ts?: string; visibility?: string; group?: unknown }; } catch { return null; } })
        .filter(l => istTeamweit(l)) as Array<{ outcome: string; what_worked?: string; what_failed?: string; ts?: string }>;

      if (history.length < 2) {
        return [
          `🗳️ **MADC: "${topic}"**`, '',
          `Not enough history for deliberation (need ≥ 2 entries, found ${history.length}).`,
          '', `Call \`learn_from_attempts\` with conflicting outcomes to trigger deliberation.`,
        ].join('\n');
      }

      // Specialist agents and their domain keywords
      const AGENTS = [
        { name: 'InfraAgent',    domains: ['infra', 'k8s', 'docker', 'server', 'wireguard', 'helm'] },
        { name: 'AuthAgent',     domains: ['auth', 'jwt', 'keycloak', 'oauth', 'oidc', 'token'] },
        { name: 'DeployAgent',   domains: ['deploy', 'ci', 'pipeline', 'rsync', 'release'] },
        { name: 'DatabaseAgent', domains: ['db', 'gorm', 'migration', 'postgres', 'clickhouse', 'redis'] },
        { name: 'DebugAgent',    domains: ['debug', 'panic', 'race', 'nil', 'fix', 'error'] },
        { name: 'APIAgent',      domains: ['api', 'http', 'grpc', 'rest', 'fiber', 'web'] },
      ];

      const topicDomain = topic.split(':')[0] ?? '';
      const relevantAgents = AGENTS.filter(a => a.domains.some(d => topicDomain === d || topic.includes(d)));
      const votingAgents = relevantAgents.length > 0 ? relevantAgents : AGENTS;

      // Measure each agent's CKG coverage in their domains
      const agentCoverage = new Map<string, number>();
      for (const agent of votingAgents) {
        let edgeCount = 0;
        for (const domain of agent.domains) {
          const nodeKeys: string[] = [];
          const nStream = redis.scanStream({ match: `cachly:ckg:node:${domain}*`, count: 50 });
          await new Promise<void>((res, rej) => { nStream.on('data', (b: string[]) => nodeKeys.push(...b)); nStream.on('end', res); nStream.on('error', rej); });
          edgeCount += nodeKeys.length;
        }
        agentCoverage.set(agent.name, edgeCount);
      }

      const successLessons = history.filter(l => l.outcome === 'success' || l.outcome === 'partial');
      const failureLessons = history.filter(l => l.outcome === 'failure');

      if (failureLessons.length === 0) {
        return [
          `🗳️ **MADC: "${topic}"**`, '',
          `No contradictions found — all ${successLessons.length} entries have non-failure outcomes.`,
          '', `Use \`ckg_inspect(concept="${ckgSlug(topic)}")\` to explore the confidence graph.`,
        ].join('\n');
      }

      // Agent voting logic
      const votes: Array<{ agent: string; vote: 'success' | 'failure' | 'abstain'; coverage: number; reason: string }> = [];
      for (const agent of votingAgents) {
        const coverage = agentCoverage.get(agent.name) ?? 0;
        let vote: 'success' | 'failure' | 'abstain';
        let reason: string;
        if (coverage < 2) {
          vote = 'abstain'; reason = 'insufficient domain coverage';
        } else if (successLessons.length >= failureLessons.length * 2) {
          vote = 'success'; reason = `${successLessons.length}/${history.length} entries confirm success`;
        } else if (failureLessons.length >= successLessons.length * 2) {
          vote = 'failure'; reason = `${failureLessons.length}/${history.length} entries confirm failure`;
        } else {
          vote = 'abstain'; reason = `contested (${successLessons.length} success vs ${failureLessons.length} failure)`;
        }
        votes.push({ agent: agent.name, vote, coverage, reason });
      }

      const successVotes = votes.filter(v => v.vote === 'success').length;
      const failureVotes = votes.filter(v => v.vote === 'failure').length;
      const abstainVotes = votes.filter(v => v.vote === 'abstain').length;

      let resolution: 'unanimous_success' | 'unanimous_failure' | 'contested';
      let resolutionText: string;
      if (successVotes > 0 && failureVotes === 0) {
        resolution = 'unanimous_success';
        resolutionText = `✅ **Unanimous: SUCCESS** — ${successVotes} agent(s) confirm, ${abstainVotes} abstain`;
      } else if (failureVotes > 0 && successVotes === 0) {
        resolution = 'unanimous_failure';
        resolutionText = `❌ **Unanimous: FAILURE** — ${failureVotes} agent(s) confirm, ${abstainVotes} abstain`;
      } else {
        resolution = 'contested';
        resolutionText = `⚠️ **CONTESTED** — ${successVotes} success votes, ${failureVotes} failure votes, ${abstainVotes} abstain`;
      }

      // Store resolution as CKG node
      const resNodeId = ckgSlug(`resolution:${topic}`);
      const resNode = {
        id: resNodeId, domain: 'resolution', type: 'resolution', count: 1,
        ts: new Date().toISOString(), resolution, topic,
        votes: { success: successVotes, failure: failureVotes, abstain: abstainVotes },
      };
      await redis.set(`cachly:ckg:node:${resNodeId}`, JSON.stringify(resNode));

      // Write contradicts edge if contested; decay loser confidence to 0.1 if unanimous
      if (resolution === 'contested') {
        await ckgUpdateEdge(redis, ckgSlug(topic), 'contradicts', resNodeId, false);
      } else {
        // Unanimous — demote the losing side's edges to near-zero confidence
        const loserOutcome = resolution === 'unanimous_success' ? 'failure' : 'success';
        const loserLessons = (loserOutcome === 'failure' ? failureLessons : successLessons);
        if (loserLessons.length > 0) {
          // Decay all 'fixes' edges from this concept that contradict the resolution
          const fromKeys = await redis.smembers(`cachly:ckg:idx:from:${ckgSlug(topic)}`);
          for (const fk of fromKeys) {
            const er = await redis.get(fk);
            if (!er) continue;
            try {
              const edge: CKGEdge = JSON.parse(er);
              if (edge.edgeType === 'fixes' && edge.confidence > 0.15) {
                if (resolution === 'unanimous_failure') {
                  // Fix was wrong — decay to 0.1
                  edge.confidence = 0.1;
                  edge.last_updated = new Date().toISOString();
                  await redis.set(fk, JSON.stringify(edge));
                }
              }
            } catch { /* skip corrupt edges */ }
          }
        }
        // Remove the conflict marker — deliberation resolved it
        await redis.del(`cachly:ckg:conflict:${ckgSlug(topic)}`);
      }

      const lines = [
        `🗳️ **MADC Deliberation: "${topic}"**`, '',
        `📊 Evidence: ${successLessons.length} success/partial vs ${failureLessons.length} failure entries (${history.length} total)`,
        '', `**Voting agents (${votingAgents.length}):**`,
        ...votes.map(v => {
          const icon = v.vote === 'success' ? '✅' : v.vote === 'failure' ? '❌' : '⬜';
          const covBar = '▓'.repeat(Math.min(v.coverage, 5)) + '░'.repeat(Math.max(0, 5 - v.coverage));
          return `  ${icon} **${v.agent}** [${covBar}] ${v.coverage} CKG edges — ${v.reason}`;
        }),
        '', resolutionText, '',
      ];

      if (resolution === 'unanimous_success') {
        lines.push(`🔧 Failure entries superseded — store confirmed lesson: \`learn_from_attempts(topic="${topic}", outcome="success", ...)\``);
      } else if (resolution === 'unanimous_failure') {
        lines.push(`🚫 Success claims unconfirmed — re-verify: \`recall_best_solution(topic="${topic}")\``);
      } else {
        lines.push(`⚠️ Contested — run \`causal_trace\` before acting. Explore: \`ckg_inspect(concept="${ckgSlug(topic)}")\``);
      }

      lines.push('', `📝 Resolution node: \`cachly:ckg:node:${resNodeId}\``);
      return lines.join('\n');
    }

    // ── Layer 5: CLS — cls_ingest ─────────────────────────────────────────────
    case 'cls_ingest': {
      const { instance_id, source, payload: rohPayload } = args as {
        instance_id: string;
        source: 'git_commit' | 'ci_outcome' | 'ide_diagnostic';
        payload: Record<string, unknown>;
      };
      // Commit-Texte, CI-Kontext und Compiler-Meldungen kommen von Dritten: Geheimnisse
      // schwaerzen, Verdacht markieren (schreibtor.ts).
      const tor = fuerEigenenSpeicher(rohPayload, await holePersonendatenArten(instance_id, apiFetch));
      const payload = tor.felder;
      const redis = await getConnection(instance_id);
      const ts = new Date().toISOString();
      const clsKey = 'cachly:cls:events';

      if (source === 'git_commit') {
        const message = String(payload.message ?? '');
        const sha = String(payload.sha ?? '');
        const files = (Array.isArray(payload.files) ? payload.files : []) as string[];

        const domain = /^fix/i.test(message) ? 'fix' : /^feat/i.test(message) ? 'feat' : /^refactor/i.test(message) ? 'refactor' : /^test/i.test(message) ? 'test' : 'commit';
        const slug = commitThema(domain, message);
        const conceptId = ckgSlug(slug);

        await ckgUpsertNode(redis, conceptId, domain, 'commit');
        for (const f of files.slice(0, 10)) {
          const fd = f.includes('auth') ? 'auth' : f.includes('api') ? 'api' : f.includes('infra') ? 'infra' : f.includes('web') ? 'web' : 'code';
          const fileId = ckgSlug(`file:${fd}`);
          await ckgUpsertNode(redis, fileId, 'file', fd);
          await ckgUpdateEdge(redis, conceptId, 'co-occurs', fileId, true);
        }

        const schutzGit = await schutzAn(redis);
        const lessonObj = {
          topic: slug, outcome: 'success' as const, what_worked: message, what_failed: '',
          context: `CLS/git: sha=${sha}`, severity: 'minor' as const,
          file_paths: files.slice(0, 10), commands: sha ? [`git show ${sha}`] : [],
          tags: schutzGit ? mitUngeprueft(markiert(['cls', 'git'], tor.verdacht)) : markiert(['cls', 'git'], tor.verdacht), depends_on: [], recall_count: 0, ts, verified_at: ts,
          confidence: 0.6, audit_trail: [{ ts, action: 'cls_git_commit' }], version: 3, ...stempelFuer(null, { topic: slug, file_paths: files }),
        };
        await merkeVorfassung(redis, slug, JSON.stringify(lessonObj));
        const existing = await redis.get(`cachly:lesson:best:${slug}`);
        if (!existing) {
          await redis.set(`cachly:lesson:best:${slug}`, JSON.stringify(lessonObj));
          if (schutzGit) await vormerken(redis, slug);
        }

        await redis.rpush(clsKey, JSON.stringify({ source, payload: { message, sha }, ts }));
        await redis.ltrim(clsKey, -200, -1);

        return [
          `📨 **CLS Ingested: git_commit**`, '',
          `Commit \`${sha.slice(0, 8) || '?'}\`: ${message.slice(0, 80)}`,
          `Concept: \`${conceptId}\` (${domain}) · Files: ${files.length}`,
          '', `🕸️ CKG: \`${conceptId}\` + ${files.length} file edges · Lesson: \`${slug}\``,
          `💡 Inspect: \`ckg_inspect(concept="${domain}")\``,
          ...hinweise(tor),
        ].join('\n');
      }

      if (source === 'ci_outcome') {
        const status = String(payload.status ?? '');
        const prev_status = String(payload.prev_status ?? '');
        const job = String(payload.job ?? 'unknown');
        const ciCtx = String(payload.context ?? '');

        const isFixed = ['failure', 'red', 'error'].includes(prev_status) && ['success', 'green', 'passed'].includes(status);
        const isBroken = ['success', 'green', 'passed'].includes(prev_status) && ['failure', 'red', 'error'].includes(status);

        const slug = `ci:${ckgSlug(job)}`;
        const conceptId = ckgSlug(slug);
        await ckgUpsertNode(redis, conceptId, 'ci', 'job');

        if (isFixed) {
          const problemId = ckgSlug(`problem:${ckgSlug(job)}`);
          await ckgUpsertNode(redis, problemId, 'problem', 'ci-failure');
          await ckgUpdateEdge(redis, conceptId, 'fixes', problemId, true);
          const schutzCi = await schutzAn(redis);
          const lessonObj = {
            topic: slug, outcome: 'success' as const,
            what_worked: `CI job "${job}" went ${prev_status} → ${status}`,
            what_failed: `Job "${job}" was failing`, context: `CLS/ci: ${ciCtx}`,
            severity: 'major' as const, file_paths: [], commands: [],
            tags: schutzCi ? mitUngeprueft(markiert(['cls', 'ci'], tor.verdacht)) : markiert(['cls', 'ci'], tor.verdacht),
            depends_on: [], recall_count: 0, ts, verified_at: ts, confidence: 0.75,
            audit_trail: [{ ts, action: 'cls_ci_fixed' }], version: 3, ...stempelFuer(),
          };
          await merkeVorfassung(redis, slug, JSON.stringify(lessonObj));
          await redis.set(`cachly:lesson:best:${slug}`, JSON.stringify(lessonObj));
          if (schutzCi) await vormerken(redis, slug);
        } else if (isBroken) {
          const causeId = ckgSlug(`cause:${ckgSlug(job)}`);
          await ckgUpsertNode(redis, causeId, 'cause', 'ci-break');
          await ckgUpdateEdge(redis, conceptId, 'causes', causeId, false);
        }

        await redis.rpush(clsKey, JSON.stringify({ source, payload: { status, prev_status, job }, ts }));
        await redis.ltrim(clsKey, -200, -1);

        const statusIcon = isFixed ? '✅ Fixed' : isBroken ? '🔴 Broken' : '📊 Recorded';
        return [
          `📨 **CLS Ingested: ci_outcome**`, '',
          `${statusIcon}: \`${job}\` — ${prev_status || '?'} → ${status}`,
          isFixed ? `🔧 CKG \`fixes\` edge added (75% confidence)` : isBroken ? `⚡ CKG \`causes\` edge added` : `📊 State recorded`,
          `💡 Lesson: \`${slug}\`  |  Predict: \`brain_predict(context="${job}")\``,
          ...hinweise(isFixed ? tor : { geschwaerzt: tor.geschwaerzt, verdacht: [] }),
        ].join('\n');
      }

      if (source === 'ide_diagnostic') {
        const error = String(payload.error ?? '');
        const fix = String(payload.fix ?? '');
        const file = String(payload.file ?? '');

        const errorConcept = extractProblemConcept(error) ?? 'unknown-error';
        const slug = `debug:${ckgSlug(errorConcept)}`;
        const conceptId = ckgSlug(slug);
        const problemId = ckgSlug(`problem:${errorConcept}`);

        await ckgUpsertNode(redis, conceptId, 'debug', 'diagnostic');
        await ckgUpsertNode(redis, problemId, 'problem', 'compiler-error');
        await ckgUpdateEdge(redis, conceptId, 'fixes', problemId, true);

        const schutzIde = await schutzAn(redis);
        const lessonObj = {
          topic: slug, outcome: 'success' as const, what_worked: fix, what_failed: error,
          context: `CLS/ide: ${file}`, severity: 'minor' as const,
          file_paths: file ? [file] : [], commands: [],
          tags: schutzIde ? mitUngeprueft(markiert(['cls', 'ide-diagnostic'], tor.verdacht)) : markiert(['cls', 'ide-diagnostic'], tor.verdacht),
          depends_on: [], recall_count: 0, ts, verified_at: ts, confidence: 0.65,
          audit_trail: [{ ts, action: 'cls_ide_diagnostic' }], version: 3, ...stempelFuer(null, { topic: slug, file_paths: file ? [file] : [] }),
        };
        await merkeVorfassung(redis, slug, JSON.stringify(lessonObj));
        const existingL = await redis.get(`cachly:lesson:best:${slug}`);
        if (!existingL) {
          await redis.set(`cachly:lesson:best:${slug}`, JSON.stringify(lessonObj));
          if (schutzIde) await vormerken(redis, slug);
        }

        await redis.rpush(clsKey, JSON.stringify({ source, payload: { error: error.slice(0, 60), fix: fix.slice(0, 60), file }, ts }));
        await redis.ltrim(clsKey, -200, -1);

        return [
          `📨 **CLS Ingested: ide_diagnostic**`, '',
          `Error: \`${error.slice(0, 80)}\``,
          `Fix: ${fix.slice(0, 100)}`,
          file ? `File: \`${file}\`` : '',
          '', `🕸️ CKG: \`${conceptId}\` → fixes → \`${problemId}\`  |  Lesson: \`${slug}\``,
          ...hinweise(tor),
        ].filter(l => l !== '').join('\n');
      }

      return `❌ Unknown CLS source: "${source}". Valid: git_commit, ci_outcome, ide_diagnostic`;
    }

    // ── Layer 5: CLS — cls_install_hooks ─────────────────────────────────────
    case 'cls_install_hooks': {
      const { instance_id, repo_path = '.', hooks = ['git', 'ci'] } = args as {
        instance_id: string; repo_path?: string; hooks?: string[];
      };
      const hooksArr = Array.isArray(hooks) ? hooks : ['git', 'ci'];
      const lines: string[] = [`🔌 **CLS Hook Installation Guide**\n`];

      // Die Bloecke unten sind Shell-Text, der ausgefuehrt wird. instance_id und
      // repo_path kommen vom Modell: die ID nur ohne Sonderzeichen, der Pfad als
      // ein einziges Wort in einfachen Anfuehrungszeichen.
      instanzIdFuerSkript(instance_id);
      if (hooksArr.includes('git')) {
        const hookScript = buildClsPostCommitHook(instance_id);
        const hookDatei = alsShellWort(`${repo_path}/.git/hooks/post-commit`);

        lines.push(`### Git post-commit hook`);
        lines.push(`**Quick install (run once per repo):**`);
        lines.push('```sh');
        // >> statt >: ein bestehender post-commit-Hook (husky, eigene
        // Skripte) darf nicht stillschweigend geleert werden — dieselbe
        // Fehlerklasse wie der autopilot-Text, der CLAUDE.md plattmachte
        // (Bojan Tomic, dev.to, 02.09.2026). Der grep-Waechter davor haelt
        // den Anhang idempotent: zweimal installieren doppelt nichts.
        lines.push(`touch ${hookDatei}`);
        lines.push(`grep -q 'cachly CLS' ${hookDatei} || cat >> ${hookDatei} << 'HOOK'`);
        lines.push(hookScript);
        lines.push(`HOOK`);
        lines.push(`chmod +x ${hookDatei}`);
        lines.push('```');
        lines.push(`After install: every \`git commit\` automatically updates your brain's CKG.`);
        lines.push('');
      }

      if (hooksArr.includes('ci')) {
        lines.push(`### GitHub Actions CI outcome hook`);
        lines.push(`**Add at the end of each job** (after build/test steps):`);
        lines.push('```yaml');
        lines.push(`- name: cachly CLS — record CI outcome`);
        lines.push(`  if: always()`);
        lines.push(`  run: |`);
        lines.push(`    npx -y @cachly-dev/mcp-server@latest cls-ingest \\`);
        lines.push(`      "{\\"instance_id\\":\\"${instance_id}\\",\\"source\\":\\"ci_outcome\\",\\"payload\\":{\\"status\\":\\"\${{ job.status }}\\",\\"prev_status\\":\\"unknown\\",\\"job\\":\\"\${{ github.job }}\\",\\"context\\":\\"github-actions run \${{ github.run_number }}\\"}}" || true`);
        lines.push(`  env:`);
        lines.push(`    CACHLY_JWT: \${{ secrets.CACHLY_JWT }}`);
        lines.push('```');
        lines.push('');
      }

      lines.push(`💡 Once installed: \`brain_search(query="cls")\` to verify events are arriving.`);
      lines.push(`📊 Monitor CKG growth: \`ckg_inspect(concept="ci")\` or \`ckg_inspect(concept="fix")\``);
      return lines.join('\n');
    }

    // ── Layer 6: FedBrain — fedbrain_contribute ───────────────────────────────
    case 'fedbrain_contribute': {
      const { instance_id, lesson_key, visibility = 'public' } = args as {
        instance_id: string; lesson_key: string; visibility?: string;
      };
      const redis = await getConnection(instance_id);

      // Nur teamweite Lektionen gehen in die Commons (12.11.2026). Bis 0.10.248
      // nahm dieses Werkzeug jede Lektion, deren Namen man kannte, und schickte
      // sie an die globalen Commons, die jedes Brain durchsucht: private und
      // Gruppen-Lektionen eingeschlossen, auch die eines Kollegen. Die Absage
      // ist wortgleich mit "nicht gefunden", sonst verriete sie, dass es eine
      // private Lektion dieses Namens gibt. Der Hinweis auf die Regel steht
      // deshalb in JEDER Absage, nicht nur in dieser.
      const nichtGefunden =
        `❌ Lesson \`${lesson_key}\` not found. Store it first with \`learn_from_attempts\`.\n` +
        `Only team-wide lessons can go to the Commons; private and group-only lessons count as not found here.`;
      const raw = await redis.get(`cachly:lesson:best:${lesson_key}`);
      if (!raw) return nichtGefunden;

      const gespeichert = safeJsonParse(raw, null as null | { topic: string; outcome: string; what_worked: string; what_failed?: string; tags?: string[]; commands?: string[]; severity?: string; ts?: string; visibility?: string; group?: unknown });
      if (!gespeichert) return `❌ Lesson \`${lesson_key}\` data is corrupted. Re-store with \`learn_from_attempts\`.`;
      if (!istTeamweit(gespeichert, true)) return nichtGefunden;

      // Tor zu den Fremden (schreibtor.ts): alles, was in die Commons geht, laeuft vorher durch den
      // Geheimnis-Filter und den Tuersteher. Aeltere Lektionen sind nie gefiltert worden; eine beim
      // Speichern markierte Lektion geht nie weiter. Verdacht = nichts wird gesendet, auch kein Zertifikat.
      const ziel = fuerWeitergabe(
        { topic: gespeichert.topic, what_worked: gespeichert.what_worked, what_failed: gespeichert.what_failed ?? '', tags: gespeichert.tags ?? [] },
        'the Commons',
      );
      if (!ziel.ok) return ziel.meldung;
      if (istMarkiert(gespeichert)) {
        return `⛔ Tuersteher (security gate): the lesson \`${lesson_key}\` was flagged as suspicious when it was saved — NOT passed on to the Commons. Nothing was sent. Check the content, then save it again with \`learn_from_attempts\` without the instruction.`;
      }
      const lesson = { ...gespeichert, ...ziel.felder };

      const domainTokens = [lesson.topic.split(':')[0], ...(lesson.tags ?? [])].filter(Boolean);
      const domainFingerprint = [...new Set(domainTokens)].sort().join(',');

      // HMAC certificate ID (non-reversible, privacy-safe)
      const certContent = `${lesson.topic}:${lesson.outcome}:${lesson.what_worked}`;
      const certId = createHmac('sha256', `cachly-fedbrain:${instance_id}`).update(certContent).digest('hex').slice(0, 16);

      const cert = {
        cert_id: certId, lesson_key, visibility,
        domain_fingerprint: domainFingerprint,
        contributed_at: new Date().toISOString(),
        confirm_count: 0,
        trust_score: lesson.outcome === 'success' ? 0.85 : 0.5,
      };
      await redis.set(`cachly:fedbrain:cert:${certId}`, JSON.stringify(cert));
      await redis.sadd('cachly:fedbrain:contributed', certId);

      // Try global commons via syndication API
      let syndicationResult: string;
      try {
        await apiFetch('/api/v1/syndication/contribute', {
          method: 'POST',
          body: JSON.stringify({
            topic: lesson.topic, outcome: lesson.outcome,
            what_worked: lesson.what_worked, what_failed: lesson.what_failed ?? '',
            severity: lesson.severity ?? 'major', cert_id: certId,
            domain_fingerprint: domainFingerprint, visibility,
          }),
        });
        syndicationResult = `✅ Contributed to global commons`;
      } catch {
        syndicationResult = `📦 Stored locally (commons API unavailable — will sync when online)`;
      }

      return [
        `🌐 **FedBrain Contribute: "${lesson_key}"**`, '',
        `📜 Certificate: \`${certId}\``,
        `🏷️ Domain fingerprint: ${domainTokens.slice(0, 6).map(t => `\`${t}\``).join(', ')}`,
        `🔒 Visibility: ${visibility}`,
        '', syndicationResult,
        ...(ziel.geschwaerzt.length ? [weitergabeHinweis(ziel.geschwaerzt)] : []), '',
        `💡 At 10 independent confirms → 🏆 Gold Standard`,
        `🔍 Search: \`fedbrain_search(query="${lesson.topic.split(':').slice(-1)[0]}")\``,
      ].join('\n');
    }

    // ── Layer 6: FedBrain — fedbrain_search ──────────────────────────────────
    case 'fedbrain_search': {
      const { instance_id, query, context_hints = [], limit = 10 } = args as {
        instance_id: string; query: string; context_hints?: string[]; limit?: number;
      };
      const redis = await getConnection(instance_id);

      // Build local domain context from contributed certificates + explicit hints
      const contribIds = await redis.smembers('cachly:fedbrain:contributed');
      const localDomains = new Map<string, number>();
      for (const certId of contribIds.slice(0, 30)) {
        const certRaw = await redis.get(`cachly:fedbrain:cert:${certId}`);
        if (!certRaw) continue;
        try {
          const cert = JSON.parse(certRaw) as { domain_fingerprint?: string };
          for (const d of (cert.domain_fingerprint ?? '').split(',').filter(Boolean)) {
            localDomains.set(d, (localDomains.get(d) ?? 0) + 1);
          }
        } catch { /* skip */ }
      }
      for (const hint of (Array.isArray(context_hints) ? context_hints : [])) {
        localDomains.set(hint.toLowerCase(), (localDomains.get(hint.toLowerCase()) ?? 0) + 2);
      }

      // Search global commons
      type SynResult = { id: string; topic: string; category: string; outcome: string; what_worked: string; what_failed?: string; severity: string; confirm_count: number; created_at: string; domain_fingerprint?: string };
      let results: SynResult[] = [];
      // Set when the commons API call fails — the results below come from this
      // single machine's local lessons, not from the confirmed global network.
      // The reply must say so; printing them as unlabeled commons hits would
      // dress a network outage up as confirmed world knowledge.
      let usedLocalFallback = false;
      try {
        const params = new URLSearchParams({ q: query, limit: String(Math.min((limit as number) * 2, 50)) });
        const res = await apiFetch<{ results: SynResult[]; count: number }>(`/api/v1/syndication/search?${params}`);
        results = res.results ?? [];
      } catch {
        usedLocalFallback = true;
        // Fallback: search local lessons
        const lessonKeys: string[] = [];
        const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
        await new Promise<void>((res, rej) => { lStream.on('data', (b: string[]) => lessonKeys.push(...b)); lStream.on('end', res); lStream.on('error', rej); });
        for (const k of lessonKeys.slice(0, 60)) {
          const r = await redis.get(k);
          if (!r) continue;
          // Der Ersatzweg zeigt eigene Lektionen: nur Teamweites (12.11.2026).
          if (teamweitLesbar(r) === null) continue;
          try {
            const l = JSON.parse(r) as { topic: string; outcome: string; what_worked?: string; what_failed?: string; severity?: string; ts?: string };
            const haystack = `${l.topic} ${l.what_worked ?? ''} ${l.what_failed ?? ''}`.toLowerCase();
            if (query.toLowerCase().split(/\s+/).some(t => t.length > 2 && haystack.includes(t))) {
              results.push({ id: k.split(':').pop() ?? k, topic: l.topic, category: l.topic.split(':')[0], outcome: l.outcome, what_worked: l.what_worked ?? '', severity: l.severity ?? 'major', confirm_count: 0, created_at: l.ts ?? new Date().toISOString() });
            }
          } catch { /* skip */ }
        }
      }

      const fallbackNotice = usedLocalFallback
        ? ` — ⚠️ Commons unreachable, local fallback (this machine only, not confirmed by the network)`
        : '';

      if (results.length === 0) {
        return [`🌐 **FedBrain Search: "${query}"**${fallbackNotice}`, '', `No results. Contribute: \`fedbrain_contribute(lesson_key="fix:...")\``].join('\n');
      }

      // Context-weighted ranking
      const ranked = results.map(r => {
        const rDomains = (r.domain_fingerprint ?? r.category ?? '').split(',').filter(Boolean);
        const overlap = rDomains.reduce((s, d) => s + (localDomains.get(d) ?? 0), 0);
        const contextScore = localDomains.size > 0 ? overlap / Math.max(1, localDomains.size + rDomains.length) : 0;
        const confirmedScore = Math.min(1, r.confirm_count / 10);
        const weightedScore = (contextScore * 0.4) + (confirmedScore * 0.4) + (r.outcome === 'success' ? 0.2 : 0);
        // A fallback result never earned network confirmations — it cannot be a
        // Gold Standard no matter what confirm_count says.
        return { ...r, weightedScore, isGoldStandard: !usedLocalFallback && r.confirm_count >= 10 };
      }).sort((a, b) => b.weightedScore - a.weightedScore).slice(0, limit as number);

      const lines = [`🌐 **FedBrain Search: "${query}"** — ${ranked.length} result${ranked.length !== 1 ? 's' : ''} (context-weighted)${fallbackNotice}\n`];
      for (const r of ranked) {
        const icon = r.outcome === 'success' ? '✅' : r.outcome === 'failure' ? '❌' : '⚠️';
        const goldBadge = r.isGoldStandard ? ' 🏆 _Gold Standard_' : (!usedLocalFallback && r.confirm_count >= 3) ? ` ✓${r.confirm_count}` : '';
        const ctxPct = Math.round(r.weightedScore * 100);
        lines.push(`${icon}${goldBadge} **\`${r.topic}\`** [ctx: ${ctxPct}%]`);
        if (r.what_worked) lines.push(`  ✅ ${r.what_worked.slice(0, 150)}`);
        if (r.what_failed) lines.push(`  ❌ ${r.what_failed.slice(0, 80)}`);
        lines.push(`  _${r.confirm_count} confirm${r.confirm_count !== 1 ? 's' : ''}  |  id: \`${r.id}\`_`, '');
      }
      if (localDomains.size > 0) {
        const topDomains = [...localDomains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([d, n]) => `\`${d}\`(${n})`).join(', ');
        lines.push(`🎯 Your context: ${topDomains}`);
      }
      lines.push(`💡 Confirm a result: \`fedbrain_confirm(id="<id>", topic="<topic>", outcome="worked")\``);
      return lines.join('\n');
    }

    // ── Layer 6: FedBrain — fedbrain_confirm ─────────────────────────────────
    case 'fedbrain_confirm': {
      // The commons confirm endpoint keys on the syndicated lesson id
      // (POST /api/v1/syndication/:id/confirm). `id` comes from fedbrain_search
      // results; `topic` is kept for the LOCAL CKG confidence edge and display.
      const { instance_id, id, topic, outcome } = args as {
        instance_id: string; id?: string; topic?: string;
        outcome: 'worked' | 'partially_worked' | 'did_not_work';
      };
      if (!id) {
        return [
          `❌ **FedBrain Confirm** needs the lesson \`id\` from \`fedbrain_search\` results.`,
          `Run \`fedbrain_search(query="...")\`, copy the id shown next to a result,`,
          `then: \`fedbrain_confirm(id="<id>", topic="<topic>", outcome="worked")\`.`,
        ].join('\n');
      }
      const redis = await getConnection(instance_id);
      const ts = new Date().toISOString();

      const confirmEntry = JSON.stringify({ id, topic, outcome, ts });
      await redis.rpush('cachly:fedbrain:confirmations', confirmEntry);
      await redis.ltrim('cachly:fedbrain:confirmations', -200, -1);

      // Update local CKG confidence (only when we know which topic this maps to).
      const worked = outcome === 'worked';
      const partial = outcome === 'partially_worked';
      if (topic) {
        await ckgUpdateEdge(redis, ckgSlug(topic), 'fixes', ckgSlug(`syndicated:${topic}`), worked, partial);
      }

      // Propagate to global commons — id in the PATH, body ignored server-side.
      let propResult: string;
      try {
        await apiFetch(`/api/v1/syndication/${encodeURIComponent(id)}/confirm`, { method: 'POST' });
        propResult = `✅ Confirmation propagated to global commons`;
      } catch {
        await redis.rpush('cachly:fedbrain:pending_confirms', confirmEntry);
        await redis.ltrim('cachly:fedbrain:pending_confirms', -50, -1);
        propResult = `📦 Queued locally (API unavailable — will propagate on next online session)`;
      }

      const icon = worked ? '✅' : partial ? '⚠️' : '❌';
      const label = topic ?? id;
      return [
        `${icon} **FedBrain Confirm: "${label}"** → ${outcome}`, '',
        propResult, '',
        topic
          ? `🕸️ CKG confidence ${worked || partial ? 'boosted' : 'reduced'} for \`${ckgSlug(topic)}\``
          : `🕸️ Local CKG unchanged (pass \`topic\` to also update your own confidence graph)`,
        `💡 Your confirmation helps other brains worldwide.`,
        `📊 Status: \`fedbrain_status(instance_id="...")\``,
      ].join('\n');
    }

    // ── Layer 6: FedBrain — fedbrain_status ──────────────────────────────────
    case 'fedbrain_status': {
      const { instance_id } = args as { instance_id: string };
      const redis = await getConnection(instance_id);

      const contribIds = await redis.smembers('cachly:fedbrain:contributed');
      const confirmsRaw = await redis.lrange('cachly:fedbrain:confirmations', -10, -1);
      const pendingConfirms = await redis.llen('cachly:fedbrain:pending_confirms');
      const confirms = confirmsRaw.map(r => { try { return JSON.parse(r) as { topic: string; outcome: string; ts: string }; } catch { return null; } }).filter(Boolean) as Array<{ topic: string; outcome: string; ts: string }>;

      const certDetails: Array<{ cert_id: string; lesson_key: string; confirm_count: number; trust_score: number; isGold: boolean }> = [];
      for (const certId of contribIds.slice(0, 15)) {
        const raw = await redis.get(`cachly:fedbrain:cert:${certId}`);
        if (!raw) continue;
        try {
          const cert = JSON.parse(raw) as { cert_id: string; lesson_key: string; confirm_count?: number; trust_score?: number };
          certDetails.push({ cert_id: cert.cert_id, lesson_key: cert.lesson_key, confirm_count: cert.confirm_count ?? 0, trust_score: cert.trust_score ?? 0.5, isGold: (cert.confirm_count ?? 0) >= 10 });
        } catch { /* skip */ }
      }

      const lines = [
        `🌐 **FedBrain Status**\n`,
        `### 📤 Contributed Lessons: ${contribIds.length}`,
      ];

      if (certDetails.length > 0) {
        for (const c of certDetails) {
          const goldBadge = c.isGold ? ' 🏆 Gold Standard' : '';
          const confBar = '█'.repeat(Math.min(10, c.confirm_count)) + '░'.repeat(Math.max(0, 10 - c.confirm_count));
          lines.push(`  \`${c.lesson_key}\` [${confBar}] ×${c.confirm_count}${goldBadge}`);
        }
      } else {
        lines.push(`  _None yet. Contribute with \`fedbrain_contribute(lesson_key="fix:...")\`_`);
      }

      lines.push('', `### 📥 Recent Confirmations: ${confirms.length}`);
      if (confirms.length > 0) {
        for (const c of confirms.slice(-5)) {
          const icon = c.outcome === 'worked' ? '✅' : c.outcome === 'partially_worked' ? '⚠️' : '❌';
          lines.push(`  ${icon} \`${c.topic}\` — ${c.outcome} (${new Date(c.ts).toLocaleDateString('de-DE')})`);
        }
      } else {
        lines.push(`  _None yet. Confirm syndicated lessons with \`fedbrain_confirm\`_`);
      }

      if (pendingConfirms > 0) {
        lines.push('', `⚠️ ${pendingConfirms} confirmation${pendingConfirms !== 1 ? 's' : ''} pending propagation`);
      }

      lines.push('', '---',
        `**Contribute:** \`fedbrain_contribute(lesson_key="fix:...")\``,
        `**Search:** \`fedbrain_search(query="...")\``,
        `**Confirm:** \`fedbrain_confirm(id="...", topic="...", outcome="worked")\``,
      );
      return lines.join('\n');
    }

    // ── Layer 6: FedBrain — brain_federate ───────────────────────────────────
    case 'brain_federate': {
      const { instance_id, source, domain, min_confidence = 0.6, dry_run = false } = args as {
        instance_id: string; source: string; domain: string;
        min_confidence?: number; dry_run?: boolean;
      };
      if (instance_id === source) return `❌ Source and destination cannot be the same brain.`;

      const destRedis = await getConnection(instance_id);
      const srcRedis = await getConnection(source);

      const domainPattern = domain === '*' ? 'cachly:ckg:node:*' : `cachly:ckg:node:${domain}*`;

      // Scan source CKG nodes matching the domain
      const nodeKeys: string[] = [];
      const nStream = srcRedis.scanStream({ match: domainPattern, count: 100 });
      await new Promise<void>((res, rej) => { nStream.on('data', (b: string[]) => nodeKeys.push(...b)); nStream.on('end', res); nStream.on('error', rej); });

      if (nodeKeys.length === 0) {
        return [
          `🧠 **brain_federate: "${domain}"**`, '',
          `No CKG nodes found in source brain for domain \`${domain}\`.`,
          `The source brain may not have knowledge in this area yet.`,
          `Try: \`fedbrain_search(query="${domain}")\` to find global commons knowledge instead.`,
        ].join('\n');
      }

      // Transfer nodes + their outgoing edges
      let nodesTransferred = 0;
      let edgesTransferred = 0;
      let lessonsTransferred = 0;
      let skippedLowConf = 0;
      let geschwaerztAnzahl = 0;
      let markiertAnzahl = 0;
      let personenAnzahl = 0;
      const personenArten = await holePersonendatenArten(instance_id, apiFetch);
      const transferLog: string[] = [];

      // Nur Teamweites wandert in ein anderes Brain (12.11.2026). Bis 0.10.248
      // kopierte dieses Werkzeug jede Lektion samt Knoten und Kanten — auch
      // private und Gruppen-Lektionen, die im Ziel-Brain dann Leute lesen, die
      // sie nie sehen sollten. Ein Knoten heisst wie seine Lektion; ist die nicht
      // teamweit, bleiben Knoten, Lektion und JEDE Kante, die ihn nennt, im
      // Quell-Brain. Ein Knoten ohne Lektion verraet nichts und geht mit.
      // Unlesbar zaehlt als nicht teamweit (im Zweifel zu, wie teamweitLesbar).
      let nichtTeamweit = 0;
      const teamweitCache = new Map<string, boolean>();
      const knotenTeamweit = async (id: string): Promise<boolean> => {
        const bekannt = teamweitCache.get(id);
        if (bekannt !== undefined) return bekannt;
        const roh = await srcRedis.get(`cachly:lesson:best:${id}`);
        const ok = roh === null || teamweitLesbar(roh) !== null;
        teamweitCache.set(id, ok);
        return ok;
      };

      for (const nk of nodeKeys) {
        const nodeRaw = await srcRedis.get(nk);
        if (!nodeRaw) continue;
        let node: CKGNode;
        try { node = JSON.parse(nodeRaw); } catch { continue; }
        if (!(await knotenTeamweit(node.id))) { nichtTeamweit++; continue; }

        if (!dry_run) await destRedis.set(nk, nodeRaw);
        nodesTransferred++;

        // Transfer outgoing edges for this node
        const edgeKeys = await srcRedis.smembers(`cachly:ckg:idx:from:${node.id}`);
        for (const ek of edgeKeys) {
          const edgeRaw = await srcRedis.get(ek);
          if (!edgeRaw) continue;
          let edge: CKGEdge;
          try { edge = JSON.parse(edgeRaw); } catch { continue; }
          if (edge.confidence < (min_confidence as number)) { skippedLowConf++; continue; }
          if (!(await knotenTeamweit(edge.to))) continue;
          if (!dry_run) {
            await destRedis.set(ek, edgeRaw);
            await destRedis.sadd(`cachly:ckg:idx:from:${edge.from}`, ek);
            await destRedis.sadd(`cachly:ckg:idx:to:${edge.to}`, ek);
          }
          edgesTransferred++;
        }

        // Transfer best-lesson for the same topic slug
        const lessonKey = `cachly:lesson:best:${node.id}`;
        const lessonRaw = await srcRedis.get(lessonKey);
        if (lessonRaw) {
          // Die Lektion kommt aus einem anderen Brain und wurde dort vielleicht nie gefiltert:
          // beim Kopieren Geheimnisse schwaerzen, Verdacht markieren (schreibtor.ts).
          const quelle = safeJsonParse<(Record<string, unknown> & { topic: string; outcome: string; what_worked?: string }) | null>(lessonRaw, null);
          if (!quelle || typeof quelle !== 'object') continue;
          const tor = fuerEigenenSpeicher(quelle, personenArten);
          if (tor.geschwaerzt.length) geschwaerztAnzahl++;
          if (tor.personendaten?.length) personenAnzahl++;
          if (tor.verdacht.length) markiertAnzahl++;
          const schutzZiel = !dry_run && await schutzAn(destRedis);
          const markierteTags = tor.verdacht.length ? markiert(tor.felder.tags, tor.verdacht) : tor.felder.tags;
          const l = tor.verdacht.length || schutzZiel
            ? { ...tor.felder, tags: schutzZiel ? mitUngeprueft(markierteTags) : markierteTags }
            : tor.felder;
          if (!dry_run) {
            await destRedis.set(lessonKey, JSON.stringify(l));
            if (schutzZiel) await vormerken(destRedis, node.id);
          }
          lessonsTransferred++;
          if (transferLog.length < 8) {
            const icon = l.outcome === 'success' ? '✅' : l.outcome === 'failure' ? '❌' : '⚠️';
            transferLog.push(`  ${icon} \`${l.topic}\` — ${(l.what_worked ?? '').slice(0, 80)}`);
          }
        }
      }

      // Record federation provenance
      if (!dry_run) {
        const provEntry = JSON.stringify({
          source, domain, transferred_at: new Date().toISOString(),
          nodes: nodesTransferred, edges: edgesTransferred, lessons: lessonsTransferred,
        });
        await destRedis.rpush('cachly:fedbrain:federations', provEntry);
        await destRedis.ltrim('cachly:fedbrain:federations', -50, -1);
      }

      const dryTag = dry_run ? ' (DRY RUN — no writes)' : '';
      const lines = [
        `🧠 **brain_federate: "${domain}"**${dryTag}`, '',
        `📤 Source: \`${source}\``,
        `📥 Destination: \`${instance_id}\``,
        `🔍 Domain filter: \`${domain}\`  |  min_confidence: ${min_confidence}`,
        '',
        `### Transfer Summary`,
        `  🕸️ CKG nodes:  ${nodesTransferred}`,
        `  🔗 CKG edges:  ${edgesTransferred}  (${skippedLowConf} skipped, confidence < ${min_confidence})`,
        `  📚 Lessons:    ${lessonsTransferred}`,
        ...(nichtTeamweit > 0
          ? [`  🔒 ${nichtTeamweit} not team-wide (private, group-only or unreadable) stayed in the source brain: lesson, node and every edge naming it.`]
          : []),
        ...zaehlHinweise(geschwaerztAnzahl, markiertAnzahl, `${lessonsTransferred} copied lessons`, personenAnzahl),
        '',
      ];
      if (transferLog.length > 0) {
        lines.push(`### Sample lessons transferred:`, ...transferLog);
        if (lessonsTransferred > transferLog.length) lines.push(`  _... and ${lessonsTransferred - transferLog.length} more_`);
        lines.push('');
      }
      if (dry_run) {
        lines.push(`💡 Run without \`dry_run: true\` to apply the transfer.`);
      } else {
        lines.push(`✅ Transfer complete. Your brain now has the \`${domain}\` knowledge from \`${source}\`.`);
        lines.push(`🔍 Explore: \`ckg_inspect(concept="${domain}")\`  |  \`recall_best_solution(topic="${domain}:...")\``);
      }
      return lines.join('\n');
    }

    // ── crystal_view ──────────────────────────────────────────────────────────
    case 'crystal_view': {
      const { instance_id, show_raw = false } = args as { instance_id: string; show_raw?: boolean };
      const redis = await getConnection(instance_id);

      const raw = await redis.get('cachly:crystal:latest');
      if (!raw) {
        return [
          `💎 **Memory Crystal: not yet created**`, '',
          `No crystal found. Create one with \`memory_crystalize()\` to compress your accumulated wisdom.`,
          '', `💡 Tip: run \`memory_crystalize\` monthly for best results.`,
        ].join('\n');
      }

      type Crystal = { label: string; ts: string; session_count: number; lesson_count: number; top_patterns: Array<{ category: string; insight: string; count: number }>; categories: string[]; created_from: string };
      const crystal = safeJsonParse<Crystal | null>(raw, null);
      if (!crystal) return `❌ Memory Crystal data is corrupted. Re-create with \`memory_crystalize()\`.`;
      const age = Math.floor((Date.now() - new Date(crystal.ts).getTime()) / 86400000);
      const freshEmoji = age <= 7 ? '🟢' : age <= 30 ? '🟡' : '🔴';

      const lines = [
        `💎 **Memory Crystal: ${crystal.label}**`, '',
        `📅 Created: ${new Date(crystal.ts).toLocaleDateString('de-DE')} (${age}d ago ${freshEmoji})`,
        `📊 Compressed from: ${crystal.created_from}`,
        `🗂️ Categories: ${crystal.categories.slice(0, 10).map(c => `\`${c}\``).join(', ')}${crystal.categories.length > 10 ? ` +${crystal.categories.length - 10} more` : ''}`,
        '',
        `**🔑 Top patterns (${crystal.top_patterns.length}):**`,
      ];
      for (const p of crystal.top_patterns) {
        lines.push(`  • **${p.category}** (${p.count}×): ${p.insight.slice(0, 110)}`);
      }
      if (age > 30) {
        lines.push('', `⚠️ Crystal is ${age}d old — run \`memory_crystalize()\` to refresh it.`);
      }
      if (show_raw) {
        lines.push('', '```json', JSON.stringify(crystal, null, 2), '```');
      }

      // Team Crystal (W8): the cross-person, causal layer — shown alongside the
      // per-brain crystal when team_crystallize has been run.
      const teamRaw = await redis.get('cachly:crystal:team:latest').catch(() => null);
      if (teamRaw) {
        type TeamPattern = { concept: string; author_count: number; authors: string[]; convergent_fix: string; fix_topic: string; spans: string[] };
        type TeamCrystal = { label: string; ts: string; contributors: number; analysed: number; patterns: TeamPattern[] };
        const tc = safeJsonParse<TeamCrystal | null>(teamRaw, null);
        if (tc && tc.patterns?.length) {
          const tcAge = Math.floor((Date.now() - new Date(tc.ts).getTime()) / 86400000);
          lines.push('', `---`, `💠 **Team Crystal: ${tc.label}** _(${tcAge}d ago · ${tc.contributors} contributors)_`,
            `_Fixes multiple teammates independently converged on — the team-wide layer:_`);
          for (const p of tc.patterns.slice(0, 5)) {
            lines.push(`  • 🧩 **${p.concept}** — ${p.author_count} people (${p.authors.map(a => `@${a}`).join(', ')}): ${p.convergent_fix.slice(0, 90)}`);
          }
        }
      }

      lines.push('', `💡 Refresh: \`memory_crystalize()\` · \`team_crystallize()\`  |  Recover: \`compact_recover(instance_id="...")\``);
      return lines.join('\n');
    }

    // ── compact_recover ───────────────────────────────────────────────────────
    case 'compact_recover': {
      const { instance_id, focus = '' } = args as { instance_id: string; focus?: string };
      const redis = await getConnection(instance_id);

      const lines = [`🔁 **Compact Recovery Briefing**\n`];

      // Alle Lektionen in einer Runde; bis 0.14.84 ein GET je Lektion, nacheinander.
      const lektionen = await leseLektionen(redis);
      const rahmen = serverBereich({ lektionen });
      const bereich = rahmen && nenntFremdes(focus, rahmen) ? null : rahmen;
      const { hier } = trenne(lektionen, bereich);

      // 1. Der Anker: Regeln, Ziel, Sperren, was nicht mehr gilt (anker.ts, hoechstens 350 Token). Er steht zuerst.
      const anker = istMehrmandant() ? baueAnker(hier.filter(darfEingeblendetWerden), null).text : ankerNachVerdichtung(hier);
      if (anker) lines.push(anker, '');

      // 2. Memory Crystal
      const crystal = safeJsonParse<{ label: string; session_count: number; lesson_count: number; top_patterns: Array<{ category: string; insight: string }> } | null>(
        await redis.get('cachly:crystal:latest'), null);
      if (crystal) {
        const f = focus.toLowerCase();
        const muster = crystal.top_patterns
          .filter((p) => !bereich || !fremdesProjekt({ topic: p.category }, bereich))
          .filter((p) => !f || p.category.toLowerCase().includes(f) || p.insight.toLowerCase().includes(f)).slice(0, 4);
        lines.push(`### 💎 Memory Crystal: ${crystal.label}`, `Compressed from ${crystal.session_count} sessions, ${crystal.lesson_count} lessons.`);
        for (const p of muster) lines.push(`  • **${p.category}**: ${p.insight.slice(0, 100)}`);
        lines.push('');
      }

      // 3. Letzte Sitzung und 4. Uebergabe: nur aus diesem Projekt, und kein Wort aus einem Eintrag, der beim
      // Speichern als moegliche Anweisung auffiel (wie in session_start).
      const ZURUECK = '⚠ Withheld: flagged when saved as a possible instruction.';
      const sess = waehleStand<{ summary?: string }>(await leseStand(redis, kontoSchluessel(redis, 'cachly:session:last')), bereich);
      if (sess.wert?.summary) {
        lines.push(`### 🕐 Last Session`, notizVerdacht(sess.wert) ? ZURUECK : `Summary: ${sess.wert.summary.slice(0, 300)}`, '');
      }
      const ueb = waehleStand<{ remaining_tasks?: string[]; instructions?: string; context_summary?: string; blocked_on?: string }>(
        await leseStand(redis, kontoSchluessel(redis, 'cachly:session:handoff')), bereich);
      if (ueb.wert) {
        const h = ueb.wert;
        lines.push(`### 📋 Handoff (from last window)`);
        if (notizVerdacht(h)) lines.push(ZURUECK);
        else {
          if (h.context_summary) lines.push(`Context: ${h.context_summary.slice(0, 200)}`);
          if (h.remaining_tasks?.length) lines.push(`Remaining tasks:`, ...h.remaining_tasks.slice(0, 5).map((t) => `  • ${t}`));
          if (h.instructions) lines.push(`⚠️ Instructions: ${h.instructions.slice(0, 200)}`);
          if (h.blocked_on) lines.push(`🚧 Blocked on: ${h.blocked_on}`);
        }
        lines.push('');
      }

      // 5. WIP registry
      const wip = safeJsonParse<{ content?: string } | null>(await redis.get(kontoSchluessel(redis, 'cachly:ctx:wip-registry')), null);
      if (wip?.content) lines.push(`### 🔧 WIP Registry`, wip.content.slice(0, 400), '');

      // 6. Offene Punkte der Roadmap: eine Hash-Tabelle je Brain, wie in session_start. Bis 0.14.84 las dieser Abschnitt
      // sie als Text; mit einer Roadmap im Brain brach das ganze Werkzeug mit WRONGTYPE ab.
      const openItems = Object.values(await redis.hgetall(`cachly:roadmap:${instance_id}`).catch(() => ({}))).flatMap((r) => {
        const item = safeJsonParse<{ title?: string; status?: string } | null>(String(r), null);
        return item && (item.status === 'in-progress' || item.status === 'blocked') ? [`  • [${item.status}] ${item.title ?? ''}`] : [];
      });
      if (openItems.length > 0) lines.push(`### 🚧 Open Items`, ...openItems.slice(0, 5), '');

      // 7. Focus-relevant lessons: gueltige, aus diesem Projekt. Bis 0.14.84 standen hier auch ersetzte und abgelaufene.
      if (focus) {
        const relevant = hier.filter((l) => String(l.topic ?? '').toLowerCase().includes(focus.toLowerCase()) && l.what_worked && darfEingeblendetWerden(l));
        if (relevant.length > 0) {
          lines.push(`### 💡 Relevant Lessons for "${focus}"`, ...relevant.slice(0, 4).map((l) => `  • **${l.topic}**: ${String(l.what_worked).slice(0, 100)}`), '');
        }
      }

      if (lines.length <= 1) {
        lines.push(`_No brain data found. Start accumulating knowledge with \`learn_from_attempts\` and \`session_start\`._`);
      }
      lines.push(`---`, `🧠 Brain is ready. Continue your work with what stands above.`);
      return lines.join('\n');
    }

    // ── brain_from_git ────────────────────────────────────────────────────────
    case 'brain_from_git': {
      const startedAt = Date.now();
      const { instance_id, repo_path = '.', limit = 100, branch = 'HEAD', since = '', incremental = true } = args as {
        instance_id: string; repo_path?: string; limit?: number; branch?: string; since?: string; incremental?: boolean;
      };
      const { resolve } = await import('node:path');

      const repoDir = resolve(repo_path);
      const maxCommits = Math.max(1, Math.floor(Math.min(Number(limit) || 100, 500)));
      // branch kommt vom Modell und steht als eigenes Argument bei Git. Beginnt
      // er mit "-", liest Git ihn als Option ("--output=<datei>" schreibt eine Datei).
      if (typeof branch !== 'string' || beginntMitBindestrich(branch)) {
        return '❌ Ungueltiger `branch`: darf nicht mit "-" beginnen.';
      }

      // Semaphore: max 10 concurrent git subprocesses per MCP process
      await _gitSemAcquire();
      try {
      // Verify it's a git repo
      try {
        if (!pruefeOrdner(repoDir)) throw new Error('kein Ordner');
        gitLesen(repoDir, ['rev-parse', '--git-dir'], { stderr: 'pipe' });
      } catch (e) {
        // Den Ordner gibt es (pruefeOrdner), also fehlt Git selbst, zum Beispiel in einem schlanken Container-Abbild.
        if ((e as { code?: unknown }).code === 'ENOENT') return '❌ Git is not installed here, or not on the PATH. The lessons come from your git history. Install it (https://git-scm.com/downloads) and try again.';
        return `❌ Not a git repository: \`${repoDir}\`. Pass \`repo_path\` pointing to a git checkout.`;
      }

      // Erst jetzt: Ein falscher Ordner braucht keine Verbindung, und ohne Netz stuende sonst der falsche Grund da.
      const redis = await getConnection(instance_id);

      // Incremental mode: resume from last processed commit SHA
      const lastShaKey = startpunktSchluessel(repoDir);
      let lastSha = '';
      let isIncremental = false;
      if (incremental !== false && !since) {
        lastSha = (await redis.get(lastShaKey)) ?? (await redis.get(alterStartpunktSchluessel(repoDir))) ?? '';
        // Nur ein echter Commit-Hash darf als Start dienen; alles andere: voller Lauf.
        if (!istCommitHash(lastSha)) lastSha = '';
        // Ein gemerkter Commit, den es in DIESEM Ordner nicht gibt (anderer
        // Ordner unter dem alten Schluessel, frischer Klon, Rebase): voller
        // Lauf statt "Invalid revision range" (git-startpunkt.ts).
        if (lastSha) {
          try { gitLesen(repoDir, ['cat-file', '-e', `${lastSha}^{commit}`]); } catch { lastSha = ''; }
        }
        isIncremental = Boolean(lastSha);
      }

      // Build git log arguments — use --name-only to get changed files per commit.
      // Als Argumentliste, ohne Shell: branch und since bleiben je EIN Argument.
      const afterFlag = isIncremental ? `${lastSha}..HEAD` : '';
      const revRange = afterFlag || branch || 'HEAD';
      const logArgs = gitLogArgumente(revRange, maxCommits, since);

      let logOutput = '';
      try {
        logOutput = gitLesen(repoDir, logArgs, { stderr: 'pipe', timeoutMs: 60_000 });
      } catch (e) {
        return `❌ git log failed: ${(e as Error).message}. Check \`repo_path\` and \`branch\`.`;
      }

      // Je Commit eine Kopfzeile, dann die Dateien (git-lektionen.ts).
      const commits = leseCommits(logOutput);

      if (commits.length === 0) {
        if (isIncremental) {
          return `✅ brain_from_git: Brain is up to date — no new commits since last run (last SHA: \`${lastSha.slice(0, 8)}\`).`;
        }
        // Empty repo — first contact must still leave the user with a working path,
        // not a bare warning (roadmap P1-5: onboarding-magic for empty/small repos).
        return buildFirstContactReport({
          repoDir, revRange, processed: 0, ingested: 0, skipped: 0,
          durationMs: Date.now() - startedAt, isIncremental: false,
          instanceId: instance_id, categories: [], suggestedQueries: [],
          emptyReason: `No commits found in \`${repoDir}\` on branch \`${branch}\`${since ? ` since ${since}` : ''}.`,
        });
      }

      // Commit -> Lektion steht in src/git-lektionen.ts (Einteilung und Thema aus
      // src/commit-art.ts). Dieselben Regeln nutzen der Start-Import im
      // SessionStart-Hook, `demo` und (als Abschrift, per Test gleich gehalten)
      // das Repo-Roentgen auf cachly.dev.
      const ts = new Date().toISOString();
      let ingested = 0;
      let skipped = 0;
      const categoryCount = new Map<string, number>();
      const severityCount = new Map<string, number>();
      const seededTopics: string[] = [];
      // Best commit to use for the proof-of-value recall — prefer a fix (highest signal).
      let proofCandidate: { topic: string; subject: string } | null = null;
      const abgelegt: string[] = [];
      const total = commits.length;
      const progressInterval = Math.max(1, Math.floor(total / 10)); // emit ~10 progress updates
      let lastProgressAt = 0;

      process.stderr.write(`\n🧠 brain_from_git: processing ${total} commits from ${repoDir}...\n`);

      // Commit-Betreffs und Dateinamen stammen aus einem Repo, das auch fremde Pull-Requests
      // enthaelt: Geheimnisse schwaerzen, Verdacht markieren (schreibtor.ts).
      let geschwaerztAnzahl = 0;
      let markiertAnzahl = 0;
      let personenAnzahl = 0;
      const personenArten = await holePersonendatenArten(instance_id, apiFetch);

      for (let i = 0; i < commits.length; i++) {
        const { commit, geschwaerzt, verdacht, personendaten, lektion } = commitAlsLektion(commits[i]!, personenArten);
        if (geschwaerzt) geschwaerztAnzahl++;
        if (personendaten) personenAnzahl++;
        if (verdacht) markiertAnzahl++;

        // Emit progress to stderr so editors can display it in MCP logs
        if (i - lastProgressAt >= progressInterval) {
          process.stderr.write(`   ⏳ Processing ${i}/${total} commits (${ingested} lessons so far)...\n`);
          lastProgressAt = i;
        }

        if (!lektion) { skipped++; continue; }
        const { topic, category, outcome, severity } = lektion;
        categoryCount.set(category, (categoryCount.get(category) ?? 0) + 1);
        severityCount.set(severity, (severityCount.get(severity) ?? 0) + 1);
        seededTopics.push(topic);
        if (!proofCandidate || (category === 'fix' && !proofCandidate.topic.startsWith('fix:'))) {
          proofCandidate = { topic, subject: commit.subject };
        }

        const commitFiles = lektion.file_paths;
        const lessonObj = {
          topic, outcome, severity,
          what_worked: lektion.what_worked,
          what_failed: lektion.what_failed,
          context: lektion.context,
          author: lektion.author,
          file_paths: commitFiles,
          commands: lektion.commands,
          tags: lektion.tags,
          visibility: 'team',
          depends_on: [], recall_count: 0, ts, verified_at: ts,
          confidence: 0.55, // lower confidence for auto-inferred lessons
          audit_trail: [{ ts, action: 'brain_from_git', sha: commit.sha.slice(0, 8) }],
          version: 3,
          ...stempelAus(repoDir),
        };

        // Only store if no existing lesson for this topic (avoid overwriting higher-confidence lessons)
        const existing = await redis.get(`cachly:lesson:best:${topic}`);
        if (!existing) {
          // Auto-inferred git lessons get a 90-day TTL — they self-refresh on the next
          // brain_from_git run, and shouldn't pin memory forever if the repo goes stale.
          await redis.set(`cachly:lesson:best:${topic}`, JSON.stringify(lessonObj), 'EX', 90 * 86400);
          abgelegt.push(topic);
          await merkeVorfassung(redis, topic, JSON.stringify(lessonObj));
          // Ohne Vektor findet die Bedeutungssuche diese Lektion nie (12.10.2026:
          // brain_from_git schrieb weder vec noch vec2). Der Vermerk laesst
          // heileVektorNachtrag (brain.ts) beide beim naechsten smart_recall
          // nachrechnen — kein Einbettungsaufruf hier im Massenlauf.
          await redis.sadd(VEKTOR_NACHTRAG, topic).catch(() => { /* still */ });
        }
        await redis.rpush('cachly:lessons:brain_from_git:all', JSON.stringify({ topic, sha: commit.sha.slice(0, 8), subject: commit.subject.slice(0, 60) }));
        await redis.ltrim('cachly:lessons:brain_from_git:all', -500, -1);
        await redis.expire('cachly:lessons:brain_from_git:all', 90 * 86400);

        // Update CKG — concept node + person node + file nodes
        const conceptId = ckgSlug(topic);
        await ckgUpsertNode(redis, conceptId, category, 'git-derived');

        // Phase 3A: auto-build person + file nodes from git history
        if (commit.author) {
          try {
            const personId = await ckgUpsertPersonNode(redis, commit.author, category);
            await ckgUpdateEdge(redis, personId, 'authored', conceptId, outcome === 'success', outcome === 'partial');
            for (const fp of commitFiles.slice(0, 8)) {
              const fileId = await ckgUpsertFileNode(redis, fp);
              await ckgUpdateEdge(redis, personId, 'touched', fileId, true);
              // Phase 3: build the person↔person collaboration graph from shared files.
              await ckgRecordCollaboration(redis, fileId, personId);
            }
          } catch { /* non-critical */ }
        }

        ingested++;
      }

      process.stderr.write(`   ✅ brain_from_git complete: ${ingested}/${total} commits ingested\n\n`);

      // Der stehende Wortindex kennt die neuen Lektionen noch nicht. Ohne diese
      // Zeile blieben sie im selben Prozess bis zu 60 s unsichtbar (search.ts,
      // WORTBESTAND_FRISCHE_MS) — learn_from_attempts entwertet genauso. Steht
      // VOR der Probe unten, damit auch sie den frischen Bestand sieht.
      if (ingested > 0) await meldeBestandsAenderung(redis);

      // Save the latest commit SHA for incremental runs
      if (commits.length > 0 && commits[0]?.sha) {
        await redis.set(lastShaKey, commits[0].sha, 'EX', 90 * 24 * 3600); // expire after 90 days
      }

      _lastBrainFromGitCounts = {
        fixes: categoryCount.get('fix') ?? 0,
        features: categoryCount.get('feat') ?? 0,
        refactors: categoryCount.get('refactor') ?? 0,
        total: ingested,
      };
      letzteGitAblage = { neu: abgelegt.length, thema: abgelegt.find((t) => t.startsWith('fix:')) ?? abgelegt[0] ?? '' };

      // ── Proof of value: run ONE real recall against a topic seeded seconds ago,
      // so the first-contact response already demonstrates a working search hit.
      let proof: FirstContactProof | null = null;
      if (proofCandidate && ingested > 0) {
        try {
          const hits = await keywordSearch(redis, ['cachly:lesson:best:*'], proofCandidate.subject, 1);
          if (hits.length > 0) {
            const parsed = safeJsonParse<{ topic?: string; what_worked?: string }>(hits[0]!.content, {});
            proof = {
              query: proofCandidate.subject.slice(0, 80),
              topic: parsed.topic ?? hits[0]!.key.replace('cachly:lesson:best:', ''),
              snippet: (parsed.what_worked ?? '').slice(0, 120) || proofCandidate.subject.slice(0, 120),
            };
          }
        } catch { /* proof is best-effort — never fail the seeding response */ }
      }

      const bericht = buildFirstContactReport({
        repoDir, revRange,
        processed: commits.length, ingested, skipped,
        durationMs: Date.now() - startedAt,
        isIncremental, lastSha,
        instanceId: instance_id,
        categories: [...categoryCount.entries()].sort((a, b) => b[1] - a[1]),
        severities: [...severityCount.entries()].sort((a, b) => b[1] - a[1]),
        proof,
        suggestedQueries: suggestRecallQueries(seededTopics, instance_id),
      });
      const torZeilen = zaehlHinweise(geschwaerztAnzahl, markiertAnzahl, `${commits.length} commits`, personenAnzahl);
      const einladung = teamEinladungFuerRepo(repoDir, revRange, maxCommits);
      const nachspann = [...torZeilen, ...(einladung ? [einladung] : [])];
      return nachspann.length ? [bericht, '', ...nachspann].join('\n') : bericht;
      } finally {
        _gitSemRelease();
      }
    }

    // ── brain_from_ci ─────────────────────────────────────────────────────────
    case 'brain_from_ci': {
      const { instance_id, outcomes } = args as {
        instance_id: string;
        outcomes: Array<{ job: string; status: string; prev_status?: string; context?: string }>;
      };
      const redis = await getConnection(instance_id);
      const ts = Date.now();

      let fixes = 0;
      let breaks = 0;
      let stable = 0;
      let geschwaerztAnzahl = 0;
      let markiertAnzahl = 0;
      let personenAnzahl = 0;
      const personenArten = await holePersonendatenArten(instance_id, apiFetch);
      const total = outcomes.length;

      for (const entry of outcomes) {
        // Jobname und Kontext stammen aus der CI und damit auch aus fremden Pull-Requests:
        // Geheimnisse schwaerzen, Verdacht markieren (schreibtor.ts).
        const tor = fuerEigenenSpeicher({ job: String(entry.job ?? 'unknown'), context: String(entry.context ?? '') }, personenArten);
        if (tor.geschwaerzt.length) geschwaerztAnzahl++;
        if (tor.personendaten?.length) personenAnzahl++;
        const status = String(entry.status ?? '');
        const prev_status = String(entry.prev_status ?? '');
        const job = tor.felder.job;
        const ciCtx = tor.felder.context;

        const isFixed = ['failure', 'red', 'error'].includes(prev_status) && ['success', 'green', 'passed'].includes(status);
        const isBroken = ['success', 'green', 'passed'].includes(prev_status) && ['failure', 'red', 'error'].includes(status);

        const slug = `ci:${ckgSlug(job)}`;
        const conceptId = ckgSlug(slug);
        await ckgUpsertNode(redis, conceptId, 'ci', 'job');

        if (isFixed) {
          const problemId = ckgSlug(`problem:${ckgSlug(job)}`);
          await ckgUpsertNode(redis, problemId, 'problem', 'ci-failure');
          await ckgUpdateEdge(redis, conceptId, 'fixes', problemId, true);
          const lessonObj = {
            topic: slug, outcome: 'success' as const,
            what_worked: `CI job "${job}" went ${prev_status} → ${status}`,
            what_failed: `Job "${job}" was failing`, context: `brain_from_ci: ${ciCtx}`,
            severity: 'major' as const, file_paths: [], commands: [], tags: markiert(['brain_from_ci', 'ci'], tor.verdacht),
            depends_on: [], recall_count: 0, ts, verified_at: ts, confidence: 0.65,
            audit_trail: [{ ts, action: 'brain_from_ci_fixed' }], version: 3, ...stempelFuer(),
          };
          await merkeVorfassung(redis, slug, JSON.stringify(lessonObj));
          await redis.set(`cachly:lesson:best:${slug}`, JSON.stringify(lessonObj));
          if (tor.verdacht.length) markiertAnzahl++;
          fixes++;
        } else if (isBroken) {
          const causeId = ckgSlug(`cause:${ckgSlug(job)}`);
          await ckgUpsertNode(redis, causeId, 'cause', 'ci-break');
          await ckgUpdateEdge(redis, conceptId, 'causes', causeId, false);
          breaks++;
        } else {
          stable++;
        }

        const clsKey = `cachly:cls:${instance_id}`;
        await redis.rpush(clsKey, JSON.stringify({ source: 'ci_outcome', payload: { status, prev_status, job }, ts }));
        await redis.ltrim(clsKey, -200, -1);
      }

      _lastBrainFromCiCounts = { fixes, breaks, stable, total };

      return [
        `📥 **brain_from_ci**: Ingested ${total} outcomes — ${fixes} fixes learned, ${breaks} breaks noted, ${stable} stable`,
        '',
        fixes > 0 ? `✅ ${fixes} fix lesson${fixes !== 1 ? 's' : ''} written (confidence 0.65) — CKG \`fixes\` edges added` : '',
        breaks > 0 ? `🔴 ${breaks} break${breaks !== 1 ? 's' : ''} noted — CKG \`causes\` edges added` : '',
        stable > 0 ? `📊 ${stable} stable outcome${stable !== 1 ? 's' : ''} recorded` : '',
        '',
        `💡 Explore: \`brain_search(query="ci")\`  |  \`brain_predict(context="<job-name>")\``,
        ...zaehlHinweise(geschwaerztAnzahl, markiertAnzahl, `${total} CI results`, personenAnzahl),
      ].filter(Boolean).join('\n');
    }

    // ── brain_predict_failures ─────────────────────────────────────────────────
    case 'brain_predict_failures': {
      const { instance_id, context: ctx, top_k = 5, format = 'detailed' } = args as {
        instance_id: string; context: string; top_k?: number; format?: 'brief' | 'detailed';
      };
      const redis = await getConnection(instance_id);

      const ctxTokens = ctx.toLowerCase().replace(/[^a-z0-9\s\-_:.]/g, ' ').split(/\s+/).filter(t => t.length > 2);

      type FailurePred = { concept: string; failure: string; probability: number; fix?: string; topic?: string; source: 'ckg' | 'lesson' };
      const failures: FailurePred[] = [];
      // Jeder Name in einer Vorhersage muss teamweit sein (12.11.2026), wie brain_predict.
      const ausfallNameOk = namensPruefer(redis);

      // Step 1: CKG — find 'causes' and 'degrades_under' edges from context tokens
      for (const token of ctxTokens.slice(0, 8)) {
        const nodeKeys: string[] = [];
        const nStream = redis.scanStream({ match: `cachly:ckg:node:*${token}*`, count: 50 });
        await new Promise<void>((res, rej) => { nStream.on('data', (b: string[]) => nodeKeys.push(...b)); nStream.on('end', res); nStream.on('error', rej); });

        for (const nk of nodeKeys.slice(0, 5)) {
          const nodeRaw = await redis.get(nk);
          if (!nodeRaw) continue;
          const node = safeJsonParse<CKGNode | null>(nodeRaw, null);
          if (!node) continue;
          if (!(await ausfallNameOk(node.id))) continue;
          const edgeKeys = await redis.smembers(`cachly:ckg:idx:from:${node.id}`);
          for (const ek of edgeKeys.slice(0, 20)) {
            const edgeRaw = await redis.get(ek);
            if (!edgeRaw) continue;
            const edge = safeJsonParse<CKGEdge | null>(edgeRaw, null);
            if (!edge) continue;
            if (edge.edgeType !== 'causes' && edge.edgeType !== 'degrades_under') continue;
            if (!(await ausfallNameOk(edge.to))) continue;

            // Look up fix for this failure from CKG 'fixes' edges
            const fixEdgeKeys = await redis.smembers(`cachly:ckg:idx:from:${edge.to}`);
            let fix: string | undefined;
            for (const fek of fixEdgeKeys.slice(0, 10)) {
              const feRaw = await redis.get(fek);
              if (!feRaw) continue;
              const fe = safeJsonParse<CKGEdge | null>(feRaw, null);
              if (!fe) continue;
              if (fe.edgeType === 'fixes') {
                const lessonRaw = await redis.get(`cachly:lesson:best:${fe.from}`);
                if (lessonRaw && teamweitLesbar(lessonRaw) !== null) {
                  const lesson = safeJsonParse(lessonRaw, null as null | { what_worked?: string });
                  fix = lesson?.what_worked?.slice(0, 120);
                  break;
                }
              }
            }

            failures.push({
              concept: node.id,
              failure: edge.to.replace(/-/g, ' '),
              probability: edge.confidence,
              fix,
              source: 'ckg',
            });
          }
        }
      }

      // Step 2: Lesson history — find failure-outcome lessons matching context
      const lessonKeys: string[] = [];
      const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 300 });
      await new Promise<void>((res, rej) => { lStream.on('data', (b: string[]) => lessonKeys.push(...b)); lStream.on('end', res); lStream.on('error', rej); });

      for (const k of lessonKeys.slice(0, 100)) {
        const r = await redis.get(k);
        if (!r) continue;
        if (teamweitLesbar(r) === null) continue;
        try {
          const l = JSON.parse(r) as { topic: string; outcome: string; what_failed?: string; what_worked?: string; confidence?: number; severity?: string };
          if (l.outcome !== 'failure' && l.outcome !== 'partial') continue;
          if (!l.what_failed) continue;
          const haystack = `${l.topic} ${l.what_failed}`.toLowerCase();
          const matchScore = ctxTokens.filter(t => haystack.includes(t)).length / Math.max(1, ctxTokens.length);
          if (matchScore < 0.15) continue;
          const sevBoost = l.severity === 'critical' ? 0.15 : l.severity === 'major' ? 0.05 : 0;
          failures.push({
            concept: l.topic,
            failure: l.what_failed.slice(0, 80),
            probability: Math.min(0.97, (l.confidence ?? 0.5) * matchScore * 1.5 + sevBoost),
            fix: l.what_worked?.slice(0, 120),
            topic: l.topic,
            source: 'lesson',
          });
        } catch { /* skip */ }
      }

      if (failures.length === 0) {
        return [
          `🔮 **Failure Prediction: "${ctx}"**`, '',
          `No known failure patterns found for this context.`,
          `💡 The brain learns from every \`learn_from_attempts(outcome="failure")\` call.`,
          `🔍 Try: \`brain_predict(context="${ctx}")\` for broader predictions.`,
        ].join('\n');
      }

      // Deduplicate and rank by probability
      const seen = new Set<string>();
      const ranked = failures.filter(f => {
        const k = f.failure.slice(0, 40);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).sort((a, b) => b.probability - a.probability).slice(0, Number(top_k));

      const lines = [`🔮 **Failure Prediction for: "${ctx}"**\n`];
      lines.push(`> Pre-deploy failure analysis based on ${failures.length} patterns. Ranked by probability.\n`);

      for (let i = 0; i < ranked.length; i++) {
        const f = ranked[i];
        const pct = Math.round(f.probability * 100);
        const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
        const icon = pct >= 70 ? '🔴' : pct >= 40 ? '🟡' : '🟢';
        lines.push(`${icon} **${i + 1}. ${f.failure}**`);
        lines.push(`   Probability: ${bar} **${pct}%** (${f.source === 'ckg' ? 'CKG causal edge' : 'lesson history'})`);
        if (format === 'detailed' && f.fix) {
          lines.push(`   ✅ Pre-loaded fix: _${f.fix}_`);
        }
        if (format === 'detailed' && f.topic) {
          lines.push(`   📚 Lesson: \`${f.topic}\``);
        }
        lines.push('');
      }

      const highRisk = ranked.filter(f => f.probability >= 0.6);
      if (highRisk.length > 0) {
        lines.push(`⚠️ **${highRisk.length} high-risk failure${highRisk.length > 1 ? 's' : ''} detected** (≥60% probability). Review fixes before proceeding.`);
      } else {
        lines.push(`✅ No high-risk failures detected. Proceed with caution and monitor closely.`);
      }
      lines.push('', `💡 After deploy: \`learn_from_attempts(topic="deploy:...", outcome="success|failure")\` to improve future predictions.`);
      return lines.join('\n');
    }


    // ── Move 5: brain_contribute_signal — privacy-safe federation ────────────
    case 'brain_contribute_signal': {
      const { instance_id, topic_category, outcome, confidence = 0.5 } = args as {
        instance_id: string;
        topic_category: string;
        outcome: string;
        confidence?: number;
      };

      if (!topic_category?.trim()) throw new Error('topic_category is required');
      if (!['success', 'failure', 'partial'].includes(outcome)) {
        throw new Error('outcome must be success, failure, or partial');
      }

      // Auch die Kategorie verlaesst die Instanz und wird von Fremden gelesen: Geheimnisse
      // schwaerzen, Verdacht = nichts senden (schreibtor.ts).
      const tor = fuerWeitergabe({ topic_category: topic_category.trim() }, 'the Commons');
      if (!tor.ok) return tor.meldung;
      const kategorie = tor.felder.topic_category;

      // Bucket locally before sending — no raw confidence value leaves the instance.
      const bucket = confidence >= 0.75 ? 'high' : confidence >= 0.5 ? 'medium' : 'low';

      let apiResult = '📦 Signal stored locally (commons API unavailable)';
      try {
        await apiFetch<{ accepted: boolean; k_threshold: number }>('/api/v1/federation/signals', {
          method: 'POST',
          body: JSON.stringify({
            topic_category: kategorie.toLowerCase(),
            outcome,
            confidence: confidence,
          }),
        });
        apiResult = '✅ Signal contributed to the global commons (no raw data shared)';
      } catch {
        // Store in local outbox for later sync
        const redis = await getConnection(instance_id);
        const outboxKey = `cachly:fed:outbox:${Date.now()}`;
        await redis.set(outboxKey, JSON.stringify({ topic_category: kategorie, outcome, bucket, ts: new Date().toISOString() }), 'EX', 60 * 60 * 24 * 7).catch(() => {});
      }

      return [
        `🔒 **Brain Contribute Signal: \`${kategorie}\`**`,
        '',
        `📊 Outcome: **${outcome}** · Confidence bucket: **${bucket}**`,
        `🛡️ Privacy: topic category only — no lesson text, no org identity`,
        '',
        apiResult,
        ...(tor.geschwaerzt.length ? [weitergabeHinweis(tor.geschwaerzt)] : []),
        '',
        `💡 When ≥ k orgs contribute the same pattern, a meta-lesson appears in \`brain_import_meta\`.`,
      ].join('\n');
    }

    // ── Move 5: brain_import_meta — import k-anonymous meta-lessons ──────────
    case 'brain_import_meta': {
      const { instance_id, category, limit = 20 } = args as {
        instance_id: string;
        category?: string;
        limit?: number;
      };

      type MetaLessonAPI = {
        topic_category: string;
        dominant_outcome: string;
        avg_confidence: number;
        signal_count: number;
        /** Distinct-Contributor-Zahl (KAI-96); aeltere Server liefern sie nicht. */
        contributor_count?: number;
        derived_at: string;
      };

      let metas: MetaLessonAPI[] = [];
      let kThreshold = 3;
      try {
        const qs = new URLSearchParams();
        if (category) qs.set('category', category);
        qs.set('limit', String(Math.min(limit, 200)));
        const resp = await apiFetch<{ meta_lessons: MetaLessonAPI[]; k_threshold: number }>(
          `/api/v1/federation/meta?${qs.toString()}`
        );
        metas = resp.meta_lessons ?? [];
        kThreshold = resp.k_threshold ?? 3;
      } catch {
        return '❌ Could not reach the global commons API. Try again later.';
      }

      if (metas.length === 0) {
        return [
          `🌐 **Brain Import Meta-Lessons**`,
          '',
          `No meta-lessons available yet (k-threshold: ${kThreshold} signals required).`,
          '',
          `💡 Contribute signals with \`brain_contribute_signal\` to help build the commons.`,
        ].join('\n');
      }

      // Die Kategorien kommen aus den Commons, also von Fremden: Geheimnisse schwaerzen, Verdacht
      // markieren (schreibtor.ts).
      let geschwaerztAnzahl = 0;
      const verdaechtig = new Set<string>();
      metas = metas.map((m) => {
        const tor = fuerEigenenSpeicher({ topic_category: m.topic_category, dominant_outcome: m.dominant_outcome });
        if (tor.geschwaerzt.length) geschwaerztAnzahl++;
        if (tor.verdacht.length) verdaechtig.add(tor.felder.topic_category);
        return { ...m, ...tor.felder };
      });

      // Store meta-lessons in local Brain as state:'meta' (never overwrite real lessons).
      const redis = await getConnection(instance_id);
      let imported = 0;
      for (const m of metas) {
        const localKey = `cachly:lesson:best:meta:${m.topic_category}`;
        const existing = await redis.get(localKey);
        if (!existing) {
          await redis.set(localKey, JSON.stringify({
            topic: `meta:${m.topic_category}`,
            outcome: m.dominant_outcome,
            // "independent orgs" only became an honest claim once the API
            // started counting DISTINCT contributors (KAI-96). Older servers
            // omit the field — then say what we actually know: signal rows.
            what_worked: m.contributor_count != null
              ? `Meta-pattern from ${m.contributor_count} independent orgs`
              : `Meta-pattern from ${m.signal_count} signals`,
            what_failed: '',
            recall_count: 0,
            ts: m.derived_at,
            state: 'meta',
            ...(verdaechtig.has(m.topic_category) ? { tags: [VERDACHT_TAG] } : {}),
            avg_confidence: m.avg_confidence,
            signal_count: m.signal_count,
            audit_trail: [{ ts: new Date().toISOString(), action: 'imported_meta' }],
          }));
          imported++;
        }
      }

      const lines = [
        `🌐 **Brain Import Meta-Lessons** (k ≥ ${kThreshold})`,
        '',
        `| Topic Category | Outcome | Confidence | Signals |`,
        `|---|---|---|---|`,
      ];
      for (const m of metas.slice(0, 15)) {
        const conf = (m.avg_confidence * 100).toFixed(0) + '%';
        lines.push(`| \`${m.topic_category}\` | ${m.dominant_outcome} | ${conf} | ${m.signal_count} |`);
      }
      if (metas.length > 15) lines.push(`| _…${metas.length - 15} more_ | | | |`);
      lines.push('', `✅ **${imported}** new meta-lessons imported into local Brain.`);
      if (imported < metas.length) {
        lines.push(`_(${metas.length - imported} already present — not overwritten)_`);
      }
      lines.push(...zaehlHinweise(geschwaerztAnzahl, verdaechtig.size, `${metas.length} category names`));
      return lines.join('\n');
    }

    // ── brain_watch ───────────────────────────────────────────────────────────
    case 'brain_watch': {
      const { instance_id = '', project_dir = '.', api_key } = args as {
        instance_id?: string; project_dir?: string; api_key?: string;
      };
      const { resolve } = await import('node:path');
      const projectDir = resolve(project_dir);

      const { result, hookPath, alterBlockEntfernt } = await installBrainWatchHook(projectDir, instance_id);

      if (result === 'skipped-no-git') {
        return [
          `⚠️ **brain_watch: no git repository found**`,
          '',
          `No \`.git\` directory in \`${projectDir}\`.`,
          `Pass \`project_dir\` pointing to a git checkout.`,
        ].join('\n');
      }

      const statusLine: Record<string, string> = {
        written:   '✅ Hook installed (new)',
        upgraded:  '🔄 Hook upgraded to latest version',
        appended:  '📎 Hook appended to existing post-commit script',
        unchanged: '✓ Hook already up to date — nothing changed',
      };

      return [
        `🧠 **brain_watch ${statusLine[result] ?? result}**`,
        '',
        `Hook path: \`${hookPath}\``,
        `Instance:  \`${instance_id || '(none — set CACHLY_BRAIN_INSTANCE_ID or pass instance_id)'}\``,
        ...(alterBlockEntfernt ? [`🧹 Removed the old brain_watch block from this file (it could hold your key in plain text).`] : []),
        ...(api_key ? [`ℹ️ The api_key you passed was not written into the hook.`] : []),
        '',
        `Every future commit will automatically teach your Brain — the same hook \`init\` installs.`,
        `It reads your key when it runs: \`$CACHLY_JWT\` or \`~/.cachly/credentials.json\`. No key is stored in the project.`,
        '',
        `💡 Verify: \`git commit --allow-empty -m "test brain_watch"\` then \`smart_recall(query="test")\``,
      ].join('\n');
    }

    default:
      return null;
  }
}
