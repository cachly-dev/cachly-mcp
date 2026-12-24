/**
 * Personendaten-Filter — findet und schwaerzt IBAN, Kartennummern, Steuer-IDs
 * und (nur auf Wunsch) E-Mail-Adressen in Lektionstexten.
 *
 * Gegenstueck zu api/internal/personendaten/personendaten.go. Beide lesen
 * dieselben Pruefaelle aus api/internal/personendaten/testdata/faelle.json.
 * Die Regeln sind an echten Lektionen gemessen und eingefroren:
 * sdk/mcp/src/bench/VORREGISTRIERUNG-personendaten.md.
 *
 * Telefonnummern und IPv4-Adressen fehlen mit Absicht. Telefon ist in der
 * Messung durchgefallen (zu viele Fehlalarme bei Versionsnummern, Zeitstempeln
 * und Ziffernfolgen, zu wenige echte Treffer). IP-Adressen der eigenen Server
 * sind Betriebswissen, das eine Lektion gerade enthalten soll.
 *
 * Veroeffentlichte Testnummern (Zahlungsanbieter, Normbeispiele) sind keine
 * Personendaten und bleiben stehen.
 */

import { GESCHWAERZT } from './geheimnis-filter.js';
import { klartext } from './klartext.js';

export type PersonendatenArt = 'iban' | 'karte' | 'steuer_id' | 'email';

/** Was sich per Pruefsumme sicher erkennen laesst. */
export const STANDARD: readonly PersonendatenArt[] = ['iban', 'karte', 'steuer_id'];
/** Zusaetzlich E-Mail-Adressen. */
export const STRENG: readonly PersonendatenArt[] = ['iban', 'karte', 'steuer_id', 'email'];

const RE_IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
const RE_STEUER = /\b[1-9]\d(?: ?\d){9}\b/g;
// Beginnt nur am Anfang eines Laufs; mitten darin (nach einem frueheren Treffer) hoechstens
// 64 Zeichen. Sonst suchte die Regel ab JEDEM Zeichen nach dem @ (quadratisch, Audit 12/2026).
const RE_EMAIL = /(?:(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+|[A-Za-z0-9._%+-]{1,64})@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const RE_STEUER_KONTEXT =
  /(?:steuer-?id|steuerliche identifikationsnummer|identifikationsnummer|idnr|tax[ -]?id|\btin\b)[^\n]{0,30}$/i;

const RE_ROLLE =
  /^(?:info|support|privacy|datenschutz|noreply|no-reply|hello|hallo|kontakt|contact|admin|postmaster|abuse|security|billing|sales|team|office|mail|service|help|hilfe|presse|press|jobs|rechnung|invoice|legal|dpo|webmaster)$/i;
const RE_BEISPIEL = /(?:^|\.)(?:example\.(?:com|org|net)|[a-z0-9-]+\.(?:example|test|invalid|localhost))$/i;
const RE_TESTKONTO = /^(?:demo|test|rauchtest|smoke|smoketest|dummy|beispiel|sample)/i;

/** Veroeffentlichte Testnummern, ohne Trenner. */
const TESTNUMMERN = new Set([
  '4242424242424242', '4000056655665556', '5555555555554444', '2223003122003222',
  '5200828282828210', '5105105105105100', '378282246310005', '371449635398431',
  '6011111111111117', '4111111111111111', '4000002500003155', '4000000000003220',
  '4000000000009995', '4000000000000002',
  'DE89370400440532013000', 'GB82WEST12345698765432',
]);

interface Spanne {
  von: number;
  bis: number;
  art: PersonendatenArt;
}

const nurZiffern = (s: string) => s.replace(/\D/g, '');

function ibanOk(roh: string): boolean {
  const s = roh.replace(/ /g, '');
  if (s.length < 15 || s.length > 34 || TESTNUMMERN.has(s)) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const c of r) {
    if (c >= '0' && c <= '9') rest = (rest * 10 + Number(c)) % 97;
    else if (c >= 'A' && c <= 'Z') rest = (rest * 100 + (c.charCodeAt(0) - 55)) % 97;
    else return false;
  }
  return rest === 1;
}

function luhn(z: string): boolean {
  let t = 0;
  for (let i = 0; i < z.length; i++) {
    let v = Number(z[z.length - 1 - i]);
    if (i % 2 === 1) {
      v *= 2;
      if (v > 9) v -= 9;
    }
    t += v;
  }
  return t % 10 === 0;
}

