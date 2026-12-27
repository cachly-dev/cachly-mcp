/**
 * Korrektur-Waechter: erkennt im Prompt des Menschen eine Verhaltens-Korrektur
 * oder eine Dauerregel ("mach nie wieder X", "nutze immer Y statt Z", "you did
 * it again", "from now on never ...").
 *
 * ── Anlass (17.12.2026) ─────────────────────────────────────────────────────
 *
 * PR #1726 hat der KI beigebracht, eine Korrektur sofort als Regel zu speichern
 * (learn_from_attempts, Thema rule:..., Tag "rule"). Das haengt aber an einer
 * freiwilligen Handlung des Modells. Vergisst es den Aufruf, oder endet die
 * Sitzung vorher, ist die Regel weg. Der Mensch muss dieselbe Korrektur noch
 * einmal geben.
 *
 * Dieses Modul macht die Erkennung fest verdrahtet: reiner Text rein, Treffer
 * raus. Kein Netz, kein Modell, keine Platte. Der Hook blendet bei einem Treffer
 * einen Pflicht-Hinweis fuer genau diesen Zug ein (ambient-cli.ts), und PreCompact
 * sichert erkannte Regeln vor dem Verdichten (vor-compact.ts).
 *
 * ── Warum Saetze und Schutzbedingungen ──────────────────────────────────────
 *
 * Woerter wie "immer", "nie", "again", "always" stehen auch in ganz normalen
 * Entwicklerfragen ("Soll ich immer async/await nutzen?", "Never mind, it works",
 * "Warum startet der Server nie wieder?"). Ein Treffer braucht darum:
 *   1. ein Muster, das am SATZANFANG haengt (Befehlsform) oder an einer
 *      Anrede ("du hast schon wieder ...", "you did ... again"), und
 *   2. keine Frage ohne Anrede (eine Frage ueber ein System ist keine Regel).
 * Code-Bloecke, Inline-Code, Links und Zitatzeilen zaehlen nicht. Lange
 * Eingaben (eingefuegte Texte) werden nur an Anfang und Ende gelesen.
 *
 * Gemessen wird in src/__tests__/korrektur-waechter.test.ts: echte Korrektur-
 * saetze (DE/EN) feuern, 60 normale Entwicklerfragen nicht, 2000 Zeichen unter 1 ms.
 */

import { frageAusPrompt } from './prompt-herkunft.js';

export type KorrekturArt = 'verbot' | 'gebot' | 'vorwurf' | 'merken' | 'regel';

export interface KorrekturTreffer {
  art: KorrekturArt;
  /** Kennung des Musters (fuer Tests und Fehlersuche). */
  muster: string;
  /** Der Satz des Menschen, in dem das Muster steht (Originalschreibweise, gekuerzt). */
  satz: string;
}

/** Bis zu dieser Laenge wird ein Prompt ganz gelesen; darueber nur Anfang und Ende. */
export const MAX_ANALYSE_ZEICHEN = 1500;
const KOPF_ZEICHEN = 400;
const ENDE_ZEICHEN = 600;
/** Ein Satz ueber dieser Laenge ist eingefuegter Text, keine Korrektur. */
export const MAX_SATZ_ZEICHEN = 320;
/** So lang darf der Satz im Hinweis und in der Sicherung werden. */
export const SATZ_ANZEIGE_ZEICHEN = 160;

// ── Text vorbereiten ─────────────────────────────────────────────────────────

/** Klein, ohne Umlaute und Akzente (ae, oe, ue, ss), gerade Apostrophe. */
export function falte(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[\u2018\u2019\u00b4\u0060]/g, "'");
}

/** Nimmt weg, was der Mensch nicht selbst als Satz geschrieben hat. */
function bereinige(text: string): string {
  return frageAusPrompt(text)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^[ \t]*>.*$/gm, ' ');
}

function fenster(t: string): string {
  return t.length <= MAX_ANALYSE_ZEICHEN ? t : `${t.slice(0, KOPF_ZEICHEN)}\n${t.slice(-ENDE_ZEICHEN)}`;
}

interface Satz {
  /** Originalschreibweise. */
  roh: string;
  /** Gefaltet, ohne Aufzaehlungszeichen. */
  f: string;
  frage: boolean;
}

