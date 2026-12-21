// Pruefreihe fuer Zeitleiste (zeitleiste.mjs) und Mehrschritt-Suche (mehrschritt.mjs). Ohne Valkey, ohne Netz.
//   node --test sdk/mcp/aml-service/zeitleiste-mehrschritt.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fragtNachReihenfolge, fragtNachZeit, baueZeitleiste, besterSatz, satzWoerter, zeitleisteFuer, ohneMarke } from './zeitleiste.mjs';
import { fragtUeberSitzungen, zerlegeFrage, brueckenBegriffe, mischeListen, mehrschrittSuche, NEBEN_GEWICHT } from './mehrschritt.mjs';

const T = (j, m, t, h = 9, min = 0) => Date.UTC(j, m - 1, t, h, min);

// ── Zeitleiste ────────────────────────────────────────────────────────────────

test('Reihenfolge- und Zeitfragen werden erkannt, Bestellungen und Zwecke nicht', () => {
  assert.ok(fragtNachReihenfolge('Can you list the order in which I brought up my hobbies?'));
  assert.ok(fragtNachReihenfolge('Which came first, the trip or the move?'));
  assert.ok(!fragtNachReihenfolge('What did I order at the cafe?'));
  assert.ok(!fragtNachReihenfolge('I did it in order to save money'));
  assert.ok(fragtNachZeit('How many days passed between my visit to the zoo and the concert?'));
  assert.ok(fragtNachZeit('When did I buy the new bike?'));
  assert.ok(fragtNachZeit('What did I cook two weeks ago?'));
  assert.ok(!fragtNachZeit('What is my favourite colour?'));
  assert.equal(zeitleisteFuer('aus', 'In what order did I ...'), false);
  assert.equal(zeitleisteFuer('auto', 'In what order did I ...'), true);
  assert.equal(zeitleisteFuer('auto', 'What is my favourite colour?'), false);
  assert.equal(zeitleisteFuer('immer', 'What is my favourite colour?'), true);
});

test('besterSatz nimmt den Satz mit den meisten Fragewoertern, ohne Marke, gekuerzt', () => {
  const text = '[session of 3 May 2023] Original dialogue: I love tea. Yesterday I started a pottery class at the studio. It was fun.';
  assert.equal(ohneMarke(text).startsWith('I love tea.'), true);
  assert.equal(besterSatz(text, satzWoerter('When did I start the pottery class?')), 'Yesterday I started a pottery class at the studio.');
  assert.ok(besterSatz(text, satzWoerter('pottery'), 20).length <= 20);
});

test('baueZeitleiste: chronologisch, Sitzungsnummern je Tag, Abstand in Tagen, woertliche Saetze', () => {
  const eintraege = [
    { id: 'c', content: '[session of 20 May 2023] Original dialogue: Today I finally ran my first marathon.', zeitMs: T(2023, 5, 20) },
    { id: 'a', content: '[session of 1 May 2023] Original dialogue: I signed up for a marathon training plan.', zeitMs: T(2023, 5, 1, 8, 15) },
    { id: 'b', content: '[session of 1 May 2023] Original dialogue: Also bought new running shoes for the marathon.', zeitMs: T(2023, 5, 1, 18, 40) },
    { id: 'x', content: 'Original dialogue: undated marathon note.', zeitMs: 0 },
  ];
  const z = baueZeitleiste(eintraege, 'In what order did I prepare for the marathon?');
  const zeilen = z.split('\n');
  assert.match(zeilen[0], /^Timeline of the memories below, oldest first/);
  assert.equal(zeilen[1], 'S1 · 1 May 2023');
  assert.equal(zeilen[2], '  - 08:15 I signed up for a marathon training plan.');
  assert.equal(zeilen[3], '  - 18:40 Also bought new running shoes for the marathon.');
  assert.equal(zeilen[4], 'S2 · 20 May 2023 (+19 days)');
  assert.equal(zeilen[5], '  - 09:00 Today I finally ran my first marathon.');
  assert.equal(zeilen[6], '- (undated): undated marathon note.');
  // Jeder zitierte Satz steht woertlich in einem Treffer: nichts erfunden.
  for (const l of zeilen.filter((x) => x.startsWith('  - '))) {
    const satz = l.replace(/^ {2}- \d\d:\d\d /, '');
    assert.ok(eintraege.some((e) => e.content.includes(satz)), satz);
  }
});

