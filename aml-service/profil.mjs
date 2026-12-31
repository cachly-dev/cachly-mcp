// Stehende Vorlieben und Persona-Profil (opt-in: AML_PROFIL=an im Dienst, CACHLY_BENCH_PROFIL=an in der
// Messbruecke). Ohne Schalter wird dieses Modul nicht einmal geladen: jeder Lauf bleibt Byte fuer Byte der alte.
//
// Was es tut, ohne Sprachmodell und ohne Abhaengigkeit ausser JavaScript selbst:
//
//  1. TRENNUNG beim Schreiben. Jede NUTZER-Nachricht (Assistent, System, Werkzeug: nie) wird in Saetze
//     zerlegt. Der Auftrag selbst („Could you translate this…“, „Help me draft…“) ist eine EINMALIGE
//     AUFGABE und wird kein Profil-Eintrag. Ebenso Fragen, voruebergehende Zustaende („today“, „this
//     weekend“, „right now“) und Hintergrund („I'm originally from…“, „my name is…“): Letzterer ist genau
//     der Koeder, an dem ein Leser ins Stereotyp kippt. Was bleibt, sind stehende Vorlieben:
//       explizit   „I love…“, „I can't stand…“, „my go-to is…“
//       korrektur  „Actually I don't like X anymore, I prefer Y“, „X instead of Y“, „prefer Y over X“,
//                  „used to … but now …“, deutsch „eigentlich mag ich kein X, lieber Y“
//       implizit   Ich-Saetze mit Taetigkeit und Lebensbereich, auch MITTEN im Text, den der Nutzer zum
//                  Uebersetzen oder Glaetten mitschickt („… catching a good baseball game when I can“).
//                  PersonaMem-v2 versteckt fast alle Vorlieben genau so in einmaligen Aufgaben.
//  2. REVISION. Jeder Eintrag hat einen Gegenstand (erstes Inhaltswort, Stamm). Eine spaetere Aussage mit
//     gegenteiliger Polaritaet zum selben Gegenstand ueberholt die fruehere; die Karte zeigt dann nur die
//     neue, mit dem Vermerk, was vorher galt.
//     Ein Widerruf („Please forget that I love jazz“) loescht die passenden Eintraege und wird selbst keiner.
//  3. EINSPEISUNG beim Lesen, NUR bei Persona-/Empfehlungsfragen (ohne Weiche eingespeist wuerde auch jede Erinnerungsfrage eine Karte bekommen).
//     Die Karte nennt die passenden Vorlieben woertlich (Bereich + Wortueberlappung + Art), Korrekturen
//     zuerst, und sagt dem Leser ausdruecklich, dass sie Annahmen ueber Herkunft, Alter, Beruf oder
//     Nationalitaet schlagen: das ist der Fall anti_stereotypical_pref.
//
// Grenzen (ehrlich): Wortlisten statt Einbettung; eine Vorliebe ohne Bereichswort und ohne Ich-Taetigkeit
// bleibt unerkannt. Gemessen wird nur, ob die Karte den Beleg enthaelt (profil-messung.mjs), nicht die
// Antwortgenauigkeit eines Sprachmodells.

export const PROFIL_VERSION = 1;
/** So viele Eintraege traegt eine Karte hoechstens. */
export const KARTE_MAX = 8;
/** Zeichen je zitiertem Satz (die Karte soll ein Stueck bleiben, kein zweiter Verlauf). */
export const SATZ_MAX = 220;
/** Hoechstens so viele Eintraege je Nutzer; die aeltesten nicht-korrigierenden fallen zuerst. */
export const PROFIL_MAX = 400;

