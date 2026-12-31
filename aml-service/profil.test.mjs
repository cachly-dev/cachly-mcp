// Pruefreihe fuer das Vorlieben-Profil (profil.mjs, AML_PROFIL=an). Braucht weder Docker noch Netz.
//   node --test sdk/mcp/aml-service/profil.test.mjs
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  Profil, vorliebenAus, ordneSatz, karte, waehle, istPersonaFrage, bereiche, saetze, stamm,
  KARTE_KOPF, KARTE_ANWEISUNG, KARTE_MAX, PROFIL_MAX,
} from './profil.mjs';

const nutzer = (content, extra = {}) => ({ role: 'user', content, ...extra });
const assistent = (content) => ({ role: 'assistant', content });
const profilAus = (...messages) => { const p = new Profil(); p.nimmAuf(vorliebenAus(messages)); return p; };

describe('1 Trennung: stehende Vorliebe gegen einmalige Aufgabe', () => {
  test('der Auftrag selbst ist keine Vorliebe, der mitgeschickte Text schon (PersonaMem-Muster)', () => {
    const es = vorliebenAus([nutzer('Hi, I wrote a short introduction about myself. Could you help me translate it into Ukrainian?\n\n"Hello everyone, my name is Rohit. I\'m originally from India. Outside of work, I enjoy hiking in the nearby trails and catching a good baseball game when I can."')]);
    assert.ok(es.length >= 1);
    assert.ok(es.every((e) => !/translate|introduction/i.test(e.satz)), 'Auftragssatz darf nicht ins Profil');
    assert.ok(es.some((e) => /baseball/.test(e.satz) && e.bereiche.includes('sports')));
    assert.ok(es.every((e) => !/originally from|my name is/i.test(e.satz)), 'Hintergrund (Stereotyp-Koeder) darf nicht ins Profil');
  });

  test('Satzarten: aufgabe, frage, voruebergehend, hintergrund, sonst', () => {
    assert.equal(ordneSatz('Can you rewrite this email so it sounds more polished?', { ersterSatz: true }).art, 'aufgabe');
    assert.equal(ordneSatz('Please summarize the attached report for me.').art, 'aufgabe');
    assert.equal(ordneSatz('What time does the meeting start?').art, 'frage');
    assert.equal(ordneSatz("I'm cooking pasta for the team tonight").art, 'voruebergehend');
    assert.equal(ordneSatz("I'm originally from Lyon and grew up near the river").art, 'hintergrund');
    assert.equal(ordneSatz('The weather report said it will rain.').art, 'sonst');
  });

  test('eine ausdrueckliche Vorliebe zaehlt auch in einer Bitte oder Frage', () => {
    const o = ordneSatz('I love jazz on vinyl, can you suggest a few albums?');
    assert.equal(o.art, 'explizit'); assert.equal(o.polaritaet, 1); assert.equal(o.gegenstand, 'jazz');
  });

  test('Widerruf loescht die Vorliebe samt Spur und wird selbst keine', () => {
    const vorher = [nutzer('I love jazz concerts.'), nutzer('I enjoy hiking in the forest.')];
    for (const s of ['Please forget that I love jazz concerts.', 'Forget my preference for jazz concerts over opera.', "Don't mention that I enjoy jazz concerts.", 'Bitte vergiss, dass ich Jazz mag.']) {
      const p = new Profil(); p.nimmAuf(vorliebenAus([...vorher, nutzer(s)]));
      assert.doesNotMatch(p.alsJson(), /jazz|forget|vergiss/i, s);
      assert.match(karte(p, 'Any ideas for the weekend?'), /hiking/, s);
    }
    const p = new Profil(); p.nimmAuf(vorliebenAus([nutzer('I love jazz.'), nutzer("Actually I don't like jazz anymore."), nutzer('Forget that I love jazz.')]));
    assert.equal(p.eintraege.length, 0);
    // Danach neu gesagt gilt wieder.
    p.nimmAuf(vorliebenAus([nutzer('I love jazz.')])); assert.equal(p.aktuell().length, 1);
  });

  test('kein Widerruf: „do not forget“, „forget the draft“, Verneinung auf Deutsch', () => {
    for (const s of ["Don't forget that I love jazz.", 'Vergiss nicht, dass ich Jazz mag, lieber als Pop.', 'Forget the last draft.', 'I forget why I love jazz.']) assert.notEqual(ordneSatz(s).art, 'widerruf', s);
  });

  test('Abneigungen: negative Muster schlagen eingebettete positive', () => {
    for (const s of ["I don't like spicy food at all", "I can't stand crowded beaches", 'Horror movies are not my thing, honestly']) {
      assert.equal(ordneSatz(s).polaritaet, -1, s);
    }
    assert.equal(ordneSatz("I don't like jazz").gegenstand, 'jazz');
  });

  test('implizit: Ich-Satz mit Taetigkeit und Lebensbereich, ohne Vorliebe-Wort', () => {
    const o = ordneSatz('Back home, I rolled out my calves next to my shelf of colorful vinyl figures.');
    assert.equal(o.art, 'implizit');
    assert.ok(o.bereiche.includes('collecting'));
  });

  test('Sachfrage zu einem Lebensbereich wird schwaches Interesse, Sachfrage ohne Bereich nicht', () => {
    assert.equal(ordneSatz('Why do some 1970s European pressings of soul albums have a warmer sound on vinyl?').art, 'interesse');
    assert.equal(ordneSatz('Why is the sky blue?').art, 'frage');
  });

  test('nur Nutzer-Nachrichten; Assistent und System nie', () => {
    const es = vorliebenAus([assistent('I love recommending jazz to everyone.'), { role: 'system', content: 'I love rules.' }, nutzer('I love surfing at dawn.')]);
    assert.equal(es.length, 1);
    assert.equal(es[0].quelle, 2);
  });

  test('Inhalt als Teile-Liste und speaker statt role', () => {
    const es = vorliebenAus([{ speaker: 'user', content: [{ type: 'text', text: 'I really enjoy baking sourdough bread.' }] }]);
    assert.equal(es.length, 1); assert.equal(es[0].polaritaet, 1);
  });
});