test('baueZeitleiste: unter zwei datierten Eintraegen keine Zeitleiste', () => {
  assert.equal(baueZeitleiste([{ id: 'a', content: 'x', zeitMs: T(2023, 1, 1) }], 'order?'), null);
  assert.equal(baueZeitleiste([], 'order?'), null);
});

// ── Mehrschritt ───────────────────────────────────────────────────────────────

test('Mehr-Sitzungs-Fragen werden erkannt', () => {
  assert.ok(fragtUeberSitzungen('How many hours did I spend on painting and knitting in total?'));
  assert.ok(fragtUeberSitzungen('How many different museums did I visit?'));
  assert.ok(!fragtUeberSitzungen('What is the name of my dog?'));
});

test('zerlegeFrage: Konjunktionen mit Fragekopf, keine Teilung ohne Inhalt', () => {
  assert.deepEqual(zerlegeFrage('How many hours did I spend on painting and knitting in total?'),
    ['How many hours did I spend on painting', 'How many hours did I spend on knitting in total']);
  assert.deepEqual(zerlegeFrage('Did I visit the Louvre museum or the Prado museum first?'),
    ['Did I visit the Louvre museum', 'the Prado museum first']);
  assert.deepEqual(zerlegeFrage('What is the name of my dog?'), []);
});

test('brueckenBegriffe: Eigennamen und Zahlen aus Treffern, nicht aus der Frage', () => {
  const b = brueckenBegriffe('What gift did I buy for my sister?', [
    'Original dialogue: I bought a scarf for my sister Emma. Emma loved it.',
    'Original dialogue: Emma said the scarf cost 40 dollars. My sister lives in Lyon.',
  ]);
  assert.equal(b[0], 'Emma');
  assert.ok(b.includes('Lyon'));
  assert.ok(b.includes('40 dollars'));
  assert.ok(!b.map((x) => x.toLowerCase()).includes('sister'));
});

test('mischeListen: Hauptliste behaelt die Spitze, Nebenlisten fuellen auf', () => {
  const m = mischeListen([{ ids: ['a', 'b', 'c'], gewicht: 1 }, { ids: ['d', 'b'], gewicht: NEBEN_GEWICHT }], 4);
  assert.deepEqual(m, ['b', 'a', 'c', 'd']);
  assert.deepEqual(mischeListen([{ ids: ['a', 'b'] }], 1), ['a']);
});

test('mehrschrittSuche: parallel zerlegt, genau ein Brueckensprung, Teilfehler kosten nichts', async () => {
  const gefragt = [];
  const index = {
    painting: ['s1', 's2'], knitting: ['s7'], emma: ['s9'],
  };
  const suche = async (q) => {
    gefragt.push(q);
    if (q === 'kaputt') throw new Error('weg');
    const low = q.toLowerCase();
    const out = [];
    for (const [w, ids] of Object.entries(index)) if (low.includes(w)) out.push(...ids);
    return out;
  };
  const textVon = async (ids) => ids.map((id) => (id === 's1' ? 'Original dialogue: I painted with Emma for 3 hours.' : 'x'));
  const r = await mehrschrittSuche('How many hours did I spend on painting and knitting in total?', { suche, textVon, k: 10, modus: 'auto' });
  assert.ok(r.ids.includes('s7'), 'Teilfrage holt die zweite Sitzung');
  assert.ok(r.ids.includes('s9'), 'Bruecke holt Emmas Sitzung');
  assert.equal(r.ids[0], 's1');
  assert.equal(gefragt.length, 1 + 2 + 1, 'Frage + zwei Teilfragen + genau ein Sprung');
  assert.ok(r.bruecke.includes('Emma'));

  // Einzelfrage: keine Nebensuchen, gleiches Ergebnis wie vorher.
  gefragt.length = 0;
  const e = await mehrschrittSuche('What is the name of my painting teacher?', { suche, textVon, k: 10, modus: 'auto' });
  assert.deepEqual(e.ids, ['s1', 's2']);
  assert.equal(gefragt.length, 1);

  // modus aus: genau die alte Suche.
  gefragt.length = 0;
  const a = await mehrschrittSuche('How many hours painting and knitting in total?', { suche, k: 1, modus: 'aus' });
  assert.deepEqual(a.ids, ['s1']);
  assert.equal(gefragt.length, 1);

  // Hauptsuche faellt aus -> wirft wie bisher.
  await assert.rejects(() => mehrschrittSuche('kaputt', { suche, k: 3 }));
});
