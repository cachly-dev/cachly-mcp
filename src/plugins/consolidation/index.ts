/**
 * Memory Consolidation / "Schlaf-Zyklus" (opt-in Modul `consolidation`).
 *
 * ── Was schon da war (und hier wiederverwendet wird) ────────────────────────
 *   • zulassung-und-urteil.ts (findePaare): Zulassung + Urteil doppelung /
 *     widerspruch / ersetzung / stuetzung — als BERICHT in `memory_consolidate`.
 *   • doppel-kandidat.ts (doppelPaare): Doppelungen nach Vektor-Naehe.
 *   • handlers/brain.ts, Pfad `ersetzt`: setzt auf der ALTEN Lektion
 *     `ersetzt_durch`, `gilt_bis`, `ersetzt_am`, `ersetzt_grund`.
 *   • memory_consolidate loescht seit 13.08.2026 nichts mehr (529 von 626).
 *
 * ── Was neu ist ─────────────────────────────────────────────────────────────
 * Der Schritt, der bisher fehlte: das Urteil ANWENDEN — und zwar nur ueber
 * dieselben Bi-Temporal-Felder wie der `ersetzt`-Pfad (kein neues Schema),
 * mit Lauf-Journal, damit jeder Lauf vollstaendig rueckgaengig geht.
 *
 *   plane()      rein: Cluster, Schliessungen, Vorschlag einer kanonischen
 *                Zusammenfassung, Faelle zur Handpruefung.
 *   wende an()   Dry-Run (Standard): null Schreibzugriffe. Apply: schreibt die
 *                vier Felder + Lauf-Marke, journalisiert die Vorwerte.
 *   rueckgaengig() stellt die Vorwerte wieder her — aber nur, wo seither
 *                niemand anders geschrieben hat (Lauf-Marke muss noch stimmen).
 *
 * Nie: loeschen, Text aendern, Zusammenfassung schreiben (nur vorschlagen),
 * `rule:*`-critical-Lektionen schliessen, bei Gleichstand/Unklarheit raten.
 */

import { findePaare, type Paar } from '../../zulassung-und-urteil.js';
import { istArchiviert, istErsetzt } from '../../einblendung-zulassung.js';
import { istPluginAktiv, type PluginOptionen } from '../registry.js';

export interface Lektion {
  topic: string;
  outcome?: string;
  what_worked?: string;
  what_failed?: string;
  ts?: string;
  severity?: string;
  state?: string;
  ersetzt_durch?: string;
  gilt_bis?: string;
  ersetzt_am?: string;
  ersetzt_grund?: string;
  konsolidiert_lauf?: string;
  [feld: string]: unknown;
}

/** Zusaetzliche Vektor-Doppelungen (aus doppelPaare), optional. */
export interface AehnlichesPaar { neu: string; alt: string; naehe: number }

export type Kategorie = 'doppelung' | 'ersetzung' | 'widerspruch';

export interface Schliessung {
  topic: string;          // wird geschlossen (die aeltere)
  durch: string;          // Nachfolgerin (kanonisch)
  kategorie: Kategorie;
  grund: string;
  gilt_bis: string;       // ISO, = ts der Nachfolgerin
}

export interface Handpruefung { a: string; b: string; grund: string }

export interface KanonVorschlag {
  /** Vorgeschlagenes Thema = Thema der Nachfolgerin (die Zusammenfassung ERSETZT ihren Text erst, wenn ein Mensch sie schreibt). */
  topic: string;
  quellen: string[];
  what_worked: string;
}

export interface Plan {
  cluster: string[][];
  schliessungen: Schliessung[];
  handpruefung: Handpruefung[];
  vorschlaege: KanonVorschlag[];
}

const ZUSAMMENFASSUNG_MAX = 600;

const ms = (l: Lektion) => { const t = Date.parse(String(l.ts ?? '')); return Number.isNaN(t) ? NaN : t; };
const text = (l: Lektion) => String(l.what_worked ?? '').trim();

