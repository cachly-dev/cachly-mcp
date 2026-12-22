/**
 * Entscheidungshinweis fuer smart_recall (`decision_hint: true`, Standard AUS).
 *
 * Der Abruf haengt dann einen maschinenlesbaren Block an seine Antwort. Er hat genau eine
 * von drei Formen: Answer, BridgeQuery (template) oder Abstain (missing_prereq). Entschieden
 * wird NICHT hier, sondern im Daemon cortex-rsd (Drahtbefehl `decide`, Crate
 * cortex-rs/crates/cortex-decision). Diese Datei uebersetzt nur die gezeigten Treffer in
 * Belege und prueft die Form der Antwort.
 *
 * Im Zweifel Enthaltung: kein Daemon, Zeitgrenze oder eine Antwort in unbekannter Form
 * ergeben Abstain(engine_unavailable). Der Abruf selbst scheitert daran nie.
 *
 * Was eine gespeicherte Lektion heute hergibt: Autor und Quelle sind Selbstauskunft, also
 * geht kein `principal` mit. Ohne belegtes Konto entsteht keine zweite unabhaengige Stimme,
 * der Hinweis lautet deshalb bis auf Weiteres hoechstens "independent_origins".
 */
import net from 'node:net';

export type EvidenzKlasse = 'observation' | 'derived' | 'hypothesis' | 'simulation';

export type EntscheidungsForm =
  | { type: 'Answer'; support: string[] }
  | { type: 'BridgeQuery'; template: string }
  | { type: 'Abstain'; missing_prereq: string };

export interface Entscheidung {
  hint: EntscheidungsForm;
  /** Zugelassene Belege, je Klasse eine eigene Liste. */
  evidence: Record<EvidenzKlasse, string[]>;
  echoes: string[];
}

/** Ein Treffer, wie der Abruf ihn gezeigt hat. */
export interface GezeigterTreffer {
  /** Anzeigename, bei Lektionen das Thema. */
  id: string;
  istLektion: boolean;
  /** Gespeichertes JSON. */
  content: string;
}

interface Beleg {
  id: string;
  claim: string;
  class: EvidenzKlasse;
  observed_at: number;
  input_context_hash?: string;
}

export interface Fall {
  now: number;
  required: string[];
  evidence: Beleg[];
}

const STANDARD_SOCKET = '/run/cachly/cortex.sock';
/** Der Daemon rechnet unter 2 ms; der Rest ist Reserve fuer eine ausgelastete Maschine. */
export const ENTSCHEIDUNG_FRIST_MS = 250;
const ANTWORT_MAX_ZEICHEN = 1_000_000;

