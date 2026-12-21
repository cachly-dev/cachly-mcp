/**
 * Minute 0: the first real recall, at the end of `autopilot`.
 *
 * Why (Sprint 1A, 21.12.2026): the audit of 19.12. found that activation was
 * measured only up to the first successful call. A new user left setup with
 * a lesson count, but never SAW the memory answer. This step closes that:
 *
 *   1. read the active repo's git history (no shell, short timeout),
 *   2. pick at most 3 strong candidates: real fix or decision commits,
 *      never invented demo lessons,
 *   3. save exactly ONE of them as a lesson, with the commit as its source,
 *   4. recall it right away through the same tool path an agent uses later,
 *   5. print a short, honest result.
 *
 * Safety: the step never throws, never asks a question and never blocks.
 * No repo, a CI runner, no candidate, a slow network: every case ends in a
 * skip with a reason, and setup carries on. "Recalled: 1" is printed only
 * when the recall answer really contains the saved lesson.
 *
 * All I/O comes in through {@link ErsterAbrufAbhaengigkeiten}, so the tests
 * run without git and without network.
 */
import { classifyCommit, istRueckbau } from './commit-art.js';

/** Fields separated by US (0x1f), records by RS (0x1e): safe for any subject text. */
export const ABRUF_LOG_FORMAT = '%H%x1f%h%x1f%s%x1f%b%x1e';
export const ABRUF_LOG_ANZAHL = 200;
export const MAX_KANDIDATEN = 3;
/** Upper bound for the whole step. Setup must never wait longer than this. */
export const ABRUF_FRIST_MS = 15_000;

export interface AbrufCommit {
  sha: string;
  kurz: string;
  subject: string;
  body: string;
}

export interface AbrufKandidat extends AbrufCommit {
  art: 'fix' | 'decision';
  punkte: number;
  severity: 'critical' | 'major' | 'minor';
}

export function zerlegeAbrufLog(ausgabe: string): AbrufCommit[] {
  const out: AbrufCommit[] = [];
  for (const satz of ausgabe.split('\x1e')) {
    const teile = satz.replace(/^\s+/, '').split('\x1f');
    if (teile.length < 3) continue;
    const [sha = '', kurz = '', subject = '', body = ''] = teile;
    if (!/^[0-9a-f]{7,64}$/i.test(sha.trim()) || !subject.trim()) continue;
    out.push({ sha: sha.trim(), kurz: kurz.trim() || sha.trim().slice(0, 7), subject: subject.trim(), body: body.trim() });
  }
  return out;
}

/** Commits that carry no reusable knowledge, whatever their prefix says. */
const RAUSCHEN =
  /\b(bump|release|version|v?\d+\.\d+\.\d+|typo|format(ting)?|prettier|lint|wip|merge|changelog|dependabot|deps?|renovate|whitespace|rename only)\b/i;
const ENTSCHEIDUNG =
  /\b(decid(e|ed|es)|decision|switch(ed)? to|instead of|replace[sd]? .* with|chose|choose|prefer|adr|entscheid\w*|statt|anstatt|umgestellt|wechsel\w*)\b/i;
const BEGRUENDUNG = /\b(because|root cause|caused by|due to|so that|weil|ursache|wegen|damit|grund)\b/i;

/**
 * Picks at most {@link MAX_KANDIDATEN} strong candidates, best first. Newer
 * commits win a tie. Returns an empty list rather than a weak pick.
 */