/** Kandidat fuer die Pflege: lebt noch (nicht archiviert/ersetzt/abgelaufen). */
function lebt(l: Lektion, jetzt: number): boolean {
  if (istArchiviert(l) || istErsetzt(l)) return false;
  const bis = Date.parse(String(l.gilt_bis ?? ''));
  return Number.isNaN(bis) || bis > jetzt;
}

/** Harte Regeln werden nie automatisch geschlossen. */
function geschuetzt(l: Lektion): boolean {
  return /^(rule|forbidden):/i.test(l.topic) && String(l.severity ?? '').toLowerCase() === 'critical';
}

function saetze(t: string): string[] {
  return t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 3);
}
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Kompakte kanonische Fassung: Text der Nachfolgerin zuerst, dann nur neue Saetze der uebrigen. Deterministisch. */
export function kanonischeZusammenfassung(kanon: Lektion, andere: readonly Lektion[]): string {
  const gesehen = new Set<string>();
  const aus: string[] = [];
  for (const l of [kanon, ...andere]) {
    for (const s of saetze(text(l))) {
      const n = norm(s);
      if (!n || gesehen.has(n)) continue;
      // Ist der Satz schon in einem laengeren enthalten, weglassen.
      if ([...gesehen].some((g) => g.includes(n))) continue;
      gesehen.add(n);
      aus.push(s);
    }
  }
  let r = '';
  for (const s of aus) {
    if ((r + ' ' + s).trim().length > ZUSAMMENFASSUNG_MAX) break;
    r = (r + ' ' + s).trim();
  }
  return r;
}

/**
 * Plan. Rein: keine Schreibzugriffe, keine Uhr (jetzt wird uebergeben).
 * `detektor` ersetzt findePaare (Tests, andere Verfahren).
 */
