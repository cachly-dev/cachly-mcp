/**
 * Stehende Regeln im session_start-Briefing (17.12.2026).
 *
 * Anlass: Eine Sitzung rief brav session_start, sah aber nur
 * "2878 lessons · 8 context entries". Keine der gespeicherten Arbeitsregeln
 * (remember_context unter regeln:* und rule:*, Lektionen mit Tag "rule") stand
 * im Briefing. Die KI hielt sich darum nicht an sie, und der Mensch musste
 * dieselbe Korrektur am selben Tag dreimal geben.
 *
 * Was als Regel gilt, ist hier bewusst eng gefasst:
 *   - ein Kontexteintrag, dessen Schluessel mit rule:, rules:, regel:, regeln:,
 *     forbidden: oder guardrail: beginnt,
 *   - eine Lektion mit einem dieser Themen-Anfaenge oder dem Tag "rule"/"regel".
 * Nicht dazu zaehlt severity "critical" allein: im eigenen Brain sind das
 * hunderte Lektionen (Markenanmeldung, Deploy-Fallen), und genau dieses
 * Rauschen hat die Regeln bisher verdeckt.
 *
 * Der Block steht im normalen Briefing, also im Datenrahmen <cachly-memory>,
 * nie im vertrauten Block der Firmenregeln (firmenregeln.ts).
 */
import { textListe } from './text-liste.js';

/** Hoechstens so viele Regeln stehen im Briefing. */
export const REGEL_MAX = 8;

/** Jede Regel bekommt hoechstens so viele Zeichen Text. */
export const REGEL_ZEICHEN = 200;

export const REGEL_ANFANG = /^(rule|rules|regel|regeln|forbidden|guardrail|guardrails):/i;
const REGEL_TAGS = new Set(['rule', 'rules', 'regel', 'regeln', '#rule']);

/** Ein Kontexteintrag aus remember_context, wie er im Speicher liegt. */
export interface RegelKontext {
  /** Der Schluessel, den der Nutzer vergeben hat (ohne cachly:ctx:<kategorie>:). */
  key: string;
  content: string;
  /** Inhalt von <schluessel>:meta, wenn vorhanden. */
  meta?: { created?: string; verdacht?: unknown } | null;
}

export interface RegelLektion {
  topic: string;
  what_worked?: string;
  what_failed?: string;
  severity?: string;
  tags?: string[];
  ts?: string;
}

/** Ist dieser Kontext-Schluessel (ohne Kategorie) eine Regel? */
export function istRegelSchluessel(key: string): boolean {
  return REGEL_ANFANG.test(key);
}

/** Ist diese Lektion eine Arbeitsregel? */
export function istRegelLektion(l: RegelLektion): boolean {
  if (REGEL_ANFANG.test(l.topic)) return true;
  return textListe(l.tags).some((t) => REGEL_TAGS.has(String(t).toLowerCase()));
}

/**
 * Zerlegt einen Speicher-Schluessel `cachly:ctx:<kategorie>:<key>` (schon ohne
 * Kontobereich) in Kategorie und Schluessel. null fuer :meta und Fremdes.
 */
export function zerlegeKontextSchluessel(voll: string): { category: string; key: string } | null {
  if (!voll.startsWith('cachly:ctx:') || voll.endsWith(':meta')) return null;
  const rest = voll.slice('cachly:ctx:'.length);
  const i = rest.indexOf(':');
  if (i <= 0) return null;
  return { category: rest.slice(0, i), key: rest.slice(i + 1) };
}

function kuerze(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > REGEL_ZEICHEN ? `${t.slice(0, REGEL_ZEICHEN)}…` : t;
}

/**
 * Die Zeilen des Regelblocks, oder [] wenn es keine Regel gibt. Dann bleibt das
 * Briefing zeichengleich mit dem von vorher.
 *
 * Reihenfolge: Kontext-Regeln zuerst (neueste zuerst), dann Lektionen
 * (critical vor den uebrigen, sonst in der Reihenfolge der Eingabe, also neueste
 * zuerst). Ein als verdaechtig markierter Kontexteintrag kommt nicht hinein.
 */
export function regelBlockZeilen(
  kontexte: RegelKontext[],
  lektionen: RegelLektion[],
  { max = REGEL_MAX }: { max?: number } = {},
): { zeilen: string[]; themen: string[]; anzahl: number } {
  const ctx = kontexte
    .filter((k) => istRegelSchluessel(k.key) && k.content.trim() && !k.meta?.verdacht)
    .sort((a, b) => String(b.meta?.created ?? '').localeCompare(String(a.meta?.created ?? '')));
  const lek = lektionen
    .filter(istRegelLektion)
    .map((l, i) => ({ l, i }))
    .sort((a, b) => (a.l.severity === 'critical' ? 0 : 1) - (b.l.severity === 'critical' ? 0 : 1) || a.i - b.i)
    .map(({ l }) => l);

  const alle = ctx.length + lek.length;
  if (!alle) return { zeilen: [], themen: [], anzahl: 0 };

  const eintraege: string[] = [];
  const themen: string[] = [];
  for (const k of ctx) {
    if (eintraege.length >= max) break;
    eintraege.push(`- \`${k.key}\`: ${kuerze(k.content)}`);
  }
  for (const l of lek) {
    if (eintraege.length >= max) break;
    const sev = l.severity === 'critical' ? '[critical] ' : '';
    eintraege.push(`- ${sev}\`${l.topic}\`: ${kuerze(String(l.what_worked || l.what_failed || ''))}`);
    themen.push(l.topic);
  }
  const rest = alle - eintraege.length;
  const zeilen = [
    `📏 **Active rules & guardrails** (${alle}, saved in this Brain; follow them in this session):`,
    ...eintraege,
  ];
  if (rest > 0) zeilen.push(`   … and ${rest} more: \`list_remembered\` or \`smart_recall("rule")\``);
  zeilen.push('');
  return { zeilen, themen, anzahl: alle };
}