// ── Lebensbereiche (Wortstaemme; ein Wort trifft, wenn es mit dem Stamm beginnt) ─────────────────────
// Grundlage: cortex-rs/engine/src/prefs.rs DOMAINS, ergaenzt um Bereiche, die dort fehlen (Natur/Ehrenamt,
// Sammeln, Mannschaftssportarten). Allgemein gehalten, nicht aus Belegen gelernt.
export const BEREICHE = {
  food: ['food', 'cook', 'recipe', 'meal', 'dinner', 'lunch', 'breakfast', 'restaurant', 'cuisine', 'dish', 'bake', 'baking', 'snack', 'vegan', 'vegetarian', 'spicy', 'flavor', 'flavour', 'taste', 'kitchen', 'chef', 'coffee', 'tea', 'wine', 'beer', 'dessert', 'brunch', 'grill', 'bbq', 'sushi', 'pasta', 'curry', 'taco', 'enchilada', 'chocolate', 'cheese', 'drink', 'cocktail', 'chamomile', 'herbal', 'latte', 'espresso', 'matcha', 'beverage', 'smoothie', 'juice', 'caffeine'],
  travel: ['travel', 'trip', 'vacation', 'holiday', 'destination', 'flight', 'hotel', 'beach', 'seaside', 'coast', 'tour', 'abroad', 'itinerary', 'backpack', 'cruise', 'resort', 'sightsee', 'journey', 'getaway', 'road trip'],
  fashion: ['fashion', 'wardrobe', 'outfit', 'cloth', 'dress', 'shoe', 'sneaker', 'jacket', 'style', 'wear', 'designer', 'vintage', 'accessor', 'jewel', 'runway'],
  music: ['music', 'song', 'album', 'band', 'concert', 'vinyl', 'playlist', 'guitar', 'piano', 'sing', 'jazz', 'rock', 'hip-hop', 'classical', 'festival', 'artist', 'listen', 'opera', 'violin', 'drum'],
  entertainment: ['movie', 'film', 'series', 'show', 'episode', 'anime', 'netflix', 'binge', 'watch', 'tv', 'cinema', 'comic', 'documentar', 'streaming', 'podcast', 'theater', 'theatre', 'entertain', 'audiobook', 'audio'],
  books: ['book', 'novel', 'read', 'author', 'fiction', 'poetry', 'poem', 'library', 'literature', 'memoir', 'chapter'],
  sports: ['sport', 'surf', 'ski', 'football', 'soccer', 'basketball', 'baseball', 'cricket', 'hockey', 'rugby', 'tennis', 'golf', 'swim', 'cycling', 'bike', 'hike', 'hiking', 'climb', 'marathon', 'match', 'athlet', 'game day', 'playoff', 'league', 'formula 1', 'racing'],
  fitness: ['fitness', 'workout', 'exercise', 'gym', 'yoga', 'pilates', 'run', 'jog', 'stretch', 'training', 'cardio', 'strength'],
  health: ['health', 'meditat', 'mindful', 'sleep', 'stress', 'anxiety', 'therapy', 'wellness', 'calm', 'relax', 'diet', 'nutrition', 'doctor', 'symptom', 'allerg'],
  tech: ['tech', 'gadget', 'computer', 'laptop', 'phone', 'software', 'app', 'coding', 'program', 'device', 'gaming', 'console'],
  games: ['game', 'gaming', 'board game', 'puzzle', 'chess', 'video game', 'rpg', 'console'],
  art: ['art', 'paint', 'draw', 'sketch', 'museum', 'gallery', 'craft', 'photograph', 'sculpt', 'design', 'pottery', 'knit'],
  collecting: ['collect', 'figure', 'figurine', 'memorabilia', 'stamp', 'coin', 'antique', 'postcard', 'display', 'shelf'],
  nature: ['nature', 'wildlife', 'conservation', 'volunteer', 'charity', 'nonprofit', 'cause', 'environment', 'outdoor', 'forest', 'animal', 'bird', 'reserve', 'garden', 'plant'],
  shopping: ['shop', 'store', 'buy', 'purchase', 'marketplace', 'retailer', 'brand', 'deal'],
  home: ['home', 'decor', 'décor', 'furniture', 'interior', 'diy', 'apartment', 'house', 'renovat', 'living room', 'bedroom', 'cozy', 'clutter', 'declutter', 'minimalis'],
  pets: ['pet', 'dog', 'cat', 'puppy', 'kitten', 'breed'],
  work: ['career', 'job', 'office', 'colleague', 'boss', 'promotion', 'interview', 'salary', 'deadline'],
};

