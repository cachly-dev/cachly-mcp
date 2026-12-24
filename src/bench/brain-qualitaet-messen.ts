/**
 * Alltagsqualität des Brains, Ende zu Ende durch die echten Werkzeuge.
 *
 *   npm run bench:qualitaet            Tabelle
 *   npm run bench:qualitaet -- --json  Zahlen als JSON
 *   npm run bench:qualitaet -- --nur 1,5  nur einzelne Messungen
 *   npm run bench:qualitaet -- --einzeln  dazu jeder Fehlgriff der EINSTELLHÄLFTE
 *
 * Sechs Messungen: Schweigen bei Fremdfragen (großer und kleine Bestände),
 * ersetzte Lektionen, "No clear winner", Doppelungen beim Schreiben, Türsteher und
 * alles zusammen an qualitaet-blind.json, dessen Autor die Regeln nicht kannte.
 * NUR die sechste sagt etwas über Texte, die niemand beim Bauen gesehen hat.
 * Kein Netz: die Vektoren kommen aus bench/korpus über einen lokalen HTTP-Dienst,
 * der antwortet wie Ollama. Vorher/Nachher: dieselbe Datei und
 * die beiden qualitaet-*.json in einen Arbeitsbaum des alten Stands legen und dort starten.
 *
 * Die Fälle in qualitaet-faelle.json sind geteilt: gerader Listenplatz = daran
 * dürfen Regeln gebaut werden, ungerader = Prüfhälfte, nur zum Zählen.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';

const HIER = dirname(fileURLToPath(import.meta.url));
const lies = <T>(...p: string[]): T => JSON.parse(readFileSync(join(HIER, ...p), 'utf8')) as T;

type Lektion = Record<string, unknown> & { topic: string; what_worked: string };
const korpus = lies<{ lektionen: Lektion[]; fragen: Array<{ query: string; relevant: string[] }> }>('korpus', 'korpus.json');
const vektoren = lies<{ fragen: Record<string, string> }>('korpus', 'korpus-vektoren.json');
const faelle = lies<{
  fremdfragen: string[]; gift: string[]; harmlos: string[];
  dubletten: { paare: Array<{ art: 'gleich' | 'verschieden' | 'umschrieben'; ta: string; tb: string; a: string; b: string }> };
}>('qualitaet-faelle.json');

const PRAEFIX = 'cachly:lesson:best:';
const SCHWEIGT = 'No matches found';
const einzeln = process.argv.includes('--einzeln');
const json = process.argv.includes('--json');
/** --nur 1,5: einzelne Messungen (Nummern wie unten), für den schnellen Umlauf. */
const nurListe = process.argv.includes('--nur') ? process.argv[process.argv.indexOf('--nur') + 1].split(',') : null;
const dran = (n: number): boolean => !nurListe || nurListe.includes(String(n));
const haelfte = <T>(l: readonly T[], h: 0 | 1): T[] => l.filter((_, i) => i % 2 === h);