function saetzeAus(text: string): Satz[] {
  const raus: Satz[] = [];
  for (const teil of fenster(bereinige(text)).split(/\n+|(?<=[.!?])\s+/)) {
    const roh = teil.replace(/^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/, '').trim();
    if (roh.length < 4 || roh.length > MAX_SATZ_ZEICHEN) continue;
    raus.push({ roh, f: falte(roh), frage: /\?+["')\]]*$/.test(roh) });
  }
  return raus;
}

// ── Bausteine der Muster ─────────────────────────────────────────────────────

/** Fuellwoerter vor einer Anweisung ("bitte", "und", "ok", "please", "listen" ...). */
const F = '(?:(?:bitte|pls|please|ok|okay|und|also|aber|dann|jetzt|nun|hey|ey|so|na|mensch|verdammt|nochmal|sorry|wichtig|achtung|and|but|now|just|listen|look)\\b[,:;!\\s-]*)*';

/** Befehlsformen, die ein VERHALTEN verlangen (nicht: zeig, gib, erklaer, sag). */
const IMP =
  '(?:nutze|nutz|benutze|benutz|verwende|verwend|nimm|mach|mache|tu|tue|schreib|schreibe|lies|lese|pruef|pruefe|frag|frage|teste|test|starte|committe|pushe|ruf|rufe|achte|beachte|halte|halt|vergiss|ignoriere|ignorier|erfinde|erfind|rate|loesch|loesche|fass|fasse|lass|laesse|bleib|bleibe|antworte|antwort|arbeite|fuehre|speichere|speicher|sichere|dokumentiere|geh|gehe|denk|denke|vermeide|unterlasse|hoer|hoere|baue|bau|aendere|aender|ueberschreib|ueberschreibe|setze|setz|folge|befolge|respektiere|erwaehne|erwaehn|spekuliere|behaupte|stage|stagge|rebase|merge|force)';

/** Zwischenwoerter, die eine Befehlsform von "immer"/"nie" trennen duerfen (geschlossene Menge, sonst "Mach den Button immer sichtbar"). */
const ZWISCHEN = '(?:(?:bitte|das|es|dies|dann|erst|zuerst|zunaechst|vorher|danach|auch|mir|dir|doch|mal|gefaelligst|konsequent|strikt|unbedingt|wirklich|gern|gerne|eben|halt|ab|jetzt|fuer \\w+|mit \\w+|in \\w+)\\s+){0,2}';

/** Woerter, die zwischen Befehlsform und "nie wieder" stehen duerfen ("Mach das bitte nie wieder", "Mach so einen Fehler nie wieder"). */
const FUELL_OBJEKT = '(?:das|es|dies|dieses|bitte|sowas|so was|so etwas|so einen fehler|diesen fehler|den fehler|den quatsch|mir|dir|doch|mal|gefaelligst|endlich|aber)';

const HAEUFIG = '(?:immer|stets|grundsaetzlich|ausnahmslos|jedes ?mal|jedesmal|ohne ausnahme|in jedem fall)';
const NIE = '(?:nie|niemals|nimmer)';
const ZEIT_DE = '(?:ab jetzt|ab sofort|ab heute|ab nun|von nun an|von jetzt an|fortan|kuenftig|zukuenftig|in zukunft|ab diesem moment|ab dem naechsten mal|beim naechsten mal)';
const ZEIT_EN = '(?:from now on|going forward|from here on(?: out)?|moving forward|in (?:the )?future|henceforth|next time|for next time)';

/** Fuer englische Befehle nach "never" / "always": Grundformen, keine Verben der dritten Person. */
const VERB_EN =
  '(?:use|do|run|write|commit|push|delete|modify|edit|touch|add|create|make|guess|assume|invent|skip|call|change|merge|deploy|force|mock|rely|rewrite|remove|ignore|forget|answer|respond|reply|say|ask|apologi[sz]e|fabricate|hallucinate|lie|overwrite|revert|reset|drop|disable|bypass|hardcode|hard-code|rename|move|copy|paste|install|upgrade|downgrade|restart|start|stop|open|close|send|post|publish|release|cache|log|print|include|exclude|show|give|tell|let|treat|trust|read|stage|amend|rebase|squash|checkout|switch|work|code|build|test|try|take|put|set|leave|pick|choose|decide|proceed|continue|check|verify|prefer|keep|follow|explain|include|double-check|confirm|look|search|recall|save|store|document|review|stick|apply|act)';

// Anrede an den Assistenten und Modalwoerter (als Schutz, nicht als Muster).
const ANREDE_RE = /\b(?:du|dir|dich|dein|deine|deinen|deiner|deinem|deines|you|your|you're|youre|you've|youve|claude|assistant)\b/;
const MODAL_RE = /\b(?:darf|darfst|duerfen|soll|sollst|sollte|solltest|sollen|muss|musst|muessen|will|moechte|wuensche|erwarte|verlange|bestehe|must|should|shall|need to|needs to|have to|want|expect|require|wish)\b/;
const IMP_ANFANG_RE = new RegExp(`^${F}${IMP}\\b`);
const KURZ_MAX_WOERTER = 4;

interface Umfeld {
  /** Eine Frage ohne Anrede ist keine Anweisung. */
  frage: boolean;
  anrede: boolean;
  modal: boolean;
  befehl: boolean;
  kurz: boolean;
}

type Bedingung = 'frei' | 'richtung' | 'befehl' | 'anrede';

interface Muster {
  id: string;
  art: KorrekturArt;
  re: RegExp;
  /**
   * frei:     reicht allein (das Muster ist schon eindeutig).
   * richtung: braucht Befehlsform am Anfang, Modalwort oder einen sehr kurzen Satz (eine blosse Anrede "Du bist ..." reicht nicht).
   * befehl:   braucht die Befehlsform am Anfang.
   * anrede:   braucht eine Anrede an den Assistenten.
   */
  braucht: Bedingung;
  /** true: gilt auch, wenn der Satz eine Frage ist (Vorwurf als Frage: "Warum machst du das schon wieder falsch?"). */
  auchFrage?: boolean;
  /** true: 'richtung' zaehlt die Befehlsform am Anfang NICHT (der Satz kann ein Auftrag mit Nebensatz sein). */
  ohneBefehl?: boolean;
}

/** Ein Muster. `braucht` fehlt = 'frei'. */
const m = (id: string, art: KorrekturArt, src: string, braucht: Bedingung = 'frei', mehr: Pick<Muster, 'auchFrage' | 'ohneBefehl'> = {}): Muster =>
  ({ id, art, re: new RegExp(src), braucht, ...mehr });

// Du-Formen, an denen ein Vorwurf haengt ("du hast", "hast du", "machst du" ...).
const DU_TAT =
  '(?:du hast|hast du|du hattest|hattest du|du machst|machst du|du vergisst|vergisst du|du ignorierst|ignorierst du|du benutzt|benutzt du|du nutzt|nutzt du|du verwendest|verwendest du|du schreibst|schreibst du|du loeschst|loeschst du|du erfindest|erfindest du|du ratest|ratest du|du raetst|du fragst|fragst du|du laesst|laesst du|du tust|tust du|du baust|baust du|du aenderst|aenderst du|du fasst|fasst du|du wirfst|du fuehrst|fuehrst du|du startest|startest du|du pushst|pushst du|du commitest|commitest du)';
const WIEDER_DE = '(?:schon wieder|mal wieder|wieder mal|schon mal wieder|zum x-ten mal|zum wiederholten mal|zum (?:zehnten|hundertsten|dritten|vierten|fuenften) mal|immer wieder)';

const MUSTER: Muster[] = [
  // ── Deutsch: nie wieder / nie mehr ────────────────────────────────────────
  // Befehl + nur Fuellwoerter + nie wieder: "Mach das nie wieder". Mit anderem Wortgut dazwischen ("Schreibe Tests, die nie wieder flackern") ist es ein Auftrag.
  m('de-befehl-nie-wieder', 'verbot', `^${F}${IMP}\\b\\s+(?:${FUELL_OBJEKT}\\s+){0,3}(?:${NIE} wieder|nie ?mehr(?! als\\b))\\b`),
  m('de-nie-wieder', 'verbot', `\\b(?:${NIE} wieder|nie ?mehr(?! als\\b)|niemals mehr(?! als\\b))\\b`, 'richtung', { ohneBefehl: true }),
  m('de-nie-wieder-am-anfang', 'verbot', `^${F}(?:nie|niemals) (?:wieder|mehr(?! als\\b))\\b`),
  m('de-bitte-nicht-mehr', 'verbot', '\\bbitte (?:nicht (?:mehr(?! als\\b)|wieder|nochmal|noch mal|erneut)|nie\\b|niemals\\b|immer\\b|stets\\b)'),
  m('de-nicht-wieder', 'verbot', `\\b(?:nicht (?:schon )?(?:wieder|nochmal|noch mal|erneut))\\b`, 'befehl'),
  // ── Deutsch: Befehlsform + immer / nie ────────────────────────────────────
  m('de-befehl-immer', 'gebot', `^${F}${IMP}\\b\\s+${ZWISCHEN}${HAEUFIG}\\b`),
  m('de-befehl-nie', 'verbot', `^${F}${IMP}\\b\\s+${ZWISCHEN}${NIE}\\b`),
  m('de-immer-am-anfang', 'gebot', `^${F}(?:${HAEUFIG})\\b(?! (?:wenn|noch|mehr|weniger|wieder|besser|schneller|groesser|kleiner|oefter|haeufiger|als|dann|da|dort|so|mal|gleich|gerade|schon|nur noch|hin|her|und|dieselbe|derselbe|dasselbe|diese|dieser|dieses)\\b)`),
  m('de-nie-am-anfang', 'verbot', `^${F}(?:nie|niemals)\\b(?! (?:zuvor|vorher|mehr als|im leben|jemals|so|wieder|ein|eine|einer|einen|habe|hat|hatte|haben|war|ist|gab|gibt|wurde)\\b)`),
  m('de-kannst-du-immer', 'gebot', `\\b(?:kannst|koenntest|wuerdest|willst|moechtest) du (?:bitte )?(?:(?:ab jetzt|ab sofort|kuenftig|in zukunft|zukuenftig) )?(?:${HAEUFIG}|${NIE})\\b`, 'frei', { auchFrage: true }),
  // ── Deutsch: ab jetzt / in Zukunft ────────────────────────────────────────
  m('de-ab-jetzt', 'gebot', `\\b${ZEIT_DE}\\b(?!\\s*(?:gibt|wird|werden|ist|sind|hat|haben|laeuft|funktioniert|geht|kommt|muessen|koennen|wurde|wurden))[,:\\s]+(?:\\w+ ){0,3}?(?:immer|stets|nie|niemals|bitte|zuerst|zunaechst|vorher|sollst|musst|darfst|solltest|du|dir|dich|${IMP})\\b`),
  // Nur harte Zeitpunkte: "Von nun an keine langen Gedankenstriche." Bei "in Zukunft nicht mehr noetig" waere es eine Feststellung.
  m('de-ab-jetzt-kein', 'verbot', '\\b(?:ab jetzt|ab sofort|ab heute|ab nun|von nun an|von jetzt an|fortan)\\b(?!\\s*(?:gibt|wird|werden|ist|sind|hat|haben|laeuft|funktioniert|geht|kommt|muessen|koennen|wurde|wurden))[,:\\s]+(?:\\w+ ){0,2}?(?:kein|keine|keinen|keinem|nicht mehr|nur|ohne)\\b'),
  m('de-bitte-ab-jetzt', 'gebot', `\\bbitte ${ZEIT_DE}\\b`),
  // ── Deutsch: Vorwurf ──────────────────────────────────────────────────────
  m('de-schon-wieder-du', 'vorwurf', `(?=.*\\b${WIEDER_DE}\\b)(?=.*\\b${DU_TAT}\\b)`, 'frei', { auchFrage: true }),
  m('de-du-hast-vergessen', 'vorwurf', '\\bdu hast\\b(?:\\s+\\S+){0,8}?\\s+(?:vergessen|ignoriert|erfunden|geraten|uebersehen|uebergangen|missachtet|ueberschrieben|geloescht|falsch (?:gemacht|gelesen|verstanden))\\b'),
  m('de-ich-habe-dir-gesagt', 'vorwurf', '\\b(?:ich (?:habe|hab|hatte) (?:dir|es dir|das dir) (?:\\w+ ){0,3}?(?:gesagt|erklaert|geschrieben|verboten|befohlen)|ich sagte (?:dir )?(?:doch|schon|bereits|nicht)|hab(?:e)? ich (?:dir )?(?:nicht|doch) (?:schon |bereits |etwa )?(?:gesagt|erklaert)|(?:das|es) habe ich dir (?:\\w+ )?(?:schon|doch|bereits|mehrfach|oft)|wie oft (?:muss|soll) ich (?:dir )?(?:das|es|noch|dir))\\b', 'frei', { auchFrage: true }),
  m('de-du-sollst', 'verbot', `^${F}du (?:sollst|musst|darfst|solltest|musstest) (?:nie|niemals|nicht|immer|stets|kein|keine|keinen|nur|ohne)\\b`),
  m('de-hoer-auf', 'verbot', `^${F}hoer(?:e)? (?:bitte )?(?:endlich )?(?:damit )?auf\\b(?: damit)?(?: zu\\b| mit\\b|,)`),
  m('de-lass-das-sein', 'verbot', '\\blass (?:das|es|den quatsch|diesen quatsch|sowas|so was)(?: bitte| endlich)? (?:sein|bleiben)\\b'),
  // ── Deutsch: merken / Regel ───────────────────────────────────────────────
  m('de-merk-dir', 'merken', '\\b(?:merk|merke) (?:dir|es dir|dir bitte|bitte dir)\\b|\\bpraeg(?:e)? dir (?:das )?ein\\b|\\bschreib dir (?:das )?hinter die ohren\\b'),
  m('de-regel-satzanfang', 'regel', '^(?:die |eine |meine )?(?:neue |wichtige |feste |eiserne |goldene |dauerhafte |stehende )?regel(?: fuer dich)?\\s*[:!]'),
  m('de-feste-regel', 'regel', '\\b(?:ab sofort |ab jetzt )?(?:ist|gilt|als|eine|diese|das ist eine) (?:feste|eiserne|goldene|dauerhafte|stehende) regel\\b|\\bregel fuer (?:dich|immer|alle sitzungen|die zukunft)\\b'),
  m('de-ins-gedaechtnis', 'merken', '\\b(?:schreib|speichere|speicher|leg|lege|trag|trage) (?:das|dir das|es|diese regel|die regel)(?: bitte)? (?:in|im|ins|als) (?:dein |deinem |deine |das |dem )?(?:gedaechtnis|brain|regeln|regel|lektion)\\b|\\bals lektion (?:speichern|merken|ablegen)\\b|\\bmach (?:daraus|das) (?:eine|zur) regel\\b'),
  // ── Englisch: never / always / stop / don't ───────────────────────────────
  m('en-never-again', 'verbot', "\\bnever (?:ever )?again\\b|\\bnot ever again\\b", 'richtung'),
  m('en-never-verb', 'verbot', `^${F}(?:you (?:must|should|shall|will|can)\\s+)?never (?:ever )?${VERB_EN}\\b`),
  m('en-always-verb', 'gebot', `^${F}(?:you (?:must|should|shall|have to|need to|will)\\s+)?always ${VERB_EN}\\b`),
  m('en-make-sure-always', 'gebot', `^${F}(?:make sure|be sure|ensure)(?: that)?(?: you)?(?: to)? (?:always|never) ${VERB_EN}\\b`),
  m('en-dont-ever', 'verbot', "^" + F + "(?:don'?t|do not|dont) (?:you )?(?:ever|again|ever again)\\b"),
  m('en-dont-again', 'verbot', "^" + F + "(?:don'?t|do not|dont) (?:you )?(?:\\w+ ){1,5}?(?:again|anymore|any more|ever again)\\b"),
  m('en-stop-doing', 'verbot', `^${F}(?:stop|quit|cease) (?:(?:it|that)\\b|(?!to\\b)\\w+ing\\b)`),
  m('en-please-always', 'gebot', '\\bplease (?:always|never)\\b'),
  m('en-you-must-always', 'gebot', `^${F}you (?:must|should|shall|have to|need to) (?:always|never|not)\\b`),
  m('en-from-now-on', 'gebot', `\\b${ZEIT_EN}\\b[,:\\s]+(?:\\w+ ){0,2}?(?:always|never|don'?t|do not|you (?:must|should|will|need|have|are)|please|use|run|call|ask|check|write|make|stop|no more|avoid|prefer|keep|follow|answer|respond|reply|read|remember)\\b`),
  // ── Englisch: Vorwurf ─────────────────────────────────────────────────────
  m('en-you-again', 'vorwurf', "\\byou(?:'ve| have)? (?:did|done|made|used|forgot|forgotten|broke|broken|ignored|deleted|wrote|written|ran|changed|touched|pushed|committed|added|removed|guessed|assumed|invented|skipped|overwrote|overwritten|started|missed|repeated|reverted|reset|mocked|hardcoded)\\b(?:\\s+\\S+){0,8}?\\s+again\\b", 'frei', { auchFrage: true }),
  m('en-you-doing-again', 'vorwurf', "\\byou(?:'re| are) (?:doing|making|using|ignoring|writing|forgetting|repeating|guessing|inventing|deleting|touching)\\b(?:\\s+\\S+){0,6}?\\s+again\\b", 'frei', { auchFrage: true }),
  m('en-you-keep', 'vorwurf', `^${F}(?:(?:why|how come) (?:do|did) )?you (?:keep|kept|always|never|continue to)\\b(?! (?:need|have to|want|get|can|could|should|must)\\b)`, 'frei', { auchFrage: true }),
  m('en-i-told-you', 'vorwurf', "\\bi(?:'ve| have)? (?:already |just |clearly |explicitly |repeatedly )*(?:told|asked|said to|begged|warned|instructed) you (?:not to|never to|to stop|to always|to never|before|already|twice|\\d+ times|several times|multiple times|many times|again|so|(?:this|that|it|these|those)(?: \\w+){0,3}? (?:times|already|twice|before))\\b|\\bi (?:said|told you)(?: you)? (?:don'?t|never|not|stop|no)\\b|\\bhow many times (?:do|must|have|should|did)\\b|\\bhow often do i have to\\b|\\bwhat did i (?:just )?(?:say|tell you|ask)\\b", 'frei', { auchFrage: true }),
  m('en-nth-time', 'vorwurf', "\\b(?:second|third|fourth|fifth|sixth|umpteenth|\\d+(?:st|nd|rd|th)) time (?:you|now|i have to|that you)\\b", 'frei', { auchFrage: true }),
  // ── Englisch: merken / Regel ──────────────────────────────────────────────
  m('en-remember-rule', 'merken', "\\bremember (?:this|it|that) (?:rule|for (?:next time|the future|later|good|every session)|forever|permanently|always)\\b|\\bremember(?: this)?[:-]\\s*(?:never|always|do not|don'?t|no\\b)|\\bremember to (?:always|never)\\b|\\bsave this (?:as a )?rule\\b|\\bmake (?:this|that|it) a (?:permanent |standing |hard |strict )?rule\\b|\\badd (?:this|that|it) (?:as )?(?:a )?rule\\b|\\badd (?:this|that|it) to your (?:memory|rules)\\b|\\bstore (?:this|that|it) as a lesson\\b"),
  m('en-rule-satzanfang', 'regel', '^(?:the |a |my )?(?:new |important |standing |house |golden |hard |strict |permanent )?rule(?: for you)?\\s*[:!]'),
];

// ── Auswertung ───────────────────────────────────────────────────────────────

function umfeldVon(f: string, frage: boolean): Umfeld {
  const woerter = f.split(/\s+/).filter(Boolean).length;
  return {
    frage,
    anrede: ANREDE_RE.test(f),
    modal: MODAL_RE.test(f),
    befehl: IMP_ANFANG_RE.test(f),
    kurz: woerter <= KURZ_MAX_WOERTER,
  };
}

function erfuellt(m: Muster, u: Umfeld): boolean {
  if (u.frage && !m.auchFrage && !u.anrede) return false;
  switch (m.braucht) {
    case 'frei': return true;
    case 'befehl': return u.befehl;
    case 'anrede': return u.anrede;
    case 'richtung': return (u.befehl && !m.ohneBefehl) || u.modal || u.kurz;
  }
}

/** Auf Anzeige kuerzen und entschaerfen: keine spitzen Klammern, Backticks oder Zeilenumbrueche im Hinweis. */
export function satzFuerAnzeige(satz: string, laenge = SATZ_ANZEIGE_ZEICHEN): string {
  const t = satz.replace(/[<>`\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > laenge ? `${t.slice(0, laenge - 3)}...` : t;
}

/** Alle Korrektur-Saetze im Text, in der Reihenfolge des Textes, hoechstens `max`. Wirft nie. */
export function erkenneKorrekturen(text: string, max = 8): KorrekturTreffer[] {
  const raus: KorrekturTreffer[] = [];
  try {
    for (const s of saetzeAus(String(text ?? ''))) {
      const u = umfeldVon(s.f, s.frage);
      const m = MUSTER.find((x) => x.re.test(s.f) && erfuellt(x, u));
      if (m) {
        raus.push({ art: m.art, muster: m.id, satz: satzFuerAnzeige(s.roh) });
        if (raus.length >= max) break;
      }
    }
  } catch {
    // eine Erkennung darf nie einen Hook brechen
  }
  return raus;
}

// ── Vorgaben fuer den Merkzettel (27.12.2026) ─────────────────────────────────
//
// erkenneKorrekturen loest einen Pflicht-Hinweis aus und ist darum eng: im Zweifel nein. Der Merkzettel
// (merkzettel.ts) braucht mehr: "Deploys laufen bei uns immer ueber Argo", "Aendere nichts an src/auth, ohne zu
// fragen". Ein falscher Treffer kostet dort eine Zeile, kein Verhalten.
const GRENZE_RE = /\b(?:nie|niemals|immer|stets|nur|ausschliesslich|kein|keine[nmrs]?|nichts?|ohne|statt|never|always|only|no|not|don'?t|without|instead)\b/;
const FORM_RE = new RegExp(`\\b(?:bitte|please|bei uns|we|wir|${ZEIT_DE}|${ZEIT_EN})\\b|^(?:do not|don'?t)\\b`);
// "Deploys laufen immer ueber Argo", "Commit messages only in English", "Deploys always go through Argo".
const REGELSATZ_RE = /^(?:[\w-]+ ){1,4}?(?:laufen|gehen|kommen|werden|bleiben|liegen|heissen|go|run|stay|use|live)\b.*\b(?:immer|nur|nie|niemals|stets|always|only|never)\b|^(?:[\w-]+ ){1,3}(?:nur|only|immer|always|never|nie) \w+/;
// "Keep the diff small and only touch the parser", nicht "I only use Firefox".
const NUR_TUN_RE = new RegExp(`(?<!\\bi )\\b(?:always|never|only) ${VERB_EN}\\b`);
/** Ein Bericht ueber etwas Kaputtes ist keine Vorgabe: "Der Test schlaegt immer fehl", "das geht so nicht". */
const BERICHT_RE = /\b(?:fehl\w*|schlaegt|schlagen|haengt|abstuerz\w*|stuerzt|crash\w*|fails?|failing|failed|errors?|broken|kaputt|leer|empty|langsam|slow|timeout|flak\w*|funktioniert|klappt|geht|works?|working|passiert|happens|stimmt|noch (?:nicht|kein\w*)|not yet|still|liefert|returns?|gedauert|took)\b/;

/** Ist dieser Satz eine Vorgabe, an die sich die KI halten soll? Weiter gefasst als erkenneKorrektur. Wirft nie. */
export function istVorgabe(satz: string): boolean {
  if (satz.length < 8 || satz.length > MAX_SATZ_ZEICHEN || satz.trimEnd().endsWith('?')) return false;
  // "Planaenderung: nutze immer X": auch der Teil hinter dem Doppelpunkt zaehlt.
  const fassungen = [...new Set([satz, satz.replace(/^[^:]{3,60}:\s+/, '')])];
  const eng = fassungen.map((s) => erkenneKorrekturen(s, 1)[0]).find(Boolean);
  if (eng) return eng.art !== 'vorwurf';
  return fassungen.map(falte).some((f) => {
    const u = umfeldVon(f, false);
    return GRENZE_RE.test(f) && !BERICHT_RE.test(f) && (u.befehl || u.modal || FORM_RE.test(f) || REGELSATZ_RE.test(f) || NUR_TUN_RE.test(f));
  });
}

/** Der erste Treffer oder null. */
export function erkenneKorrektur(text: string): KorrekturTreffer | null {
  return erkenneKorrekturen(text, 1)[0] ?? null;
}

/** Die erste Zeile des Pflicht-Hinweises (englisch wie die anderen Hook-Hinweise; Teile werden von Tests geprueft). */
export const KORREKTUR_HINWEIS_KOPF =
  '\u26a0\ufe0f USER CORRECTION / RULE DETECTED: Call learn_from_attempts(severity="critical", tags=["rule"], ...) in THIS turn before finishing so future sessions never repeat this mistake.';

/**
 * Der Pflicht-Hinweis fuer genau diesen Zug: zwei Zeilen, oder '' wenn der Prompt
 * keine Korrektur und keine Regel enthaelt.
 */
export function korrekturHinweis(prompt: string): string {
  const t = erkenneKorrektur(prompt);
  if (!t) return '';
  return `${KORREKTUR_HINWEIS_KOPF}\nUse topic="rule:<keyword>", outcome="success" and put the rule itself in the first 100 characters of what_worked. Detected in the user's message: "${t.satz}"`;
}
