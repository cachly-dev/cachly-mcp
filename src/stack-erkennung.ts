/**
 * Stack-Erkennung: liest NUR lokale Manifest-Dateien im Projektstamm, kein
 * Netz, wirft nie. Ordnet den passendsten Starter-Stack zu und waehlt
 * Vorschau-Lektionen (mit echtem Upstream-PR-Link in `ctx`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STARTER_STACKS, type StarterStackName } from './starter-stacks.js';
import type { StarterLesson } from './starter-corpus.js';

export interface ErkannterStack {
  stack: StarterStackName;
  pakete: string[];
  vorschau: StarterLesson[];
}

const MANIFESTE = [
  'package.json', 'go.mod', 'pyproject.toml', 'requirements.txt', 'Cargo.toml',
  'docker-compose.yml', 'docker-compose.yaml', 'compose.yaml', 'compose.yml', 'Dockerfile', 'Chart.yaml',
] as const;

/** Muster -> [Anzeigename, Stack, Tag der Lektionen]. Reihenfolge = Anzeigereihenfolge. */
const MUSTER: Array<[RegExp, string, StarterStackName, string]> = [
  [/"vite"\s*:/, 'Vite', 'typescript', 'vite'],
  [/"typescript"\s*:/, 'TypeScript', 'typescript', 'typescript'],
  [/"(?:@prisma\/client|prisma)"\s*:/, 'Prisma', 'typescript', 'prisma'],
  [/"next"\s*:/, 'Next.js', 'typescript', 'next'],
  [/\bfastapi\b/i, 'FastAPI', 'python', 'fastapi'],
  [/\bpydantic\b/i, 'Pydantic', 'python', 'pydantic'],
  [/\bflask\b/i, 'Flask', 'python', 'flask'],
  [/^module\s+\S+/m, 'Go', 'go', 'go'],
  [/caddyserver\/caddy/, 'Caddy', 'go', 'caddy'],
  [/prometheus\/client_golang|prometheus\/prometheus/, 'Prometheus', 'go', 'prometheus'],
  [/etcd-io\/etcd|go\.etcd\.io/, 'etcd', 'go', 'etcd'],
  [/^\[package\]/m, 'Rust', 'rust', 'rust'],
  [/^\s*tokio\s*=/m, 'Tokio', 'rust', 'tokio'],
  [/^\s*tauri\s*=/m, 'Tauri', 'rust', 'tauri'],
  [/\bduckdb\b/i, 'DuckDB', 'ai-data', 'duckdb'],
  [/\bpandas\b/i, 'pandas', 'ai-data', 'pandas'],
  [/\btransformers\b/i, 'Transformers', 'ai-data', 'transformers'],
  [/^\s*services\s*:/m, 'Docker Compose', 'devops', 'docker'],
  [/^name\s*:/m, 'Helm', 'devops', 'helm'],
];

function lies(pfad: string): string {
  try {
    return existsSync(pfad) ? readFileSync(pfad, 'utf8').slice(0, 200_000) : '';
  } catch {
    return '';
  }
}

/** True, wenn der Schluessel ein ungebundener lokaler Trial-Schluessel ist. */
export function istTrialSchluessel(key: string | undefined | null): boolean {
  return typeof key === 'string' && key.startsWith('cky_trial_');
}