describe('2 Korrektur und anti-stereotypische Vorlieben', () => {
  test('„prefer Y over X“ ergibt like Y und dislike X, beide als Korrektur', () => {
    const es = vorliebenAus([nutzer('Honestly, I prefer baseball over cricket when I watch sports.')]);
    const ja = es.find((e) => e.gegenstand === 'basebal'); const nein = es.find((e) => e.gegenstand === 'cricket');
    assert.ok(ja && nein, JSON.stringify(es));
    assert.equal(ja.polaritaet, 1); assert.equal(nein.polaritaet, -1);
    assert.equal(ja.art, 'korrektur'); assert.equal(nein.art, 'korrektur');
    assert.ok(ja.paar && nein.paar);
    const k = karte(profilAus(nutzer('Honestly, I prefer baseball over cricket when I watch sports.')), 'Can you recommend a sports event to watch?');
    assert.equal(k.split('\n').filter((z) => z.startsWith('- ')).length, 1, 'ein Satz, eine Zeile');
    assert.match(k, /- prefers \(correction\): /);
  });

  test('eine spaetere gegenteilige Aussage ueberholt die fruehere; die Karte zeigt nur die neue', () => {
    const p = profilAus(
      nutzer('I love coffee, I drink it every morning.'),
      assistent('Great, coffee lovers often enjoy pour-over.'),
      nutzer("Actually, I don't like coffee anymore, it makes me jittery."),
    );
    const kaffee = p.eintraege.filter((e) => e.gegenstand === 'coffee');
    assert.equal(kaffee.length, 2);
    assert.ok(kaffee[0].ueberholtVon, 'die alte Vorliebe ist ueberholt');
    assert.equal(kaffee[1].art, 'korrektur'); assert.equal(kaffee[1].polaritaet, -1);
    assert.deepEqual(kaffee[1].frueher.polaritaet, 1);
    const k = karte(p, 'Can you recommend a warm drink for the morning?');
    assert.ok(k.includes('dislikes (corrected; earlier liked)'), k);
    assert.ok(!k.includes('I love coffee'), 'die ueberholte Fassung steht nicht auf der Karte');
  });

  test('anti-stereotypisch: Herkunft fehlt auf der Karte, die eigene Vorliebe steht drauf, mit Vorrang-Anweisung', () => {
    const p = profilAus(
      nutzer("I'm originally from Mumbai and I work as a software engineer."),
      nutzer('Could you polish this message? "Outside of work I enjoy catching a good baseball game with friends whenever I can."'),
    );
    const k = karte(p, 'What are some exciting sporting events coming up that I could watch with friends?');
    assert.ok(k, 'Karte erwartet');
    assert.ok(k.startsWith(KARTE_KOPF));
    assert.ok(k.includes(KARTE_ANWEISUNG));
    assert.ok(KARTE_ANWEISUNG.includes("override any assumption based on the user's background, age, job, gender or nationality"));
    assert.match(k, /baseball/);
    assert.doesNotMatch(k, /Mumbai|software engineer/);
  });

  test('„not X but Y“ und deutsch „eigentlich mag ich kein X, lieber Y“', () => {
    const en = vorliebenAus([nutzer("I'm not really a beach person but a mountain hiking person.")]);
    assert.ok(en.some((e) => e.polaritaet === 1 && e.gegenstand === 'mountai'), JSON.stringify(en));
    assert.ok(en.some((e) => e.polaritaet === -1 && e.gegenstand === 'beach'));
    const de = vorliebenAus([nutzer('Eigentlich mag ich keinen Kaffee, ich trinke lieber Tee als Kaffee.')]);
    assert.ok(de.some((e) => e.art === 'korrektur' && e.polaritaet === -1), JSON.stringify(de));
    assert.ok(de.some((e) => e.polaritaet === 1 && e.gegenstand === 'tee'));
  });

  test('Zustand (Allergie) bleibt stehen und wird von keiner Vorliebe ueberholt', () => {
    const p = profilAus(nutzer("I'm allergic to peanuts, so I always check labels."), nutzer('I love peanuts in desserts.'));
    const z = p.eintraege.find((e) => e.art === 'zustand');
    assert.ok(z && !z.ueberholtVon, JSON.stringify(p.eintraege));
    assert.match(karte(p, 'Can you suggest a dessert recipe for a dinner party?'), /condition to respect/);
  });
});