const objekt = (x: unknown): Record<string, unknown> =>
  (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

const textliste = (x: unknown): x is string[] => Array.isArray(x) && x.every((e) => typeof e === 'string');

/** Nur das ausdrueckliche `true` schaltet ein. */
export function hinweisVerlangt(args: Record<string, unknown>): boolean {
  return args.decision_hint === true;
}

/**
 * Die Klasse eines Eintrags. Beobachtet ist nur, was jemand mit klarem Ausgang berichtet.
 * Ein gespeichertes `evidence_class` darf die Klasse senken, nie heben.
 */
export function klasseVon(t: GezeigterTreffer, l: Record<string, unknown>): EvidenzKlasse {
  if (l.evidence_class === 'simulation') return 'simulation';
  const berichtet = t.istLektion && !t.id.startsWith('auto:') && (l.outcome === 'success' || l.outcome === 'failure');
  const gesenkt = l.evidence_class !== undefined && l.evidence_class !== 'observation';
  return berichtet && !gesenkt ? 'observation' : 'hypothesis';
}

function sekunden(...werte: unknown[]): number {
  for (const w of werte) {
    const ms = typeof w === 'string' ? Date.parse(w) : NaN;
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return 0;
}

/** Baut den Fall: gefragt ist die Aussage des besten Treffers, Belege sind alle gezeigten. */
export function fallAus(treffer: GezeigterTreffer[], jetztMs: number): Fall {
  const evidence: Beleg[] = [];
  const vergeben = new Set<string>();
  const dazu = (id: string, b: Omit<Beleg, 'id'>): void => {
    if (!b.claim || vergeben.has(id)) return;
    vergeben.add(id);
    evidence.push({ id, ...b });
  };
  for (const t of treffer) {
    let l: Record<string, unknown> = {};
    try { l = objekt(JSON.parse(t.content)); } catch { /* Rohtext: bleibt Vermutung */ }
    const beleg = (von: Record<string, unknown>, observed_at: number): Omit<Beleg, 'id'> => ({
      claim: t.id,
      class: klasseVon(t, l),
      observed_at,
      ...(typeof von.input_context_hash === 'string' ? { input_context_hash: von.input_context_hash } : {}),
    });
    dazu(t.id, beleg(l, sekunden(l.verified_at, l.ts)));
    // Nachtraege anderer Schreiber sind weitere Belege derselben Aussage.
    (Array.isArray(l.nachtraege) ? l.nachtraege : []).forEach((roh, i) => {
      const n = objekt(roh);
      dazu(`${t.id}#${i + 1}`, beleg(n, sekunden(n.ts)));
    });
  }
  return { now: Math.floor(jetztMs / 1000), required: [evidence[0]?.claim ?? 'query'], evidence };
}

export function enthaltung(missing_prereq: string): Entscheidung {
  return {
    hint: { type: 'Abstain', missing_prereq },
    evidence: { observation: [], derived: [], hypothesis: [], simulation: [] },
    echoes: [],
  };
}

function formVon(x: unknown): EntscheidungsForm | null {
  const h = objekt(x);
  if (Object.keys(h).length !== 2) return null;
  if (h.type === 'Answer' && textliste(h.support)) return { type: 'Answer', support: h.support };
  if (h.type === 'BridgeQuery' && typeof h.template === 'string') return { type: 'BridgeQuery', template: h.template };
  if (h.type === 'Abstain' && typeof h.missing_prereq === 'string') return { type: 'Abstain', missing_prereq: h.missing_prereq };
  return null;
}

/** Prueft die Antwortzeile des Daemons. `null`, sobald irgendetwas nicht passt. */
export function liesEntscheidung(zeile: string): Entscheidung | null {
  let r: Record<string, unknown>;
  try { r = objekt(JSON.parse(zeile)); } catch { return null; }
  if (r.ok !== true) return null;
  const d = objekt(r.decision);
  const hint = formVon(d.hint);
  const e = objekt(d.evidence);
  const { observation, derived, hypothesis, simulation } = e;
  if (!hint || !textliste(observation) || !textliste(derived) || !textliste(hypothesis) || !textliste(simulation)) return null;
  if (!textliste(d.echoes)) return null;
  // Zweite Sperre: eine Antwort steht nur auf Beobachtetem oder Abgeleitetem.
  if (hint.type === 'Answer') {
    const tragend = new Set([...observation, ...derived]);
    if (hint.support.length === 0 || !hint.support.every((id) => tragend.has(id))) return null;
  }
  return { hint, evidence: { observation, derived, hypothesis, simulation }, echoes: d.echoes };
}

/** Eine Anfragezeile an den Daemon. Wirft nie; ohne Antwort `null`. */
function frageDaemon(socket: string, zeile: string, fristMs: number): Promise<string | null> {
  return new Promise((fertig) => {
    let puffer = '';
    const c = net.createConnection(socket);
    const ende = (x: string | null): void => {
      clearTimeout(uhr);
      c.destroy();
      fertig(x);
    };
    const uhr = setTimeout(() => ende(null), fristMs);
    c.setEncoding('utf8');
    c.on('connect', () => c.write(`${zeile}\n`));
    c.on('error', () => ende(null));
    c.on('close', () => ende(null));
    c.on('data', (stueck: string) => {
      puffer += stueck;
      const i = puffer.indexOf('\n');
      if (i >= 0) ende(puffer.slice(0, i));
      else if (puffer.length > ANTWORT_MAX_ZEICHEN) ende(null);
    });
  });
}

export async function entscheide(fall: Fall, fristMs = ENTSCHEIDUNG_FRIST_MS): Promise<Entscheidung> {
  // Derselbe Name und Standard wie auf der Go-Seite (api/internal/cortex/rollout/config.go).
  const socket = (process.env.CACHLY_CORTEX_SOCKET ?? '').trim().replace(/^unix:/, '') || STANDARD_SOCKET;
  try {
    const zeile = await frageDaemon(socket, JSON.stringify({ v: 2, op: 'decide', case: fall }), fristMs);
    return (zeile === null ? null : liesEntscheidung(zeile)) ?? enthaltung('engine_unavailable');
  } catch {
    return enthaltung('engine_unavailable');
  }
}

/** Der Block am Ende der Antwort: eine JSON-Zeile in einem eigenen Codeblock. */
export function hinweisBlock(e: Entscheidung): string {
  const json = JSON.stringify({ decision_hint: e.hint, evidence: e.evidence, echoes: e.echoes })
    // Themen sind fremder Text: nichts darf den Codeblock oder einen Rahmen schliessen.
    .replace(/[`<>]/g, (z) => `\\u${z.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `\`\`\`json\n${json}\n\`\`\``;
}

/** Was der laufende Aufruf gezeigt hat. Schluessel ist sein `args`-Objekt, also nie geteilt. */
const gezeigt = new WeakMap<object, GezeigterTreffer[]>();

export function merkeGezeigt(args: Record<string, unknown>, treffer: GezeigterTreffer[]): void {
  if (hinweisVerlangt(args)) gezeigt.set(args, treffer);
}

/** Haengt den Block an, wenn er verlangt ist; sonst kommt `antwort` unveraendert zurueck. */
export async function mitEntscheidungsHinweis(args: Record<string, unknown>, antwort: string): Promise<string> {
  if (!hinweisVerlangt(args)) return antwort;
  return `${antwort}\n\n${hinweisBlock(await entscheide(fallAus(gezeigt.get(args) ?? [], Date.now())))}`;
}