/** 4 | 51-55 | 2221-2720 | 34 | 37 | 6011 | 65. */
function kartePrefix(z: string): boolean {
  if (z[0] === '4') return true;
  if (z[0] === '5' && z[1] >= '1' && z[1] <= '5') return true;
  if (z.startsWith('34') || z.startsWith('37') || z.startsWith('6011') || z.startsWith('65')) return true;
  if (z[0] === '2') {
    const n = Number(z.slice(0, 4));
    return n >= 2221 && n <= 2720;
  }
  return false;
}

function karteOk(s: string): boolean {
  const z = nurZiffern(s);
  if (z.length < 13 || z.length > 19 || TESTNUMMERN.has(z) || !luhn(z)) return false;
  return kartePrefix(z);
}

const WORTARTIG = /[\p{L}\p{N}_-]/u;

const istZiffer = (s: string, i: number) => i < s.length && s[i] >= '0' && s[i] <= '9';
const istTrenner = (s: string, i: number) => i < s.length && (s[i] === ' ' || s[i] === '-');

function ziffern(s: string, i: number, n: number): boolean {
  for (let k = 0; k < n; k++) if (!istZiffer(s, i + k)) return false;
  return true;
}

/** An Stelle i steht kein Wortzeichen und kein Bindestrich. */
function randFrei(s: string, i: number): boolean {
  if (i >= s.length) return true;
  const cp = s.codePointAt(i);
  return !WORTARTIG.test(String.fromCodePoint(cp as number));
}

/** Zeichen vor Stelle i (ganzer Codepunkt) ist ein Wortzeichen oder Bindestrich. */
function davorWortartig(s: string, i: number): boolean {
  if (i === 0) return false;
  let k = i - 1;
  const lo = s.charCodeAt(k);
  if (lo >= 0xdc00 && lo <= 0xdfff && k > 0) {
    const hi = s.charCodeAt(k - 1);
    if (hi >= 0xd800 && hi <= 0xdbff) k -= 1;
  }
  return WORTARTIG.test(String.fromCodePoint(s.codePointAt(k) as number));
}

/** Ende einer Kartenform ab Stelle i oder -1: 13-19 Ziffern | 4-4-4-(1..7) | 4-6-5, gleicher Trenner. */
function karteBis(s: string, i: number): number {
  let lauf = 0;
  while (istZiffer(s, i + lauf)) lauf++;
  if (lauf >= 13 && lauf <= 19 && randFrei(s, i + lauf)) return i + lauf;
  if (lauf === 4 && istTrenner(s, i + 4)) {
    const t = s[i + 4];
    if (
      ziffern(s, i + 5, 4) && istTrenner(s, i + 9) && s[i + 9] === t &&
      ziffern(s, i + 10, 4) && istTrenner(s, i + 14) && s[i + 14] === t
    ) {
      let n = 0;
      while (istZiffer(s, i + 15 + n)) n++;
      if (n >= 1 && n <= 7 && randFrei(s, i + 15 + n)) return i + 15 + n;
    }
    if (ziffern(s, i + 5, 6) && istTrenner(s, i + 11) && s[i + 11] === t && ziffern(s, i + 12, 5) && randFrei(s, i + 17)) {
      return i + 17;
    }
  }
  return -1;
}

function findeKarten(s: string): Spanne[] {
  const out: Spanne[] = [];
  let i = 0;
  while (i < s.length) {
    if (istZiffer(s, i) && !davorWortartig(s, i)) {
      const e = karteBis(s, i);
      if (e >= 0) {
        if (karteOk(s.slice(i, e))) out.push({ von: i, bis: e, art: 'karte' });
        i = e;
        continue;
      }
    }
    i++;
  }
  return out;
}

function steuerOk(s: string, f: string, start: number): boolean {
  const z = nurZiffern(s);
  if (z.length !== 11 || z[0] === '0') return false;
  let p = 10;
  for (let i = 0; i < 10; i++) {
    let t = (Number(z[i]) + p) % 10;
    if (t === 0) t = 10;
    p = (2 * t) % 11;
  }
  if ((11 - p) % 10 !== Number(z[10])) return false;
  // Kontextwort in den letzten 60 Zeichen vor der Zahl.
  return RE_STEUER_KONTEXT.test(f.slice(Math.max(0, start - 60), start));
}