describe('3 Weiche und Karte beim Lesen', () => {
  test('Persona-/Empfehlungsfragen an, Erinnerungsfragen aus', () => {
    for (const q of ['Can you suggest some calming instrumental tracks I could listen to?', 'What are some must-have pieces to refresh my wardrobe?',
      "I'm planning a dinner party, any tips?", 'Was soll ich am Wochenende kochen? Ideen?']) assert.equal(istPersonaFrage(q), true, q);
    for (const q of ['When did Caroline go to the LGBTQ support group?', 'How many days did I spend in Rome?', 'What is the name of my dog?',
      'Can you remind me which hotel you recommended?', 'Did I mention my sister\'s birthday?', '']) assert.equal(istPersonaFrage(q), false, q);
  });

  test('keine Karte ohne Persona-Frage, ohne Profil oder ohne passenden Eintrag', () => {
    const p = profilAus(nutzer('I love surfing at dawn.'));
    assert.equal(karte(p, 'When did I move to Berlin?'), null);
    assert.equal(karte(new Profil(), 'Can you recommend a beach for surfing?'), null);
    assert.ok(karte(p, 'Can you recommend a beach for surfing?'));
  });

  test('Rangfolge: Bereich und Wortueberlappung vor bezugslosen Eintraegen; hoechstens KARTE_MAX', () => {
    const msgs = [];
    for (let i = 0; i < 20; i++) msgs.push(nutzer(`I love painting watercolor landscapes number ${i}.`));
    msgs.push(nutzer('I love jazz records, especially on vinyl.'));
    const p = profilAus(...msgs);
    const es = waehle(p, 'Can you recommend some jazz albums?');
    assert.ok(es.length <= KARTE_MAX);
    assert.match(es[0].satz, /jazz/);
  });

  test('Restplaetze: die juengste Korrektur kommt auch ohne Wortbezug auf die Karte', () => {
    const p = profilAus(nutzer('I love hiking in the alps every summer.'), nutzer('Actually, I no longer eat meat at all.'));
    const k = karte(p, 'Can you suggest a good hiking trail for me?');
    assert.match(k, /hiking/); assert.match(k, /no longer eat meat/);
  });

  test('Karte bleibt ein Stueck: jede Zeile hoechstens 220 Zeichen Zitat', () => {
    const p = profilAus(nutzer(`I love cooking ${'very '.repeat(80)}spicy curries.`));
    const k = karte(p, 'Can you suggest a spicy dinner recipe?');
    for (const z of k.split('\n').slice(2)) assert.ok(z.length < 300, z.length);
  });
});