export function erkenneProjektStack(workspaceDir: string): ErkannterStack | null {
  try {
    if (!workspaceDir) return null;
    const punkte = new Map<StarterStackName, number>();
    const pakete: Array<[string, StarterStackName, string]> = [];
    for (const datei of MANIFESTE) {
      const text = lies(join(workspaceDir, datei));
      if (!text) continue;
      for (const [re, name, stack, tag] of MUSTER) {
        // Dockerfile/compose zaehlen nur fuer devops; Rust/Go-Muster nur in ihrer Datei.
        if (name === 'Go' && datei !== 'go.mod') continue;
        if (stack === 'rust' && datei !== 'Cargo.toml') continue;
        if (name === 'Docker Compose' && !/compose/.test(datei)) continue;
        if (name === 'Helm' && datei !== 'Chart.yaml') continue;
        if (stack === 'python' && !/\.toml$|requirements/.test(datei)) continue;
        if (stack === 'ai-data' && datei === 'package.json') continue;
        if (!re.test(text) || pakete.some((p) => p[0] === name)) continue;
        pakete.push([name, stack, tag]);
        punkte.set(stack, (punkte.get(stack) ?? 0) + 1);
      }
      if (datei === 'Dockerfile' && !pakete.some((p) => p[1] === 'devops')) {
        pakete.push(['Dockerfile', 'devops', 'docker']);
        punkte.set('devops', (punkte.get('devops') ?? 0) + 1);
      }
    }
    if (pakete.length === 0) return null;
    // Bester Stack: meiste Treffer; bei Gleichstand gewinnt die Reihenfolge der Muster.
    let bester: StarterStackName | null = null;
    for (const [s, n] of punkte) if (bester === null || n > (punkte.get(bester) ?? 0)) bester = s;
    if (!bester) return null;
    const meine = pakete.filter((p) => p[1] === bester);
    const tags = new Set(meine.map((p) => p[2]));
    const korpus = STARTER_STACKS[bester];
    // Nur Lektionen ueber ein erkanntes Paket (Themen-Anfang "vite:", "TypeScript:", ...).
    // Die Stack-Etiketten (typescript, go, ...) taugen nicht: alle Lektionen des Stacks
    // tragen sie, ein Projekt ohne Vite bekam so Vite-Warnungen.
    const passend = korpus.filter((l) => tags.has(l.topic.split(':')[0]!.toLowerCase()));
    const vorschau = passend.filter((l) => /https:\/\/github\.com\//.test(l.ctx ?? '')).slice(0, 3);
    return { stack: bester, pakete: meine.map((p) => p[0]), vorschau };
  } catch {
    return null;
  }
}

/** Link der Lektion (echter Upstream-PR) oder ''. */
export function prLink(l: StarterLesson): string {
  return /https:\/\/github\.com\/\S+/.exec(l.ctx ?? '')?.[0] ?? '';
}

/** Der Stack-Vaccine-Block fuer session_start. '' wenn nichts erkannt. */
export function stackVaccineBlock(e: ErkannterStack | null, anzahl = 2): string {
  if (!e) return '';
  const zeilen = [
    `🧬 **Stack Vaccine**: detected: ${e.pakete.join(', ')} (${e.stack})`,
    '   Verified corpus: 499,183 merged-PR lessons across 3,350 open-source projects · 1,127 security fixes',
  ];
  for (const l of e.vorschau.slice(0, anzahl)) {
    zeilen.push(`   ⚠️ \`${l.topic}\` — ${l.what_failed.slice(0, 110)} → ${prLink(l)}`);
  }
  zeilen.push(`   Run brain_seed_starter() to load all ${STARTER_STACKS[e.stack].length} curated ${e.stack} PR fixes.`);
  return zeilen.join('\n');
}

/** Ehrlicher Claim-Block fuer ungebundene cky_trial_-Brains. '' sonst. */
export function trialClaimBlock(key: string | undefined | null, lektionen: number): string {
  if (!istTrialSchluessel(key)) return '';
  return [
    `🔒 **Unlinked Trial Brain** — ${lektionen} lesson${lektionen !== 1 ? 's' : ''} stored; this key is not yet linked to an email or GitHub account.`,
    // Nur `claim` bindet den Test-Schluessel (uebernahme.ts); die Web-Seite kennt ihn nicht.
    '   Keep it in your own account, across machines and editors: `npx -y @cachly-dev/mcp-server@latest claim` (details: https://cachly.dev/stack-vaccine)',
  ].join('\n');
}