export function starkeKandidaten(commits: readonly AbrufCommit[], max = MAX_KANDIDATEN): AbrufKandidat[] {
  const bewertet: Array<AbrufKandidat & { rang: number }> = [];
  commits.forEach((c, rang) => {
    const subject = c.subject;
    if (istRueckbau(subject) || /^merge\b/i.test(subject)) return;
    if (subject.length < 15 || subject.split(/\s+/).length < 3) return;
    const ohnePraefix = subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '');
    const text = `${subject}\n${c.body}`;
    const einteilung = classifyCommit(subject);
    const istFix = einteilung.category === 'fix';
    const istEntscheidung = ENTSCHEIDUNG.test(text);
    if (!istFix && !istEntscheidung) return;
    if (RAUSCHEN.test(ohnePraefix) && !BEGRUENDUNG.test(text)) return;
    let punkte = istFix ? 3 : 2;
    if (istFix && istEntscheidung) punkte += 1;
    if (BEGRUENDUNG.test(text)) punkte += 2;
    if (c.body.length >= 40) punkte += 2;
    if (einteilung.severity === 'critical') punkte += 1;
    bewertet.push({
      ...c,
      art: istFix ? 'fix' : 'decision',
      punkte,
      severity: istFix ? einteilung.severity : 'major',
      rang,
    });
  });
  bewertet.sort((a, b) => b.punkte - a.punkte || a.rang - b.rang);
  return bewertet.slice(0, Math.max(0, max)).map(({ rang: _rang, ...k }) => k);
}

/** One line, cut on a word boundary. */
export function kuerze(text: string, max = 72): string {
  const eine = text.replace(/\s+/g, ' ').trim();
  if (eine.length <= max) return eine;
  const schnitt = eine.slice(0, max - 1);
  const leer = schnitt.lastIndexOf(' ');
  return `${(leer > max / 2 ? schnitt.slice(0, leer) : schnitt).trimEnd()}…`;
}

export function lektionsThemaFuer(k: AbrufKandidat): string {
  return `${k.art}:commit-${k.kurz.toLowerCase()}`;
}