export function plane(
  lektionen: readonly Lektion[],
  o: { aehnlich?: readonly AehnlichesPaar[]; detektor?: (l: readonly Lektion[]) => Paar[]; jetzt?: number } = {},
): Plan {
  const jetzt = o.jetzt ?? Date.now();
  const lebende = lektionen.filter((l) => l && typeof l.topic === 'string' && lebt(l, jetzt));
  const nach = new Map(lebende.map((l) => [l.topic, l]));
  const paare = (o.detektor ?? ((l) => findePaare(l as never)))(lebende);

  type Kante = { a: Lektion; b: Lektion; art: Kategorie | 'stuetzung'; grund: string };
  const kanten: Kante[] = [];
  for (const p of paare) {
    const a = nach.get(p.a.topic);
    const b = nach.get(p.b.topic);
    if (!a || !b || a === b) continue;
    if (p.beziehung === 'unverwandt') continue;
    kanten.push({ a, b, art: p.beziehung, grund: p.grund });
  }
  for (const v of o.aehnlich ?? []) {
    const a = nach.get(v.neu); const b = nach.get(v.alt);
    if (!a || !b || a === b) continue;
    if (kanten.some((k) => (k.a === a && k.b === b) || (k.a === b && k.b === a))) continue; // Urteil der ersten Stufe geht vor
    kanten.push({ a, b, art: 'doppelung', grund: `same meaning (similarity ${v.naehe.toFixed(2)})` });
  }

  // Cluster (Union-Find ueber alle Kanten, auch Stuetzung).
  const eltern = new Map<string, string>();
  const wurzel = (t: string): string => { let r = t; while ((eltern.get(r) ?? r) !== r) r = eltern.get(r)!; return r; };
  for (const k of kanten) {
    const ra = wurzel(k.a.topic); const rb = wurzel(k.b.topic);
    if (ra !== rb) eltern.set(ra, rb);
  }
  const gruppen = new Map<string, Lektion[]>();
  for (const k of kanten) for (const l of [k.a, k.b]) {
    const g = gruppen.get(wurzel(l.topic)) ?? [];
    if (!g.includes(l)) g.push(l);
    gruppen.set(wurzel(l.topic), g);
  }

  const schliessungen: Schliessung[] = [];
  const handpruefung: Handpruefung[] = [];
  const cluster: string[][] = [];
  const vorschlaege: KanonVorschlag[] = [];
  const geschlossen = new Set<string>();

  for (const g of [...gruppen.values()].sort((x, y) => x[0]!.topic.localeCompare(y[0]!.topic))) {
    g.sort((x, y) => x.topic.localeCompare(y.topic));
    cluster.push(g.map((l) => l.topic));
    // Kanon: juengste mit gueltigem ts, success vor Rest. Ohne eindeutige juengste: kein Kanon.
    const datiert = g.filter((l) => !Number.isNaN(ms(l)));
    const sortiert = [...datiert].sort((x, y) => ms(y) - ms(x));
    const kanon = sortiert[0] && (sortiert.length < 2 || ms(sortiert[0]) > ms(sortiert[1]!)) ? sortiert[0] : undefined;

    for (const k of kanten.filter((x) => g.includes(x.a))) {
      if (k.art === 'stuetzung') continue;
      const [alt, neu] = Number.isNaN(ms(k.a)) || Number.isNaN(ms(k.b)) ? [undefined, undefined]
        : ms(k.a) < ms(k.b) ? [k.a, k.b] : ms(k.a) > ms(k.b) ? [k.b, k.a] : [undefined, undefined];
      const nenne = (grund: string) => handpruefung.push({ a: k.a.topic, b: k.b.topic, grund });
      if (!alt || !neu) { nenne('timestamps missing or equal — cannot tell which is newer'); continue; }
      if (geschuetzt(alt)) { nenne(`older one is a critical rule (${alt.topic}) — never closed automatically`); continue; }
      if (k.art === 'widerspruch' && String(neu.outcome ?? '').toLowerCase() !== 'success') {
        nenne('contradiction, but the newer entry is not a success — a human decides'); continue;
      }
      if (geschlossen.has(alt.topic)) continue;
      // Nachfolgerin: der Kanon des Clusters, wenn die Kante zu ihm fuehrt; sonst die direkte juengere.
      const durch = kanon && kanon !== alt && ms(kanon) > ms(alt) ? kanon : neu;
      geschlossen.add(alt.topic);
      schliessungen.push({
        topic: alt.topic, durch: durch.topic, kategorie: k.art, grund: k.grund,
        gilt_bis: new Date(ms(durch)).toISOString(),
      });
    }

    if (kanon && g.length >= 2) {
      const vorschlag = kanonischeZusammenfassung(kanon, g.filter((l) => l !== kanon));
      if (vorschlag) vorschlaege.push({ topic: kanon.topic, quellen: g.map((l) => l.topic), what_worked: vorschlag });
    }
  }
  return { cluster, schliessungen, handpruefung, vorschlaege };
}

// ── Anwenden / Rueckgaengig ─────────────────────────────────────────────────

/** Die Felder, die ein Lauf anfasst — und nur sie. */
export const LAUF_FELDER = ['gilt_bis', 'ersetzt_durch', 'ersetzt_am', 'ersetzt_grund', 'konsolidiert_lauf'] as const;
type LaufFeld = (typeof LAUF_FELDER)[number];

export interface JournalEintrag {
  topic: string;
  /** Vorwert je Feld; `null` = Feld war nicht gesetzt. */
  vorher: Record<LaufFeld, string | null>;
}
export interface Journal { lauf: string; am: string; eintraege: JournalEintrag[] }

/** Minimaler Speicher. In Produktion: redisSpeicher(). */
export interface Speicher {
  lies(topic: string): Promise<Lektion | null>;
  schreibe(topic: string, l: Lektion): Promise<void>;
  schreibeJournal(j: Journal): Promise<void>;
  leseJournal(lauf: string): Promise<Journal | null>;
}