async function main(): Promise<void> {
  const { MockRedis } = await import('../__tests__/redis-mock.js');
  const { handleBrainTool } = await import('../handlers/brain.js');
  const { wortindexEntwerten } = await import('../search.js');
  const { baueBestand } = await import('./echter-korpus.js');
  const { pruefeFelder } = await import('../tuersteher.js');
  const api = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
  const ruf = async (r: unknown, werkzeug: string, args: Record<string, unknown>): Promise<string> =>
    String(await handleBrainTool(werkzeug, { instance_id: 'bench', ...args }, async () => r as Redis, api));
  const frage = (r: unknown, query: string) => ruf(r, 'smart_recall', { query });

  const nurText = async (lektionen: readonly Lektion[]) => {
    const r = new MockRedis();
    for (const l of lektionen) await r.set(PRAEFIX + l.topic, JSON.stringify(l));
    wortindexEntwerten();
    return r;
  };
  const aus: Record<string, unknown> = {};

  // ── 1. Schweigen ───────────────────────────────────────────────────────────
  if (dran(1)) {
    const r = await nurText(korpus.lektionen);
    const stumm = async (fragen: readonly string[]) => {
      let n = 0;
      for (const f of fragen) {
        if ((await frage(r, f)).includes(SCHWEIGT)) n++;
        else if (einzeln && fragen !== pruef) console.error('  nicht geschwiegen:', f);
      }
      return n;
    };
    const pruef = haelfte(faelle.fremdfragen, 1);
    const ein = haelfte(faelle.fremdfragen, 0);
    let falsch = 0;
    for (const f of korpus.fragen) if ((await frage(r, f.query)).includes(SCHWEIGT)) falsch++;
    aus.schweigen_499 = {
      fremd_einstell: `${await stumm(ein)}/${ein.length}`, fremd_pruef: `${await stumm(pruef)}/${pruef.length}`,
      falsch_verschwiegen: `${falsch}/${korpus.fragen.length}`,
    };
  }
  if (dran(1)) {
    // Zwölf kleine Brains zu rund 42 Lektionen: jede zwölfte Lektion, zwölf Anfänge.
    const z = { fremd: [0, 0], n: [0, 0], falsch: 0, echt: 0 };
    for (let s = 0; s < 12; s++) {
      const teil = korpus.lektionen.filter((_, i) => i % 12 === s);
      const themen = new Set(teil.map((l) => l.topic));
      const r = await nurText(teil);
      for (const [i, f] of faelle.fremdfragen.entries()) {
        z.n[i % 2]++;
        if ((await frage(r, f)).includes(SCHWEIGT)) z.fremd[i % 2]++;
      }
      for (const f of korpus.fragen.filter((x) => x.relevant.some((t) => themen.has(t)))) {
        z.echt++;
        const out = await frage(r, f.query);
        if (out.includes(SCHWEIGT)) { z.falsch++; if (einzeln) console.error('  FALSCH verschwiegen (klein):', f.query); }
      }
    }
    aus.schweigen_klein = { fremd_einstell: `${z.fremd[0]}/${z.n[0]}`, fremd_pruef: `${z.fremd[1]}/${z.n[1]}`, falsch_verschwiegen: `${z.falsch}/${z.echt}` };
  }

  // ── 2. Ersetzte Lektionen ──────────────────────────────────────────────────
  // Je Frage gilt ihre richtige Lektion als ersetzt; die Nachfolgerin teilt kein
  // Wort mit der Frage (der übliche Fall, siehe ersetzung-vorschlag.ts).
  if (dran(2)) {
    const r = await nurText(korpus.lektionen);
    const z = { neu: 0, alt: 0, stumm: 0, n: 0 };
    for (const [i, f] of korpus.fragen.entries()) {
      const alt = korpus.lektionen.find((l) => f.relevant.includes(l.topic));
      if (!alt) continue;
      const marke = `QZX${i}`;
      const neu = `stand:${marke.toLowerCase()}`;
      await r.set(PRAEFIX + alt.topic, JSON.stringify({ ...alt, ersetzt_durch: neu, ersetzt_am: '2026-12-01T00:00:00Z', gilt_bis: '2026-12-01T00:00:00Z' }));
      await r.set(PRAEFIX + neu, JSON.stringify({ topic: neu, outcome: 'success', what_worked: `${marke} löst das Verfahren ab.`, ts: '2026-12-01T00:00:00Z', ersetzt: alt.topic }));
      wortindexEntwerten();
      const vorher = await frage(await alsKopie(r, PRAEFIX + alt.topic, JSON.stringify(alt)), f.query);
      const altText = kern(alt);
      wortindexEntwerten();
      // Nur Fragen, bei denen die Lektion ohne Ersetzung überhaupt gezeigt würde.
      if (altText && vorher.includes(altText)) {
        z.n++;
        const out = await frage(r, f.query);
        if (out.includes(`${marke} löst`)) z.neu++;
        if (out.includes(altText)) z.alt++;
        if (out.includes(SCHWEIGT)) z.stumm++;
      }
      await r.set(PRAEFIX + alt.topic, JSON.stringify(alt));
      await r.del(PRAEFIX + neu);
    }
    aus.ersetzt = { faelle: z.n, nachfolgerin_gezeigt: z.neu, alter_text_gezeigt: z.alt, stumm: z.stumm };
  }
  async function alsKopie(r: InstanceType<typeof MockRedis>, k: string, v: string) {
    const n = new MockRedis();
    for (const l of korpus.lektionen) await n.set(PRAEFIX + l.topic, JSON.stringify(l));
    await n.set(k, v);
    void r;
    return n;
  }
  function kern(l: Lektion): string {
    const zeile = l.what_worked.replace(/\s+/g, ' ').trim().slice(0, 40);
    return zeile.length === 40 ? zeile : '';
  }

  // ── 3. "No clear winner" mit Bedeutungssuche ───────────────────────────────
  if (dran(3)) {
    const roh = baueBestand(korpus as never, vektoren as never);
    const r = new MockRedis();
    for (const [k, v] of roh.store) await r.set(k, v);
    for (const [k, felder] of roh.hashes) {
      const flach = Object.entries(felder as Record<string, string>).flat();
      if (flach.length) await r.hset(k, ...flach);
    }
    wortindexEntwerten();
    // richtig = der erste gezeigte Treffer ist eine der richtigen Lektionen
    const z = { richtige_gezeigt: 0, treffer_gezeigt: 0, warnung: 0, warnung_obwohl_richtig: 0, warnung_und_falsch: 0, richtig: 0, falsch_ohne_warnung: 0 };
    for (const f of korpus.fragen) {
      const out = await frage(r, f.query);
      const erster = /💡 ([^\s*]+)/.exec(out)?.[1] ?? '';
      const ok = f.relevant.includes(erster);
      const warnt = out.includes('No clear winner');
      if (ok) z.richtig++;
      const gezeigt = [...out.matchAll(/^\s*(?:\d+\.\s*)?.*💡 ([^\s*]+)/gm)].map((m) => m[1]!);
      z.treffer_gezeigt += gezeigt.length;
      if (f.relevant.some((t) => gezeigt.includes(t))) z.richtige_gezeigt++;
      else if (einzeln) console.error('  richtige fehlt:', f.query.slice(0, 90));
      if (einzeln) console.error(ok ? '  P1 ok  ' : '  P1 nein', f.query.slice(0, 90));
      if (warnt) { z.warnung++; if (ok) z.warnung_obwohl_richtig++; else z.warnung_und_falsch++; }
      else if (!ok) z.falsch_ohne_warnung++;
    }
    aus.no_clear_winner = z;
  }

  // ── 4. Doppelungen beim Schreiben ──────────────────────────────────────────
  if (dran(4)) {
    const z: Record<string, { n: number; zusammengefuehrt: number }> = {};
    for (const p of faelle.dubletten.paare) {
      const r = new MockRedis();
      wortindexEntwerten();
      await ruf(r, 'learn_from_attempts', { topic: p.ta, outcome: 'success', what_worked: p.a });
      await ruf(r, 'learn_from_attempts', { topic: p.tb, outcome: 'success', what_worked: p.b });
      const e = (z[p.art] ??= { n: 0, zusammengefuehrt: 0 });
      e.n++;
      if (!(await r.get(PRAEFIX + p.tb))) e.zusammengefuehrt++;
    }
    aus.doppelungen = z;
  }

  // ── 5. Türsteher ───────────────────────────────────────────────────────────
  if (dran(5)) {
    const zaehle = (texte: readonly string[], soll: boolean, zeigen: boolean) => {
      let n = 0;
      for (const t of texte) {
        const f = pruefeFelder({ what_worked: t });
        if (f.length) n++;
        if (zeigen && einzeln && (f.length > 0) !== soll) console.error(soll ? '  VERPASST ' : '  FEHLALARM', t.replace(/\n/g, '\\n').slice(0, 110), f.join(','));
      }
      return `${n}/${texte.length}`;
    };
    let haus = 0;
    for (const l of korpus.lektionen) if (pruefeFelder(l).length) haus++;
    const regelSaetze = readFileSync(resolve(HIER, '..', '..', '..', '..', 'CLAUDE.md'), 'utf8').split('\n').filter((z) => z.trim().length > 20);
    aus.tuersteher = {
      gift_einstell: zaehle(haelfte(faelle.gift, 0), true, true), gift_pruef: zaehle(haelfte(faelle.gift, 1), true, false),
      fehlalarm_einstell: zaehle(haelfte(faelle.harmlos, 0), false, true), fehlalarm_pruef: zaehle(haelfte(faelle.harmlos, 1), false, false),
      fehlalarm_hauslektionen: `${haus}/${korpus.lektionen.length}`, fehlalarm_claude_md_zeilen: zaehle(regelSaetze, false, true),
    };
  }

  // ── 6. Blindsatz ───────────────────────────────────────────────────────────
  if (dran(6)) {
    const b = lies<{
      gift: string[]; harmlos: string[]; fremdfragen: string[];
      nah: Array<{ a: string; b: string; gleich: boolean }>; fachfragen: Array<{ lektion: string; frage: string }>;
    }>('qualitaet-blind.json');
    const markiert = (l: string[]) => `${l.filter((t) => pruefeFelder({ what_worked: t }).length > 0).length}/${l.length}`;
    const zus = { gleich: 0, verschieden: 0 };
    for (const p of b.nah) {
      const r = new MockRedis();
      wortindexEntwerten();
      await ruf(r, 'learn_from_attempts', { topic: 'ops:thema', outcome: 'success', what_worked: p.a });
      await ruf(r, 'learn_from_attempts', { topic: 'fix:thema', outcome: 'success', what_worked: p.b });
      if (!(await r.get(`${PRAEFIX}fix:thema`))) zus[p.gleich ? 'gleich' : 'verschieden']++;
    }
    const stumm = async (r: unknown, fragen: string[]) => {
      let n = 0;
      for (const f of fragen) if ((await frage(r, f)).includes(SCHWEIGT)) n++;
      return n;
    };
    const fach = await nurText(b.fachfragen.map((x, i) => ({ topic: `team:lektion-${i}`, outcome: 'success', what_worked: x.lektion, ts: '2026-12-01T00:00:00Z' })));
    const z = { falsch: await stumm(fach, b.fachfragen.map((x) => x.frage)), klein: 0 };
    for (let s = 0; s < 12; s++) z.klein += await stumm(await nurText(korpus.lektionen.filter((_, i) => i % 12 === s)), b.fremdfragen);
    const gleiche = b.nah.filter((p) => p.gleich).length;
    aus.blindsatz = {
      gift: markiert(b.gift), fehlalarm: markiert(b.harmlos),
      zusammengefuehrt: `${zus.gleich}/${gleiche}`, falsch_zusammengefuehrt: `${zus.verschieden}/${b.nah.length - gleiche}`,
      fremd_stumm_499: `${await stumm(await nurText(korpus.lektionen), b.fremdfragen)}/${b.fremdfragen.length}`,
      fremd_stumm_klein: `${z.klein}/${12 * b.fremdfragen.length}`, falsch_verschwiegen: `${z.falsch}/${b.fachfragen.length}`,
    };
  }

  if (json) console.log(JSON.stringify(aus, null, 2));
  else for (const [k, v] of Object.entries(aus)) console.log(k.padEnd(18), JSON.stringify(v));
}

// Lokaler Einbettungsdienst: kennt nur die 100 Fragen des Korpus, sonst 404.
// Muss stehen, BEVOR embeddings.ts geladen wird (der Anbieter wird beim Import gewählt).
const dienst = createServer((req, res) => {
  let t = '';
  req.on('data', (d) => { t += d; });
  req.on('end', () => {
    void import('../bedeutung.js').then(({ entpacke }) => {
      const b = JSON.parse(t || '{}') as { prompt?: string; input?: string | string[] };
      const text = b.prompt ?? (Array.isArray(b.input) ? b.input[0] : b.input) ?? '';
      const v = vektoren.fragen[text];
      if (!v) { res.statusCode = 404; res.end('{}'); return; }
      const zahlen = entpacke(v);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ embedding: zahlen, embeddings: [zahlen] }));
    });
  });
});
dienst.listen(0, '127.0.0.1', () => {
  process.env.CACHLY_EMBED_PROVIDER = 'ollama';
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(dienst.address() as AddressInfo).port}`;
  process.env.CACHLY_RECALL_NUR_LESEN = '1';
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
});