/** The arguments for learn_from_attempts. The commit is named in the lesson itself. */
export function lektionAusKandidat(k: AbrufKandidat, instanceId: string): Record<string, unknown> {
  const absatz = k.body.split(/\n\s*\n/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  const kern = absatz ? `${k.subject}. ${kuerze(absatz, 300)}` : k.subject;
  return {
    instance_id: instanceId,
    topic: lektionsThemaFuer(k),
    outcome: 'success',
    what_worked: `${kern} (source: commit ${k.kurz})`,
    context: `From the project history, commit ${k.kurz}: ${k.subject}`,
    severity: k.severity,
    tags: ['git', 'first-recall', k.art],
  };
}

/** The recall question: the subject without its conventional prefix. */
export function abrufFrage(k: AbrufKandidat): string {
  return k.subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '').replace(/\s*\(#\d+\)\s*$/, '').trim() || k.subject;
}

export type ErsterAbrufErgebnis =
  | { status: 'ok'; kandidaten: number; gespeichert: string; quelle: string; treffer: number; schonDa: boolean }
  | { status: 'uebersprungen'; grund: 'kein_git' | 'ci' | 'keine_kandidaten' | 'nicht_gespeichert' | 'fehler' | 'frist'; kandidaten?: number };

export interface ErsterAbrufAbhaengigkeiten {
  ordner: string;
  instanceId: string;
  env?: Record<string, string | undefined>;
  istGitRepo: (ordner: string) => boolean;
  leseLog: (ordner: string) => string;
  /** Calls the tool by name, the same way an agent's tool call does. */
  werkzeug: (name: string, args: Record<string, unknown>) => Promise<string>;
  fristMs?: number;
}

/** CI and other unattended runners: no lessons from a build machine. */
export function istUnbeaufsichtigt(env: Record<string, string | undefined>): boolean {
  const an = (v: string | undefined) => !!v && v !== '0' && v.toLowerCase() !== 'false';
  return an(env.CI) || an(env.GITHUB_ACTIONS) || an(env.GITLAB_CI) || an(env.BUILDKITE)
    || an(env.JENKINS_URL) || an(env.TF_BUILD) || an(env.CACHLY_NO_FIRST_RECALL);
}

const ABGELEHNT = /^\s*(❌|✋|⚠️|🔒|⛔)/u;

async function ablauf(d: ErsterAbrufAbhaengigkeiten, vorbei: () => boolean = () => false): Promise<ErsterAbrufErgebnis> {
  if (istUnbeaufsichtigt(d.env ?? process.env)) return { status: 'uebersprungen', grund: 'ci' };
  if (!d.istGitRepo(d.ordner)) return { status: 'uebersprungen', grund: 'kein_git' };
  let log = '';
  try {
    log = d.leseLog(d.ordner);
  } catch {
    return { status: 'uebersprungen', grund: 'kein_git' };
  }
  const kandidaten = starkeKandidaten(zerlegeAbrufLog(log));
  if (kandidaten.length === 0) return { status: 'uebersprungen', grund: 'keine_kandidaten', kandidaten: 0 };
  const k = kandidaten[0]!;
  const thema = lektionsThemaFuer(k);

  if (vorbei()) return { status: 'uebersprungen', grund: 'frist' };
  const antwort = await d.werkzeug('learn_from_attempts', lektionAusKandidat(k, d.instanceId));
  // Nach der Frist keinen weiteren Aufruf mehr: die Einrichtung ist weiter, und ein spaeter
  // smart_recall liefe sonst ins Leere oder in process.exit hinein (Bug-Hunt Welle 5).
  if (vorbei()) return { status: 'uebersprungen', grund: 'frist' };
  // A re-run finds its own lesson from last time: that is still a memory.
  const schonDa = /already exists/i.test(antwort) && antwort.includes(thema);
  if (ABGELEHNT.test(antwort) && !schonDa) {
    return { status: 'uebersprungen', grund: 'nicht_gespeichert', kandidaten: kandidaten.length };
  }

  const abruf = await d.werkzeug('smart_recall', { instance_id: d.instanceId, query: abrufFrage(k), limit: 5 });
  const treffer = abruf.includes(thema) || abruf.includes(`commit ${k.kurz}`) ? 1 : 0;
  return { status: 'ok', kandidaten: kandidaten.length, gespeichert: k.subject, quelle: k.kurz, treffer, schonDa };
}

/** Runs the whole step under one deadline. Never throws. */
export async function ersterAbruf(d: ErsterAbrufAbhaengigkeiten): Promise<ErsterAbrufErgebnis> {
  let uhr: ReturnType<typeof setTimeout> | undefined;
  let abgelaufen = false;
  const frist = new Promise<ErsterAbrufErgebnis>((r) => {
    uhr = setTimeout(() => { abgelaufen = true; r({ status: 'uebersprungen', grund: 'frist' }); }, d.fristMs ?? ABRUF_FRIST_MS);
    (uhr as { unref?: () => void }).unref?.();
  });
  try {
    return await Promise.race([ablauf(d, () => abgelaufen).catch((): ErsterAbrufErgebnis => ({ status: 'uebersprungen', grund: 'fehler' })), frist]);
  } finally {
    if (uhr) clearTimeout(uhr);
  }
}

/** The terminal lines. Empty when there is nothing worth saying (no repo, CI). */
export function abrufZeilen(e: ErsterAbrufErgebnis): string[] {
  if (e.status === 'ok') {
    return [
      '',
      '✨ Your project has a memory now.',
      `   Saved:    ${kuerze(e.gespeichert)}`,
      `   Source:   commit ${e.quelle}`,
      e.treffer > 0
        ? `   Recalled: ${e.treffer} matching lesson`
        : '   Recalled: not yet. New lessons can take a few seconds to show up.',
      '   Your assistant finds this lesson by meaning in every new session.',
    ];
  }
  switch (e.grund) {
    case 'keine_kandidaten':
      return ['', '💡 No fix or decision commit found yet. Your first lesson comes from your next fix.'];
    case 'nicht_gespeichert':
    case 'fehler':
      return ['', '💡 The first lesson could not be saved right now. Setup is complete; your assistant saves lessons as you work.'];
    case 'frist':
      // Nach der Frist kann der Schreibvorgang noch ankommen: "nicht gespeichert" waere dann falsch.
      return ['', '💡 The first lesson was not confirmed in time; it may still arrive. Setup is complete; your assistant saves lessons as you work.'];
    default:
      return [];
  }
}