const kleine = (t) => String(t ?? '').toLowerCase().replace(/[’‘]/g, "'");
const woerter = (t) => kleine(t).split(/[^\p{L}\p{N}'-]+/u).filter(Boolean);

/** Lebensbereiche eines Texts, sortiert nach Trefferzahl; schon ein Stamm genuegt (`min` = 1). */
export function bereiche(text, min = 1) {
  const ws = woerter(text); const low = kleine(text);
  const aus = [];
  for (const [b, staemme] of Object.entries(BEREICHE)) {
    let n = 0;
    for (const s of staemme) {
      if (s.includes(' ')) { if (low.includes(s)) n++; continue; }
      if (s.length <= 3) { if (ws.some((w) => w === s || w === `${s}s`)) n++; continue; }
      if (ws.some((w) => w.startsWith(s))) n++;
    }
    if (n >= min) aus.push([b, n]);
  }
  return aus.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map((x) => x[0]);
}

// ── Satzarten ─────────────────────────────────────────────────────────────────────────────────────
const POSITIV = ['i love', 'i really love', 'i like', 'i really like', 'i enjoy', 'i really enjoy', 'i prefer', "i'd prefer", "i'd rather",
  'i would rather', "i'm into", 'i am into', "i'm really into", "i'm a big fan of", "i'm a huge fan of", "i'm a fan of", 'i am a fan of',
  'i adore', 'my favorite', 'my favourite', 'my go-to', "i'm passionate about", 'i am passionate about', "i'm obsessed with",
  "i've been getting into", "i've gotten into", "i'm drawn to", 'i tend to go for', 'nothing beats', 'i always go for', 'i lean toward',
  'ich mag', 'ich liebe', 'am liebsten', 'mein lieblings', 'ich bevorzuge'];
const NEGATIV = ['i hate', 'i dislike', "i don't like", 'i do not like', "i don't enjoy", "i don't really like", "i'm not really into",
  "i can't stand", 'i cannot stand', "i'm not a fan of", 'i am not a fan of', "i'm not into", 'i am not into', 'i avoid', "i've stopped",
  'i have stopped', 'i no longer', "i'm tired of", "i've gone off", "i've never liked", 'i never liked', 'not my thing', "isn't for me",
  "aren't for me", 'not for me', "i'm over", "i don't care for", "i'd rather not", "i've lost interest in",
  'ich mag kein', 'ich mag keine', 'ich hasse', 'nicht mehr', 'nichts fuer mich', 'nichts für mich'];
// Korrektur/Umschwung: macht aus einer Aussage eine Revision (Vorrang vor allem anderen).
const KORREKTUR = [/\bactually\b/, /\bto be honest\b/, /\bthese days\b/, /\bnowadays\b/, /\bno longer\b/, /\banymore\b/, /\bany more\b/,
  /\bused to\b.*\b(but|now)\b/, /\bchanged my mind\b/, /\bswitched (from|to|over)\b/, /\binstead of\b/, /\brather than\b/,
  /\bprefer\b.+\bover\b/, /\bnot\b[^,.]{1,40}\bbut\b/, /\bcontrary to\b/, /\bdespite\b/, /\beven though\b.*\b(i|i'm)\b/,
  /\beigentlich\b/, /\blieber\b/, /\bstattdessen\b/, /\bnicht mehr\b/, /\binzwischen\b/, /\bmittlerweile\b/];
// Taetigkeiten, die eine implizite Vorliebe tragen, wenn ein Ich-Satz sie mit einem Lebensbereich nennt.
const TAETIG = ['spend', 'spent', 'play', 'watch', 'cook', 'bake', 'collect', 'volunteer', 'hike', 'read', 'listen', 'visit', 'travel', 'practice',
  'practise', 'paint', 'grow', 'catch', 'attend', 'wear', 'drink', 'eat', 'brew', 'knit', 'sew', 'garden', 'ride', 'swim', 'run', 'train',
  'binge', 'stream', 'go ', 'went', 'make', 'made', 'prepar', 'experiment', 'explor', 'join', 'build', 'sketch', 'photograph', 'shop',
  'order', 'dance', 'sing', 'fish', 'camp', 'surf', 'climb'];
const GEWOHNHEIT = [/\bevery (weekend|morning|evening|night|day|week|summer|winter|sunday|saturday)\b/, /\bwhenever i\b/, /\bwhen i can\b/,
  /\bin my (free|spare) time\b/, /\boutside (of )?work\b/, /\bon weekends\b/, /\bmy (collection|shelf|stash) of\b/, /\bi('ve| have) been\b/,
  /\bi usually\b/, /\bi often\b/, /\bi always\b/, /\bi regularly\b/, /\bfor years\b/, /\bmy (weekly|daily|usual)\b/, /\bhobb(y|ies)\b/];
// Einmaliger Auftrag am Satzanfang: der Satz ist Aufgabe, kein Profil.
const AUFGABE = /^(hi|hey|hello|thanks|thank you|ok|okay|sure|great|perfect)\b|^(can|could|would|will) you\b|^(please|pls|kindly)\b|^(help me|i need (you|help|a|an|some)|i('d| would) like (you|help|a|an|to (get|have|know|ask))|i want you to|i'm looking for (a|an|some)? ?(way|help|advice|tips|suggestions))\b|^(translate|rewrite|rephrase|proofread|summari[sz]e|polish|refine|edit|draft|write|make|turn|convert|fix|improve|shorten|expand|format|check|review|correct|tidy|clean up|give me|list|explain|tell me|show me|create|generate|compose)\b|^(kannst du|koenntest du|könntest du|bitte|hilf mir|uebersetze|übersetze|schreib|formuliere)\b/;
// Voruebergehend: gilt nur fuer jetzt (Ausnahme: der Satz nennt ausdruecklich eine Vorliebe).
const VORUEBERGEHEND = /\b(today|tonight|tomorrow|this (morning|afternoon|evening|weekend|week|month)|right now|at the moment|currently stuck|for this (task|email|message|request|project)|just for now|next (week|month)|heute|morgen|gerade)\b/;
// Hintergrund (Herkunft, Alter, Beruf, Name): Ausloeser fuer Stereotype, keine Vorliebe.
const HINTERGRUND = /\b(my name is|i'm originally from|i am originally from|i was born in|i grew up in|i'm from|i am from|i'm \d+ (years|yrs)|i am \d+ (years|yrs)|years old|as an? (\w+ ){0,2}(engineer|developer|teacher|nurse|doctor|lawyer|ceo|manager|student|officer|historian|retiree|mother|father|parent)\b|i work as|my job is|ich komme aus|ich bin \d+ jahre)\b/;

// Stehende Einschraenkung: Erkrankung, Allergie, Therapie, Koerper (PersonaMem health_and_medical_conditions,
// therapy_background). Gilt dauerhaft, wird nie von einer Vorliebe ueberholt (eigener Gegenstand je Satz).
const ZUSTAND = /\b(i have (been diagnosed with|a history of|chronic|an? (allergy|intolerance|condition|injury|disorder))|i was diagnosed with|diagnosed with|i('m| am) allergic to|allergic to|i('m| am) (lactose|gluten)[- ]intolerant|i suffer from|i struggle with|i('ve| have) been struggling with|i live with|i('m| am) recovering from|i('ve| have) been (seeing|working with) a (therapist|counsel+or|psychologist)|my (therapist|counsel+or|psychiatrist|doctor|physio\w*) (said|says|suggested|recommended|told)|my (anxiety|depression|adhd|asthma|diabetes|migraines?|back pain|knee|insomnia|panic attacks|ptsd|ocd|allergy|allergies)|i('m| am) in therapy|i deal with)\b/;

const STOPP = new Set(['the', 'a', 'an', 'to', 'of', 'my', 'and', 'or', 'really', 'very', 'so', 'much', 'it', 'that', 'this', 'being', 'doing', 'having',
  'getting', 'with', 'for', 'in', 'on', 'at', 'all', 'kinds', 'kind', 'sort', 'things', 'stuff', 'lot', 'lots', 'some', 'any', 'more', 'most', 'just',
  'about', 'how', 'anymore', 'especially', 'lately', 'honestly', 'too', 'again', 'now', 'still', 'always', 'usually', 'actually', 'these', 'days',
  'those', 'them', 'go', 'going', 'have', 'had', 'be', 'good', 'great', 'nice', 'new', 'own', 'like', 'love', 'enjoy', 'prefer', 'when', 'can',
  'could', 'would', 'will', 'i', "i'm", "i've", 'me', 'we', 'our', 'you', 'your', 'is', 'are', 'was', 'were', 'been', 'do', "don't", 'not', 'no',
  'than', 'over', 'instead', 'rather', 'but', 'what', 'which', 'where', 'there', 'here', 'from', 'into', 'out', 'up', 'down', 'by', 'as', 'if',
  'also', 'even', 'though', 'every', 'one', 'ones', 'get', 'got', 'make', 'some', 'way', 'ways', 'time', 'times', 'something', 'anything',
  'ich', 'mag', 'kein', 'keine', 'lieber', 'eigentlich', 'nicht', 'mehr', 'und', 'oder', 'der', 'die', 'das', 'ein', 'eine']);

/** Grober Stamm fuer Gegenstand und Wortueberlappung (Plural, -ing, -ed). */
export function stamm(w) {
  let s = kleine(w).replace(/^'+|'+$/g, '');
  if (s.length > 5 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  return s.slice(0, 7);
}
const inhaltsWoerter = (t) => woerter(t).filter((w) => w.length > 2 && !STOPP.has(w) && !/^\d+$/.test(w));

/** Saetze eines Texts (auch Text in Anfuehrungszeichen, den der Nutzer zur Bearbeitung mitschickt). */
export function saetze(text) {
  return String(text ?? '')
    .replace(/[“”„"«»]/g, '\n')
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);
}

function findeMuster(low, liste) {
  let best = null;
  for (const p of liste) {
    const re = new RegExp(`(^|[^\\p{L}'])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}])`, 'u');
    const m = re.exec(low);
    if (m && (best === null || m.index < best.pos || (m.index === best.pos && p.length > best.len))) best = { pos: m.index, len: p.length + m[1].length, p };
  }
  return best;
}

// Widerruf: „Please forget that I love jazz“, „Forget my preference for black coffee“, „vergiss, dass ich …“. Muss vor allem anderen
// stehen: „I love“ darin ist ein Muster fuer eine Vorliebe, und die Karte zeigte bis zum 30.12.2026 genau das als „likes“.
// Verlangt danach „I“ oder „my“ („Forget the last draft“ ist kein Widerruf), „don't forget“ ist das Gegenteil.
const WIDERRUF = /^(?:(?:ok|okay|hey|hi|and|also|actually|now|just|please|can you|could you|bitte|kannst du|und|auch)[\s,]+)*(?:(?:forget|erase|delete|(?:don't|do not) (?:remember|mention)|stop (?:remembering|mentioning))\b(?=.*(?:^|[^\p{L}])(?:i|i'm|i've|my)(?=$|[^\p{L}]))|vergiss\b(?!\s+(?:nicht|nie))(?=.*(?:^|[^\p{L}])(?:ich|mein\p{L}*)(?=$|[^\p{L}])))(.*)$/u;
const WIDERRUF_FUELL = new Set(['forget', 'preference', 'preferences', 'fact', 'mentioned', 'told', 'said', 'remember', 'mention', 'please', 'favor', 'favors', 'dass', 'mein', 'meine'].map((w) => stamm(w)));

/** Gegenstand: erstes Inhaltswort hinter dem Muster (sonst des Satzes), als Stamm. */
function gegenstandAus(rest) {
  const w = inhaltsWoerter(rest.split(/[,:;(—–]/)[0]).find((x) => !['because', 'since', 'while', 'although', 'when'].includes(x));
  return w ? stamm(w) : null;
}

/**
 * Ein Satz -> {art, polaritaet, gegenstand, bereiche} oder {art: 'aufgabe'|'frage'|'voruebergehend'|'hintergrund'|'sonst'}.
 * `art` in STEHEND (explizit, korrektur, zustand, implizit, interesse) kommt ins Profil; alles andere nicht.
 * `paare` traegt bei „prefer Y over X“ / „Y instead of X“ / „not X but Y“ die Gegenseite (dislike X).
 */
export function ordneSatz(satz, { ersterSatz = false } = {}) {
  const low = kleine(satz).trim();
  const fort = WIDERRUF.exec(low);
  if (fort) return { art: 'widerruf', staemme: [...new Set(inhaltsWoerter(fort[1]).map(stamm))].filter((w) => !WIDERRUF_FUELL.has(w)) };
  const neg = findeMuster(low, NEGATIV);
  const pos = findeMuster(low, POSITIV);
  const korr = KORREKTUR.some((re) => re.test(low));
  const ausdruecklich = neg || pos;
  if (!ausdruecklich && ersterSatz && AUFGABE.test(low)) return { art: 'aufgabe' };
  if (!ausdruecklich && AUFGABE.test(low)) return { art: 'aufgabe' };
  // Sachfrage des Nutzers: keine Vorliebe, aber ein schwaches Signal, WORUEBER er fragt (PersonaMem versteckt
  // implizite Vorlieben oft genau so: „Why do 1970s European pressings sound warmer …?“). Nur mit Lebensbereich.
  if (!ausdruecklich && /\?\s*$/.test(low)) {
    const bs = bereiche(satz);
    const iw = inhaltsWoerter(low);
    const traeger = iw.find((w) => bereiche(w).length);
    return bs.length && traeger ? { art: 'interesse', polaritaet: 1, gegenstand: stamm(traeger), bereiche: bs } : { art: 'frage' };
  }
  if (!ausdruecklich && HINTERGRUND.test(low)) return { art: 'hintergrund' };
  if (!ausdruecklich && VORUEBERGEHEND.test(low)) return { art: 'voruebergehend' };
  const ich = /(^|[^\p{L}])(i|i'm|i've|i'd|my|me|ich|mein|meine|mir)(?=$|[^\p{L}'])/u.test(low);
  if (!ich) return { art: 'sonst' };
  const bs = bereiche(satz);
  // Stehende Einschraenkung (Gesundheit, Therapie): keine Vorliebe, gilt aber fuer jede Empfehlung.
  const z = ZUSTAND.exec(low);
  if (z && !ausdruecklich) {
    const g = gegenstandAus(low.slice(z.index + z[0].length)) ?? gegenstandAus(low);
    if (g) return { art: 'zustand', polaritaet: 1, gegenstand: g, bereiche: bs.includes('health') ? bs : ['health', ...bs] };
  }
  // Paarform zuerst: „prefer Y over X“, „Y instead of X“, „Y rather than X“, „not X but Y“, „lieber Y als X“.
  const paar = /\bprefer(?:s|red)?\s+(.+?)\s+(?:over|to)\s+(.+)$/.exec(low)
    ?? /\b(?:i'd rather|i would rather)\s+(.+?)\s+than\s+(.+)$/.exec(low)
    ?? /\b(?:go for|choose|pick|stick with|switched to)\s+(.+?)\s+(?:instead of|rather than|over)\s+(.+)$/.exec(low)
    ?? /\blieber\s+(.+?)\s+als\s+(.+)$/.exec(low);
  const nichtAber = /\bnot\s+(?:really\s+)?(?:a\s+)?(.{2,40}?)\s*,?\s+but\s+(.+)$/.exec(low);
  if (paar || nichtAber) {
    const [ja, nein] = paar ? [paar[1], paar[2]] : [nichtAber[2], nichtAber[1]];
    const gj = gegenstandAus(ja); const gn = gegenstandAus(nein);
    if (gj) return { art: 'korrektur', polaritaet: 1, gegenstand: gj, bereiche: bs, paare: gn && gn !== gj ? [{ polaritaet: -1, gegenstand: gn }] : [] };
  }
  if (ausdruecklich) {
    const m = neg && (!pos || neg.pos <= pos.pos || neg.len > pos.len) ? { ...neg, pol: -1 } : { ...pos, pol: 1 };
    const g = gegenstandAus(low.slice(m.pos + m.len)) ?? gegenstandAus(low);
    if (!g) return { art: 'sonst' };
    return { art: korr ? 'korrektur' : 'explizit', polaritaet: m.pol, gegenstand: g, bereiche: bs };
  }
  if (/\?\s*$/.test(low) || VORUEBERGEHEND.test(low) || HINTERGRUND.test(low)) return { art: 'sonst' };
  const taetig = TAETIG.some((t) => (t.endsWith(' ') ? low.includes(` ${t}`) : new RegExp(`(^|[^\\p{L}])${t}`, 'u').test(low)));
  const gewohnt = GEWOHNHEIT.some((re) => re.test(low));
  if (bs.length && (taetig || gewohnt)) {
    // Gegenstand: das erste Inhaltswort, das einen Bereich traegt (sonst das erste Inhaltswort ueberhaupt).
    const iw = inhaltsWoerter(low);
    const traeger = iw.find((w) => bereiche(w).length) ?? iw[0];
    if (!traeger) return { art: 'sonst' };
    return { art: korr ? 'korrektur' : 'implizit', polaritaet: 1, gegenstand: stamm(traeger), bereiche: bs };
  }
  return { art: 'sonst' };
}

/** Arten, die ins Profil kommen. `interesse` (Sachfrage zu einem Lebensbereich) ist die schwaechste. */
export const STEHEND = ['explizit', 'korrektur', 'zustand', 'implizit', 'interesse'];

const kuerze = (s) => (s.length > SATZ_MAX ? `${s.slice(0, SATZ_MAX - 1).trimEnd()}…` : s);

/** Inhalt einer Nachricht (Zeichenkette oder Teile [{type:'text', text}]). */
const inhaltVon = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((t) => (t && typeof t.text === 'string' ? t.text : '')).join('\n') : '');

/**
 * Stehende Vorlieben aus Nachrichten. Nur `role: user` (oder `speaker: user`). Rueckgabe in Textfolge:
 * [{art, polaritaet, gegenstand, bereiche, satz, quelle, zeit}]; `quelle` = Index der Nachricht.
 */
export function vorliebenAus(messages, { quelleBasis = 0 } = {}) {
  const aus = [];
  (messages ?? []).forEach((m, i) => {
    const rolle = kleine(m?.role ?? m?.speaker ?? '');
    if (rolle !== 'user') return;
    const zeit = m.timestamp ?? m.chat_time ?? null;
    saetze(inhaltVon(m.content)).forEach((s, j) => {
      const o = ordneSatz(s, { ersterSatz: j === 0 });
      if (o.art === 'widerruf') { if (o.staemme.length) aus.push({ art: 'widerruf', staemme: o.staemme, quelle: quelleBasis + i, zeit }); return; }
      if (!STEHEND.includes(o.art)) return;
      const satz = kuerze(s);
      // Paarform („Y over X“): zwei Eintraege aus einem Satz, beide mit `paar`, damit die Karte „prefers“ schreibt.
      const paar = (o.paare ?? []).length > 0 ? { paar: true } : {};
      aus.push({ art: o.art, polaritaet: o.polaritaet, gegenstand: o.gegenstand, bereiche: o.bereiche, satz, quelle: quelleBasis + i, zeit, ...paar });
      for (const p of o.paare ?? []) aus.push({ art: 'korrektur', polaritaet: p.polaritaet, gegenstand: p.gegenstand, bereiche: o.bereiche, satz, quelle: quelleBasis + i, zeit, gegenseite: true, paar: true });
    });
  });
  return aus;
}

/**
 * Profil eines Nutzers: Eintraege in Schreibfolge mit laufender Nummer `nr` und Revision. Rein im Speicher;
 * `alsJson`/`ausJson` fuer Valkey. Ein spaeterer Eintrag gegenteiliger Polaritaet zum selben Gegenstand
 * setzt `ueberholtVon` am frueheren und `frueher` (Polaritaet und Satz des Vorgaengers) am neuen.
 */
export class Profil {
  constructor(eintraege = [], nr = 0) { this.eintraege = eintraege; this.nr = nr; }
  /**
   * Ein kaputter gespeicherter Stand (abgeschnittener Schreibvorgang, Handarbeit, fremdes Format) liefert ein
   * leeres Profil statt einer Ausnahme: vorher scheiterte JEDER Add und jede Persona-Suche dieses Nutzers mit 503.
   */
  static ausJson(s) {
    if (!s) return new Profil();
    let o;
    try { o = JSON.parse(s); } catch { return new Profil(); }
    if (!o || typeof o !== 'object' || !Array.isArray(o.e)) return new Profil();
    const n = Number.isFinite(o.n) && o.n >= 0 ? o.n : o.e.reduce((m, e) => Math.max(m, Number(e?.nr) || 0), 0);
    return new Profil(o.e.filter((e) => e && typeof e === 'object'), n);
  }
  alsJson() { return JSON.stringify({ v: PROFIL_VERSION, n: this.nr, e: this.eintraege }); }

  /** Neue Eintraege aufnehmen (doppelte Saetze zum selben Gegenstand: nur der erste). Liefert die Zahl neuer. */
  nimmAuf(neu) {
    let n = 0;
    for (const e of neu) {
      if (e.art === 'widerruf') { this.vergiss(e.staemme); continue; }
      if (this.eintraege.some((x) => x.satz === e.satz && x.gegenstand === e.gegenstand && x.polaritaet === e.polaritaet)) continue;
      const eintrag = { ...e, nr: ++this.nr };
      for (const alt of this.eintraege) {
        if (alt.ueberholtVon || alt.gegenstand !== e.gegenstand || alt.art === 'zustand' || e.art === 'zustand') continue;
        if (alt.polaritaet !== e.polaritaet) { alt.ueberholtVon = eintrag.nr; eintrag.frueher = { polaritaet: alt.polaritaet, satz: alt.satz }; }
      }
      this.eintraege.push(eintrag); n++;
    }
    if (this.eintraege.length > PROFIL_MAX) {
      // Erst ueberholte, dann die aeltesten impliziten verwerfen; Korrekturen und explizite bleiben am laengsten.
      const rang = (e) => (e.ueberholtVon ? 0 : e.art === 'implizit' ? 1 : e.art === 'explizit' ? 2 : 3);
      const weg = [...this.eintraege].sort((a, b) => rang(a) - rang(b) || a.nr - b.nr).slice(0, this.eintraege.length - PROFIL_MAX);
      const wegNr = new Set(weg.map((e) => e.nr));
      this.eintraege = this.eintraege.filter((e) => !wegNr.has(e.nr));
    }
    return n;
  }

  /**
   * Widerruf: geloescht statt ueberholt, auch die Spur im Nachfolger. Gemeint ist ein Eintrag, dessen Gegenstand der Widerruf nennt oder der
   * mindestens zwei seiner Inhaltswoerter teilt (bei einem Widerruf mit nur einem Wort: dieses). Im Zweifel faellt einer zu viel weg.
   */
  vergiss(staemme) {
    const weg = new Set(staemme);
    const trifft = (satz) => new Set(inhaltsWoerter(satz).map(stamm).filter((w) => weg.has(w))).size >= Math.min(2, weg.size);
    this.eintraege = this.eintraege.filter((e) => !weg.has(e.gegenstand) && !trifft(e.satz));
    for (const e of this.eintraege) if (e.frueher && trifft(e.frueher.satz)) delete e.frueher;
  }

  /** Gueltige (nicht ueberholte) Eintraege. */
  aktuell() { return this.eintraege.filter((e) => !e.ueberholtVon); }
}

// ── Lesen: Weiche und Karte ───────────────────────────────────────────────────────────────────────
// Wie prefs.rs asks_for_recommendation, plus Ich-Fragen nach Passendem („… that I could watch“, „suit me“).
const PERSONA_PHRASEN = ['recommend', 'suggest', 'ideas', 'idea for', 'what should i', 'which should i', 'any tips', 'tips for', 'advice',
  'help me choose', 'help me pick', 'help me plan', 'help me find', 'help me decide', 'what are some', 'what kind of', 'options for',
  'where should i', 'could you propose', 'worth trying', 'must-have', 'plan a', 'planning', 'ways to', 'ways i', 'that i could', 'i could try',
  'i might enjoy', 'i might like', 'would i enjoy', 'would i like', 'suit me', 'suits me', 'for me to', 'fit my', 'match my', 'my taste',
  'something to', 'looking for', 'how can i', 'how should i', 'can you think of', 'good place', 'good way', 'best way',
  'empfiehl', 'empfehl', 'vorschlag', 'was soll ich', 'ideen', 'tipps', 'was passt zu mir'];
// Fragen nach Erinnertem, nicht nach Passendem: hier hilft eine Vorlieben-Karte nicht (LoCoMo, LongMemEval).
const ERINNERUNG = /^(when|how many|how much|how long|how often|what time|what date|what day|did i|did we|have i|was i|were we|who|which day|in which year|in what year|wann|wie viele|wie oft|wer)\b|\b(you (said|told|mentioned|recommended|suggested)|remind me|our (previous|last|earlier) (chat|conversation))\b/;

/** Ist die Frage eine Persona-/Empfehlungsfrage (dann zaehlen stehende Vorlieben)? */
export function istPersonaFrage(frage) {
  const low = kleine(frage).trim();
  if (!low || ERINNERUNG.test(low)) return false;
  return PERSONA_PHRASEN.some((p) => low.includes(p));
}

/** Restplaetze der Karte mit den staerksten Eintraegen ohne Bezug fuellen (Messung siehe Kopf von profil-messung.mjs). */
export const AUFFUELLEN = true;

const ART_GEWICHT = { korrektur: 1.5, explizit: 1.0, zustand: 1.0, implizit: 0.5, interesse: 0.25 };

/** Eintraege fuer eine Frage, beste zuerst: Bereich (2) + Wortueberlappung (1,5 je Stamm) + Art; nur mit Bezug. */
export function waehle(profil, frage, { max = KARTE_MAX, auffuellen = AUFFUELLEN } = {}) {
  const qb = new Set(bereiche(frage));
  const qs = new Set(inhaltsWoerter(frage).map(stamm));
  const bewertet = [];
  for (const e of profil.aktuell()) {
    const b = (e.bereiche ?? []).filter((x) => qb.has(x)).length;
    const w = new Set(inhaltsWoerter(e.satz).map(stamm).filter((s) => qs.has(s))).size;
    if (b === 0 && w === 0) continue;
    bewertet.push({ e, p: 2 * Math.min(b, 2) + 1.5 * Math.min(w, 3) + (ART_GEWICHT[e.art] ?? 0) });
  }
  bewertet.sort((x, y) => y.p - x.p || y.e.nr - x.e.nr);
  // Je Satz nur ein Eintrag (Paarform erzeugt zwei aus einem Satz).
  const gesehen = new Set(); const aus = [];
  for (const { e } of bewertet) { if (gesehen.has(e.satz)) continue; gesehen.add(e.satz); aus.push(e); if (aus.length >= max) break; }
  // Restplaetze: ohne Bezug zur Frage (Wortluecke) zuerst Korrekturen, dann Einschraenkungen (eine Allergie gilt
  // fuer jedes Rezept), dann ausdrueckliche Vorlieben; jeweils die juengsten zuerst.
  if (auffuellen && aus.length < max) {
    const vorrang = { korrektur: 3, zustand: 2, explizit: 1 };
    const rest = profil.aktuell().filter((e) => vorrang[e.art] && !gesehen.has(e.satz))
      .sort((a, b) => vorrang[b.art] - vorrang[a.art] || b.nr - a.nr);
    for (const e of rest) { if (aus.length >= max) break; gesehen.add(e.satz); aus.push(e); }
  }
  return aus;
}

export const KARTE_KOPF = '[Standing preferences of this user, quoted from the user\'s own messages]';
export const KARTE_ANWEISUNG = 'Fit the answer to THESE preferences and conditions. They come from what the user actually said or does, so they override any assumption based on the user\'s background, age, job, gender or nationality. A later correction replaces an earlier preference.';

/** Karte als Text, oder null (keine Persona-Frage, oder kein Eintrag mit Bezug zur Frage). */
export function karte(profil, frage, { max = KARTE_MAX, immer = false } = {}) {
  if (!immer && !istPersonaFrage(frage)) return null;
  const es = waehle(profil, frage, { max });
  if (!es.length) return null;
  const zeile = (e) => {
    const was = e.polaritaet < 0 ? 'dislikes' : 'likes';
    const art = e.art === 'korrektur' ? (e.frueher ? ` (corrected; earlier ${e.frueher.polaritaet < 0 ? 'disliked' : 'liked'})` : ' (correction)')
      : e.art === 'implizit' ? ' (shown by what they do)' : e.art === 'interesse' ? ' (asked about this)' : '';
    const verb = e.art === 'interesse' ? 'interested' : e.art === 'zustand' ? 'condition to respect' : e.paar ? 'prefers' : was;
    return `- ${verb}${art}: "${e.satz}"`;
  };
  return [KARTE_KOPF, KARTE_ANWEISUNG, ...es.map(zeile)].join('\n');
}
