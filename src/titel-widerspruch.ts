/**
 * Titel gegen Text (02.12.2026).
 *
 * Zwei Lektionen hiessen "npm:publish-401-npm-token-ungueltig" und
 * "seo:cachly-dev-kaum-im-index-anmeldung-fehlt", waehrend ihr Text laengst
 * das Gegenteil sagte (Token wieder gueltig, Search Console eingerichtet).
 * Das Briefing zeigt den Titel; Agenten handelten nach dem Titel.
 *
 * Deterministisch, ohne Sprachmodell: Das Thema wird in Segmente zerlegt,
 * die ersten 150 Zeichen von what_worked in Woerter. Traegt das Thema eine
 * Seite eines Gegensatzpaares und der Text die andere, kommt eine Warnung.
 * Es zaehlen nur GANZE Segmente: "ungueltig" ist nicht "gueltig".
 * Gespeichert wird die Lektion trotzdem.
 */

export const TITEL_TEXT_FENSTER = 150;

/** Alternativen, je eine Wortfolge. */
interface Seite { woerter: string[][] }
interface Paar { negativ: Seite; positiv: Seite; name: string }

const w = (...liste: string[]): Seite => ({ woerter: liste.map((s) => s.split(' ')) });

/**
 * "negativ" = die schlechte Nachricht im Titel (ungueltig, fehlt, kaputt ...),
 * "positiv" = die Entwarnung. Beide Richtungen werden geprueft.
 */
export const GEGENSATZ_PAARE: Paar[] = [
  { name: 'ungueltig / gueltig', negativ: w('ungueltig', 'invalid'), positiv: w('gueltig', 'valid') },
  { name: 'fehlt / eingerichtet', negativ: w('fehlt', 'fehlen', 'missing'), positiv: w('eingerichtet', 'vorhanden', 'set up', 'configured') },
  { name: 'kaputt / geht', negativ: w('kaputt', 'defekt', 'broken'), positiv: w('geht', 'works', 'working', 'funktioniert') },
  { name: 'abgelaufen / erneuert', negativ: w('abgelaufen', 'expired'), positiv: w('erneuert', 'renewed', 'verlaengert') },
  // Kurze Woerter: im Titel nur als ganzes Segment, im Text nur als feste Wendung
  // ("ist an", "is on"), sonst traefe "an"/"on" jeden zweiten Satz.
  { name: 'aus / an', negativ: w('aus', 'off'), positiv: w('ist an', 'jetzt an', 'wieder an', 'is on', 'now on', 'turned on', 'switched on') },
];

/** Kleinbuchstaben, Umlaute und ss ausgeschrieben, in Woerter zerlegt. */
export function zerlege(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/\u00e4/g, 'ae').replace(/\u00f6/g, 'oe').replace(/\u00fc/g, 'ue').replace(/\u00df/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function enthaelt(tokens: string[], folge: string[]): boolean {
  outer: for (let i = 0; i + folge.length <= tokens.length; i++) {
    for (let j = 0; j < folge.length; j++) if (tokens[i + j] !== folge[j]) continue outer;
    return true;
  }
  return false;
}

function treffer(tokens: string[], seite: Seite): string[] | null {
  for (const f of seite.woerter) if (enthaelt(tokens, f)) return f;
  return null;
}

const KURZ = new Set(['aus / an']);

export interface TitelWiderspruch {
  paar: string;
  imTitel: string;
  imText: string;
  vorschlag: string;
}

export function pruefeTitelGegenText(topic: string, whatWorked: string): TitelWiderspruch | null {
  const titel = zerlege(topic);
  const text = zerlege(String(whatWorked ?? '').slice(0, TITEL_TEXT_FENSTER));
  if (!titel.length || !text.length) return null;

  for (const p of GEGENSATZ_PAARE) {
    const kurz = KURZ.has(p.name);
    // Titel negativ, Text positiv.
    const a = treffer(titel, p.negativ);
    const b = treffer(text, p.positiv);
    if (a && b) return bauen(topic, p.name, a, b);
    // Titel positiv, Text negativ. Beim kurzen Paar: "an"/"on" nur im Titel
    // als ganzes Segment, im Text nur als Wendung ("ist aus", "is off").

    const c = kurz ? kurzTitel(titel, ['an', 'on']) : treffer(titel, p.positiv);
    const d = kurz ? treffer(text, w('ist aus', 'jetzt aus', 'wieder aus', 'is off', 'now off', 'turned off', 'switched off')) : treffer(text, p.negativ);
    if (c && d) return bauen(topic, p.name, c, d);
  }
  return null;
}

function kurzTitel(titel: string[], kandidaten: string[]): string[] | null {
  for (const k of kandidaten) if (titel.includes(k)) return [k];
  return null;
}

function bauen(topic: string, paar: string, imTitel: string[], imText: string[]): TitelWiderspruch {
  const alt = imTitel.join('[-_ ]');
  const neu = imText.length === 1 ? imText[0] : imText.join('-');
  const re = new RegExp(`(?<![A-Za-z0-9])${alt}(?![A-Za-z0-9])`, 'i');
  const vorschlag = re.test(topic) ? topic.replace(re, neu) : `${topic}-${neu}`;
  return { paar, imTitel: imTitel.join(' '), imText: imText.join(' '), vorschlag };
}

/** Warntext fuer die Antwort von learn_from_attempts; leer, wenn alles passt. */
export function titelWiderspruchWarnung(topic: string, whatWorked: string): string {
  const x = pruefeTitelGegenText(topic, whatWorked);
  if (!x) return '';
  return [
    `⚠️ **Title contradicts the text** (pair ${x.paar}): the topic says "${x.imTitel}", the first ${TITEL_TEXT_FENSTER} characters of what_worked say "${x.imText}".`,
    `The briefing shows the topic, so a reader may act on the old claim. The lesson is saved. Consider a new topic such as \`${x.vorschlag}\` (store it with \`ersetzt="${topic}"\` to hide the old title).`,
  ].join('\n');
}