function emailOk(s: string): boolean {
  const i = s.lastIndexOf('@');
  const lokal = s.slice(0, i);
  const dom = s.slice(i + 1);
  if (dom.startsWith('.') || dom.includes('..')) return false;
  if (RE_ROLLE.test(lokal) || RE_BEISPIEL.test(dom)) return false;
  if (['uuid', 'user', 'name', 'you', 'your', 'me', 'x', 'foo'].includes(lokal.toLowerCase())) return false;
  return !(lokal.endsWith('...') || RE_TESTKONTO.test(lokal) || dom.toLowerCase() === 'resend.dev');
}

function treffer(text: string, re: RegExp): Array<[number, number]> {
  return [...text.matchAll(re)].map((m) => [m.index as number, (m.index as number) + m[0].length]);
}

/** Schwaerzt Personendaten der gewaehlten Arten; nennt die Arten, nie die Werte. */
export function schwaerzePersonendaten(
  text: string,
  arten: readonly PersonendatenArt[],
): { text: string; arten: PersonendatenArt[] } {
  // Zwei Durchgaenge wie in geheimnis-filter.ts: unsichtbare Zeichen verstecken auch eine IBAN.
  const roh = schwaerzeSichtbar(String(text ?? ''), arten);
  const klar = klartext(roh.text);
  if (klar === roh.text) return roh;
  const zweite = schwaerzeSichtbar(klar, arten);
  return zweite.arten.length === 0 ? roh : { text: zweite.text, arten: [...new Set([...roh.arten, ...zweite.arten])].sort() };
}

function schwaerzeSichtbar(
  s: string,
  arten: readonly PersonendatenArt[],
): { text: string; arten: PersonendatenArt[] } {
  const sp: Spanne[] = [];
  if (arten.includes('iban')) {
    for (const [von, bis] of treffer(s, RE_IBAN)) if (ibanOk(s.slice(von, bis))) sp.push({ von, bis, art: 'iban' });
  }
  if (arten.includes('karte')) sp.push(...findeKarten(s));
  if (arten.includes('steuer_id')) {
    for (const [von, bis] of treffer(s, RE_STEUER)) {
      if (steuerOk(s.slice(von, bis), s, von)) sp.push({ von, bis, art: 'steuer_id' });
    }
  }
  if (arten.includes('email')) {
    for (const [von, bis] of treffer(s, RE_EMAIL)) if (emailOk(s.slice(von, bis))) sp.push({ von, bis, art: 'email' });
  }
  if (sp.length === 0) return { text: s, arten: [] };
  sp.sort((a, b) => a.von - b.von);
  const gefunden = new Set<PersonendatenArt>();
  let raus = '';
  let pos = 0;
  for (let k = 0; k < sp.length; ) {
    const von = sp[k].von;
    let bis = sp[k].bis;
    for (; k < sp.length && sp[k].von < bis; k++) {
      gefunden.add(sp[k].art);
      if (sp[k].bis > bis) bis = sp[k].bis;
    }
    raus += s.slice(pos, von) + GESCHWAERZT;
    pos = bis;
  }
  raus += s.slice(pos);
  return { text: raus, arten: [...gefunden].sort() };
}

/** Schwaerzt alle Textfelder und String-Listen einer Lektion; andere Felder bleiben unveraendert. */
export function schwaerzePersonendatenFelder(
  felder: Record<string, unknown>,
  arten: readonly PersonendatenArt[],
): { felder: Record<string, unknown>; arten: PersonendatenArt[] } {
  const raus: Record<string, unknown> = { ...felder };
  const gefunden = new Set<PersonendatenArt>();
  for (const [k, v] of Object.entries(felder)) {
    if (typeof v === 'string') {
      const r = schwaerzePersonendaten(v, arten);
      raus[k] = r.text;
      r.arten.forEach((a) => gefunden.add(a));
    } else if (Array.isArray(v)) {
      raus[k] = v.map((x) => {
        if (typeof x !== 'string') return x;
        const r = schwaerzePersonendaten(x, arten);
        r.arten.forEach((a) => gefunden.add(a));
        return r.text;
      });
    }
  }
  return { felder: raus, arten: [...gefunden].sort() };
}