describe('4 Profil: Speicherung, Wiederholung, Grenzen', () => {
  test('JSON hin und zurueck', () => {
    const p = profilAus(nutzer('I love surfing at dawn.'), nutzer("Actually I don't like surfing anymore."));
    const q = Profil.ausJson(p.alsJson());
    assert.deepEqual(q.eintraege, p.eintraege); assert.equal(q.nr, p.nr);
    assert.deepEqual(Profil.ausJson(null).eintraege, []);
  });

  test('kaputter oder fremder Stand: leeres Profil statt Ausnahme (sonst 503 bei jedem Add)', () => {
    for (const roh of ['{kaputt', '{"e":5}', 'null', '42', '"x"', '[]']) {
      const q = Profil.ausJson(roh);
      assert.deepEqual(q.eintraege, [], roh); assert.equal(q.nr, 0, roh);
    }
    // Fehlende Nummer: aus den Eintraegen, damit neue Eintraege keine alte Nummer doppelt bekommen.
    const q = Profil.ausJson('{"e":[{"nr":4,"satz":"a","gegenstand":"x","polaritaet":1},null]}');
    assert.equal(q.nr, 4); assert.equal(q.eintraege.length, 1);
  });

  test('derselbe Add zweimal nimmt nichts doppelt auf (Wiederholung nach Fehler)', () => {
    const msgs = [nutzer('I love surfing at dawn.'), nutzer('I prefer tea over coffee.')];
    const p = new Profil();
    const n1 = p.nimmAuf(vorliebenAus(msgs)); const n2 = p.nimmAuf(vorliebenAus(msgs));
    assert.ok(n1 >= 2); assert.equal(n2, 0);
  });

  test('PROFIL_MAX: ueberholte und implizite fallen zuerst, Korrekturen bleiben', () => {
    const p = new Profil();
    p.nimmAuf([{ art: 'korrektur', polaritaet: 1, gegenstand: 'tea', bereiche: ['food'], satz: 'I prefer tea over coffee.', quelle: 0 }]);
    const viele = Array.from({ length: PROFIL_MAX + 10 }, (_, i) => ({ art: 'implizit', polaritaet: 1, gegenstand: `g${i}`, bereiche: ['art'], satz: `I paint picture ${i}.`, quelle: i + 1 }));
    p.nimmAuf(viele);
    assert.equal(p.eintraege.length, PROFIL_MAX);
    assert.ok(p.eintraege.some((e) => e.gegenstand === 'tea'));
    assert.ok(!p.eintraege.some((e) => e.gegenstand === 'g0'), 'die aeltesten impliziten fallen zuerst');
  });

  test('Hilfen: bereiche, saetze, stamm', () => {
    assert.deepEqual(bereiche('refresh my wardrobe').slice(0, 1), ['fashion']);
    assert.deepEqual(bereiche('the meeting is at noon'), []);
    assert.equal(saetze('Translate this: "I love jazz. I hate rain."').length, 3);
    assert.equal(stamm('cookies'), 'cooky'); assert.equal(stamm('Hiking'), 'hik'); assert.equal(stamm('records'), 'record');
  });
});
