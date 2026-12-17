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
function falte(s: string): string {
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

const r = (src: string): RegExp => new RegExp(src);

// Du-Formen, an denen ein Vorwurf haengt ("du hast", "hast du", "machst du" ...).
const DU_TAT =
  '(?:du hast|hast du|du hattest|hattest du|du machst|machst du|du vergisst|vergisst du|du ignorierst|ignorierst du|du benutzt|benutzt du|du nutzt|nutzt du|du verwendest|verwendest du|du schreibst|schreibst du|du loeschst|loeschst du|du erfindest|erfindest du|du ratest|ratest du|du raetst|du fragst|fragst du|du laesst|laesst du|du tust|tust du|du baust|baust du|du aenderst|aenderst du|du fasst|fasst du|du wirfst|du fuehrst|fuehrst du|du startest|startest du|du pushst|pushst du|du commitest|commitest du)';
const WIEDER_DE = '(?:schon wieder|mal wieder|wieder mal|schon mal wieder|zum x-ten mal|zum wiederholten mal|zum (?:zehnten|hundertsten|dritten|vierten|fuenften) mal|immer wieder)';

const MUSTER: Muster[] = [
  // ── Deutsch: nie wieder / nie mehr ────────────────────────────────────────
  // Befehl + nur Fuellwoerter + nie wieder: "Mach das nie wieder". Mit anderem Wortgut dazwischen ("Schreibe Tests, die nie wieder flackern") ist es ein Auftrag.
  { id: 'de-befehl-nie-wieder', art: 'verbot', re: r(`^${F}${IMP}\\b\\s+(?:${FUELL_OBJEKT}\\s+){0,3}(?:${NIE} wieder|nie ?mehr(?! als\\b))\\b`), braucht: 'frei' },
  { id: 'de-nie-wieder', art: 'verbot', re: r(`\\b(?:${NIE} wieder|nie ?mehr(?! als\\b)|niemals mehr(?! als\\b))\\b`), braucht: 'richtung', ohneBefehl: true },
  { id: 'de-nie-wieder-am-anfang', art: 'verbot', re: r(`^${F}(?:nie|niemals) (?:wieder|mehr(?! als\\b))\\b`), braucht: 'frei' },
  { id: 'de-bitte-nicht-mehr', art: 'verbot', re: r('\\bbitte (?:nicht (?:mehr(?! als\\b)|wieder|nochmal|noch mal|erneut)|nie\\b|niemals\\b|immer\\b|stets\\b)'), braucht: 'frei' },
  { id: 'de-nicht-wieder', art: 'verbot', re: r(`\\b(?:nicht (?:schon )?(?:wieder|nochmal|noch mal|erneut))\\b`), braucht: 'befehl' },
  // ── Deutsch: Befehlsform + immer / nie ────────────────────────────────────
  { id: 'de-befehl-immer', art: 'gebot', re: r(`^${F}${IMP}\\b\\s+${ZWISCHEN}${HAEUFIG}\\b`), braucht: 'frei' },
  { id: 'de-befehl-nie', art: 'verbot', re: r(`^${F}${IMP}\\b\\s+${ZWISCHEN}${NIE}\\b`), braucht: 'frei' },
  { id: 'de-immer-am-anfang', art: 'gebot', re: r(`^${F}(?:${HAEUFIG})\\b(?! (?:wenn|noch|mehr|weniger|wieder|besser|schneller|groesser|kleiner|oefter|haeufiger|als|dann|da|dort|so|mal|gleich|gerade|schon|nur noch|hin|her|und|dieselbe|derselbe|dasselbe|diese|dieser|dieses)\\b)`), braucht: 'frei' },
  { id: 'de-nie-am-anfang', art: 'verbot', re: r(`^${F}(?:nie|niemals)\\b(?! (?:zuvor|vorher|mehr als|im leben|jemals|so|wieder|ein|eine|einer|einen|habe|hat|hatte|haben|war|ist|gab|gibt|wurde)\\b)`), braucht: 'frei' },
  { id: 'de-kannst-du-immer', art: 'gebot', re: r(`\\b(?:kannst|koenntest|wuerdest|willst|moechtest) du (?:bitte )?(?:(?:ab jetzt|ab sofort|kuenftig|in zukunft|zukuenftig) )?(?:${HAEUFIG}|${NIE})\\b`), braucht: 'frei', auchFrage: true },
  // ── Deutsch: ab jetzt / in Zukunft ────────────────────────────────────────
  {
    id: 'de-ab-jetzt',
    art: 'gebot',
    re: r(`\\b${ZEIT_DE}\\b(?!\\s*(?:gibt|wird|werden|ist|sind|hat|haben|laeuft|funktioniert|geht|kommt|muessen|koennen|wurde|wurden))[,:\\s]+(?:\\w+ ){0,3}?(?:immer|stets|nie|niemals|bitte|zuerst|zunaechst|vorher|sollst|musst|darfst|solltest|du|dir|dich|${IMP})\\b`),
    braucht: 'frei',
  },
  {
    // Nur harte Zeitpunkte: "Von nun an keine langen Gedankenstriche." Bei "in Zukunft nicht mehr noetig" waere es eine Feststellung.
    id: 'de-ab-jetzt-kein',
    art: 'verbot',
    re: r('\\b(?:ab jetzt|ab sofort|ab heute|ab nun|von nun an|von jetzt an|fortan)\\b(?!\\s*(?:gibt|wird|werden|ist|sind|hat|haben|laeuft|funktioniert|geht|kommt|muessen|koennen|wurde|wurden))[,:\\s]+(?:\\w+ ){0,2}?(?:kein|keine|keinen|keinem|nicht mehr|nur|ohne)\\b'),
    braucht: 'frei',
  },
  { id: 'de-bitte-ab-jetzt', art: 'gebot', re: r(`\\bbitte ${ZEIT_DE}\\b`), braucht: 'frei' },
  // ── Deutsch: Vorwurf ──────────────────────────────────────────────────────
  { id: 'de-schon-wieder-du', art: 'vorwurf', re: r(`(?=.*\\b${WIEDER_DE}\\b)(?=.*\\b${DU_TAT}\\b)`), braucht: 'frei', auchFrage: true },
  { id: 'de-du-hast-vergessen', art: 'vorwurf', re: r('\\bdu hast\\b(?:\\s+\\S+){0,8}?\\s+(?:vergessen|ignoriert|erfunden|geraten|uebersehen|uebergangen|missachtet|ueberschrieben|geloescht|falsch (?:gemacht|gelesen|verstanden))\\b'), braucht: 'frei' },
  { id: 'de-ich-habe-dir-gesagt', art: 'vorwurf', re: r('\\b(?:ich (?:habe|hab|hatte) (?:dir|es dir|das dir) (?:\\w+ ){0,3}?(?:gesagt|erklaert|geschrieben|verboten|befohlen)|ich sagte (?:dir )?(?:doch|schon|bereits|nicht)|hab(?:e)? ich (?:dir )?(?:nicht|doch) (?:schon |bereits |etwa )?(?:gesagt|erklaert)|(?:das|es) habe ich dir (?:\\w+ )?(?:schon|doch|bereits|mehrfach|oft)|wie oft (?:muss|soll) ich (?:dir )?(?:das|es|noch|dir))\\b'), braucht: 'frei', auchFrage: true },
  { id: 'de-du-sollst', art: 'verbot', re: r(`^${F}du (?:sollst|musst|darfst|solltest|musstest) (?:nie|niemals|nicht|immer|stets|kein|keine|keinen|nur|ohne)\\b`), braucht: 'frei' },
  { id: 'de-hoer-auf', art: 'verbot', re: r(`^${F}hoer(?:e)? (?:bitte )?(?:endlich )?(?:damit )?auf\\b(?: damit)?(?: zu\\b| mit\\b|,)`), braucht: 'frei' },
  { id: 'de-lass-das-sein', art: 'verbot', re: r('\\blass (?:das|es|den quatsch|diesen quatsch|sowas|so was)(?: bitte| endlich)? (?:sein|bleiben)\\b'), braucht: 'frei' },
  // ── Deutsch: merken / Regel ───────────────────────────────────────────────
  { id: 'de-merk-dir', art: 'merken', re: r('\\b(?:merk|merke) (?:dir|es dir|dir bitte|bitte dir)\\b|\\bpraeg(?:e)? dir (?:das )?ein\\b|\\bschreib dir (?:das )?hinter die ohren\\b'), braucht: 'frei' },
  { id: 'de-regel-satzanfang', art: 'regel', re: r('^(?:die |eine |meine )?(?:neue |wichtige |feste |eiserne |goldene |dauerhafte |stehende )?regel(?: fuer dich)?\\s*[:!]'), braucht: 'frei' },
  { id: 'de-feste-regel', art: 'regel', re: r('\\b(?:ab sofort |ab jetzt )?(?:ist|gilt|als|eine|diese|das ist eine) (?:feste|eiserne|goldene|dauerhafte|stehende) regel\\b|\\bregel fuer (?:dich|immer|alle sitzungen|die zukunft)\\b'), braucht: 'frei' },
  { id: 'de-ins-gedaechtnis', art: 'merken', re: r('\\b(?:schreib|speichere|speicher|leg|lege|trag|trage) (?:das|dir das|es|diese regel|die regel)(?: bitte)? (?:in|im|ins|als) (?:dein |deinem |deine |das |dem )?(?:gedaechtnis|brain|regeln|regel|lektion)\\b|\\bals lektion (?:speichern|merken|ablegen)\\b|\\bmach (?:daraus|das) (?:eine|zur) regel\\b'), braucht: 'frei' },

  // ── Englisch: never / always / stop / don't ───────────────────────────────
  { id: 'en-never-again', art: 'verbot', re: r("\\bnever (?:ever )?again\\b|\\bnot ever again\\b"), braucht: 'richtung' },
  { id: 'en-never-verb', art: 'verbot', re: r(`^${F}(?:you (?:must|should|shall|will|can)\\s+)?never (?:ever )?${VERB_EN}\\b`), braucht: 'frei' },
  { id: 'en-always-verb', art: 'gebot', re: r(`^${F}(?:you (?:must|should|shall|have to|need to|will)\\s+)?always ${VERB_EN}\\b`), braucht: 'frei' },
  { id: 'en-make-sure-always', art: 'gebot', re: r(`^${F}(?:make sure|be sure|ensure)(?: that)?(?: you)?(?: to)? (?:always|never) ${VERB_EN}\\b`), braucht: 'frei' },
  { id: 'en-dont-ever', art: 'verbot', re: r("^" + F + "(?:don'?t|do not|dont) (?:you )?(?:ever|again|ever again)\\b"), braucht: 'frei' },
  { id: 'en-dont-again', art: 'verbot', re: r("^" + F + "(?:don'?t|do not|dont) (?:you )?(?:\\w+ ){1,5}?(?:again|anymore|any more|ever again)\\b"), braucht: 'frei' },
  { id: 'en-stop-doing', art: 'verbot', re: r(`^${F}(?:stop|quit|cease) (?:(?:it|that)\\b|(?!to\\b)\\w+ing\\b)`), braucht: 'frei' },
  { id: 'en-please-always', art: 'gebot', re: r('\\bplease (?:always|never)\\b'), braucht: 'frei' },
  { id: 'en-you-must-always', art: 'gebot', re: r(`^${F}you (?:must|should|shall|have to|need to) (?:always|never|not)\\b`), braucht: 'frei' },
  { id: 'en-from-now-on', art: 'gebot', re: r(`\\b${ZEIT_EN}\\b[,:\\s]+(?:\\w+ ){0,2}?(?:always|never|don'?t|do not|you (?:must|should|will|need|have|are)|please|use|run|call|ask|check|write|make|stop|no more|avoid|prefer|keep|follow|answer|respond|reply|read|remember)\\b`), braucht: 'frei' },
  // ── Englisch: Vorwurf ─────────────────────────────────────────────────────
  { id: 'en-you-again', art: 'vorwurf', re: r("\\byou(?:'ve| have)? (?:did|done|made|used|forgot|forgotten|broke|broken|ignored|deleted|wrote|written|ran|changed|touched|pushed|committed|added|removed|guessed|assumed|invented|skipped|overwrote|overwritten|started|missed|repeated|reverted|reset|mocked|hardcoded)\\b(?:\\s+\\S+){0,8}?\\s+again\\b"), braucht: 'frei', auchFrage: true },
  { id: 'en-you-doing-again', art: 'vorwurf', re: r("\\byou(?:'re| are) (?:doing|making|using|ignoring|writing|forgetting|repeating|guessing|inventing|deleting|touching)\\b(?:\\s+\\S+){0,6}?\\s+again\\b"), braucht: 'frei', auchFrage: true },
  { id: 'en-you-keep', art: 'vorwurf', re: r(`^${F}(?:(?:why|how come) (?:do|did) )?you (?:keep|kept|always|never|continue to)\\b(?! (?:need|have to|want|get|can|could|should|must)\\b)`), braucht: 'frei', auchFrage: true },
  { id: 'en-i-told-you', art: 'vorwurf', re: r("\\bi(?:'ve| have)? (?:already |just |clearly |explicitly |repeatedly )*(?:told|asked|said to|begged|warned|instructed) you (?:not to|never to|to stop|to always|to never|before|already|twice|\\d+ times|several times|multiple times|many times|again|so|(?:this|that|it|these|those)(?: \\w+){0,3}? (?:times|already|twice|before))\\b|\\bi (?:said|told you)(?: you)? (?:don'?t|never|not|stop|no)\\b|\\bhow many times (?:do|must|have|should|did)\\b|\\bhow often do i have to\\b|\\bwhat did i (?:just )?(?:say|tell you|ask)\\b"), braucht: 'frei', auchFrage: true },
  { id: 'en-nth-time', art: 'vorwurf', re: r("\\b(?:second|third|fourth|fifth|sixth|umpteenth|\\d+(?:st|nd|rd|th)) time (?:you|now|i have to|that you)\\b"), braucht: 'frei', auchFrage: true },
  // ── Englisch: merken / Regel ──────────────────────────────────────────────
  { id: 'en-remember-rule', art: 'merken', re: r("\\bremember (?:this|it|that) (?:rule|for (?:next time|the future|later|good|every session)|forever|permanently|always)\\b|\\bremember(?: this)?[:-]\\s*(?:never|always|do not|don'?t|no\\b)|\\bremember to (?:always|never)\\b|\\bsave this (?:as a )?rule\\b|\\bmake (?:this|that|it) a (?:permanent |standing |hard |strict )?rule\\b|\\badd (?:this|that|it) (?:as )?(?:a )?rule\\b|\\badd (?:this|that|it) to your (?:memory|rules)\\b|\\bstore (?:this|that|it) as a lesson\\b"), braucht: 'frei' },
  { id: 'en-rule-satzanfang', art: 'regel', re: r('^(?:the |a |my )?(?:new |important |standing |house |golden |hard |strict |permanent )?rule(?: for you)?\\s*[:!]'), braucht: 'frei' },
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