export interface Ergebnis {
  lauf: string;
  trocken: boolean;
  geschlossen: string[];
  uebersprungen: Array<{ topic: string; grund: string }>;
}

export function neueLaufKennung(jetzt: Date = new Date()): string {
  return `konsol-${jetzt.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Wendet einen Plan an. `trocken` (Standard TRUE) schreibt NICHTS — auch kein Journal.
 * Vor jedem Schreiben wird neu gelesen: hat sich die Lektion seit dem Plan
 * geaendert (ersetzt/archiviert/gilt_bis), wird sie uebersprungen.
 */
export async function wendeAn(
  plan: Plan, speicher: Speicher,
  o: { trocken?: boolean; lauf?: string; jetzt?: Date } = {},
): Promise<Ergebnis> {
  const trocken = o.trocken !== false;
  const jetzt = o.jetzt ?? new Date();
  const lauf = o.lauf ?? neueLaufKennung(jetzt);
  const res: Ergebnis = { lauf, trocken, geschlossen: [], uebersprungen: [] };
  const eintraege: JournalEintrag[] = [];
  const geplant: Array<{ s: Schliessung; neu: Lektion }> = [];

  for (const s of plan.schliessungen) {
    const l = await speicher.lies(s.topic);
    if (!l) { res.uebersprungen.push({ topic: s.topic, grund: 'not found' }); continue; }
    if (!lebt(l, jetzt.getTime())) { res.uebersprungen.push({ topic: s.topic, grund: 'already closed, replaced or archived' }); continue; }
    if (geschuetzt(l)) { res.uebersprungen.push({ topic: s.topic, grund: 'critical rule' }); continue; }
    const vorher = Object.fromEntries(LAUF_FELDER.map((f) => [f, l[f] === undefined ? null : String(l[f])])) as Record<LaufFeld, string | null>;
    eintraege.push({ topic: s.topic, vorher });
    geplant.push({
      s,
      neu: {
        ...l,
        gilt_bis: s.gilt_bis,
        ersetzt_durch: s.durch,
        ersetzt_am: jetzt.toISOString(),
        ersetzt_grund: `consolidation:${s.kategorie}: ${s.grund}`.slice(0, 200),
        konsolidiert_lauf: lauf,
      },
    });
    res.geschlossen.push(s.topic);
  }
  if (trocken || geplant.length === 0) return res;

  // Journal ZUERST: bricht das Schreiben ab, ist der Lauf trotzdem umkehrbar.
  await speicher.schreibeJournal({ lauf, am: jetzt.toISOString(), eintraege });
  for (const g of geplant) await speicher.schreibe(g.s.topic, g.neu);
  return res;
}

export interface UndoErgebnis { lauf: string; wiederhergestellt: string[]; uebersprungen: Array<{ topic: string; grund: string }> }

/** Stellt die Vorwerte eines Laufs her. Nur wo noch die Lauf-Marke steht (sonst hat jemand danach geschrieben). */
export async function rueckgaengig(lauf: string, speicher: Speicher, o: { trocken?: boolean } = {}): Promise<UndoErgebnis> {
  const res: UndoErgebnis = { lauf, wiederhergestellt: [], uebersprungen: [] };
  const j = await speicher.leseJournal(lauf);
  if (!j) { res.uebersprungen.push({ topic: '*', grund: 'no journal for this run' }); return res; }
  for (const e of j.eintraege) {
    const l = await speicher.lies(e.topic);
    if (!l) { res.uebersprungen.push({ topic: e.topic, grund: 'not found' }); continue; }
    if (l.konsolidiert_lauf !== lauf) { res.uebersprungen.push({ topic: e.topic, grund: 'changed after this run — left alone' }); continue; }
    const neu: Lektion = { ...l };
    for (const f of LAUF_FELDER) {
      const v = e.vorher[f];
      if (v === null) delete neu[f]; else (neu as Record<string, unknown>)[f] = v;
    }
    if (o.trocken !== true) await speicher.schreibe(e.topic, neu);
    res.wiederhergestellt.push(e.topic);
  }
  return res;
}

// ── Redis-Anbindung (duenn) ─────────────────────────────────────────────────

export interface RedisLike {
  get(k: string): Promise<string | null>;
  set(k: string, v: string): Promise<unknown>;
  scan(cursor: number | string, ...args: Array<string | number>): Promise<[string, string[]]>;
}

export const LEKTION_PRAEFIX = 'cachly:lesson:best:';
// Familie `brain` = Klasse W (schluessel-klassen.ts): Mitglieder schreiben sie nie direkt, ein Lauf braucht Eigentuemer-Rechte.
export const JOURNAL_PRAEFIX = 'cachly:brain:konsolidierung:lauf:';

export function redisSpeicher(redis: RedisLike): Speicher {
  return {
    async lies(topic) {
      const raw = await redis.get(`${LEKTION_PRAEFIX}${topic}`);
      if (!raw) return null;
      try { return JSON.parse(raw) as Lektion; } catch { return null; }
    },
    async schreibe(topic, l) { await redis.set(`${LEKTION_PRAEFIX}${topic}`, JSON.stringify(l)); },
    async schreibeJournal(j) { await redis.set(`${JOURNAL_PRAEFIX}${j.lauf}`, JSON.stringify(j)); },
    async leseJournal(lauf) {
      const raw = await redis.get(`${JOURNAL_PRAEFIX}${lauf}`);
      if (!raw) return null;
      try { return JSON.parse(raw) as Journal; } catch { return null; }
    },
  };
}

/** Alle Lektionen lesen (SCAN, keine Blockade). */
export async function ladeLektionen(redis: RedisLike): Promise<Lektion[]> {
  const aus: Lektion[] = [];
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', `${LEKTION_PRAEFIX}*`, 'COUNT', 200);
    cursor = next;
    for (const k of keys) {
      const raw = await redis.get(k);
      if (!raw) continue;
      try { const l = JSON.parse(raw) as Lektion; if (l && typeof l.topic === 'string') aus.push(l); } catch { /* kaputtes JSON: brain_doctor */ }
    }
  } while (cursor !== '0');
  return aus;
}

// ── Modul-Einstieg ──────────────────────────────────────────────────────────

export type Modus = 'dry-run' | 'apply' | 'undo';

export interface JobErgebnis { aktiv: boolean; modus: Modus; plan?: Plan; angewandt?: Ergebnis; zurueck?: UndoErgebnis }

/**
 * Der Job (CLI/Cron/Hintergrund). Aus: kehrt sofort zurueck, ohne Redis anzufassen.
 * Standard ist `dry-run`; `apply` muss ausdruecklich verlangt werden, `undo` braucht eine Lauf-Kennung.
 */
export async function konsolidiere(
  redis: RedisLike,
  o: PluginOptionen & { modus?: Modus; lauf?: string; aehnlich?: readonly AehnlichesPaar[]; jetzt?: Date } = {},
): Promise<JobErgebnis> {
  const modus = o.modus ?? 'dry-run';
  if (!istPluginAktiv('consolidation', o)) return { aktiv: false, modus };
  const speicher = redisSpeicher(redis);
  if (modus === 'undo') {
    if (!o.lauf) throw new Error('undo needs a run id (lauf)');
    return { aktiv: true, modus, zurueck: await rueckgaengig(o.lauf, speicher) };
  }
  const plan = plane(await ladeLektionen(redis), { aehnlich: o.aehnlich, jetzt: o.jetzt?.getTime() });
  const angewandt = await wendeAn(plan, speicher, { trocken: modus !== 'apply', jetzt: o.jetzt });
  return { aktiv: true, modus, plan, angewandt };
}
