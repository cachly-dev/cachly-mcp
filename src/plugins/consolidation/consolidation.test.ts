import { describe, it, expect } from 'vitest';
import {
  plane, wendeAn, rueckgaengig, konsolidiere, kanonischeZusammenfassung, redisSpeicher, ladeLektionen,
  type Lektion, type Speicher, type Journal, type RedisLike,
} from './index.js';

const T = (d: string) => `2026-${d}T10:00:00.000Z`;
const lek = (o: Partial<Lektion> & { topic: string }): Lektion => ({ outcome: 'success', what_worked: 'x', ts: T('01-01'), ...o });
const JETZT = Date.parse('2026-12-20T00:00:00Z');

/** Speicher im Hauptspeicher, zaehlt Schreibzugriffe. */
function speicher(start: Lektion[]) {
  const l = new Map(start.map((x) => [x.topic, structuredClone(x)]));
  const j = new Map<string, Journal>();
  const schreib: string[] = [];
  const s: Speicher = {
    async lies(t) { const x = l.get(t); return x ? structuredClone(x) : null; },
    async schreibe(t, x) { schreib.push(`lektion:${t}`); l.set(t, structuredClone(x)); },
    async schreibeJournal(x) { schreib.push(`journal:${x.lauf}`); j.set(x.lauf, structuredClone(x)); },
    async leseJournal(id) { return j.get(id) ?? null; },
  };
  return { s, l, j, schreib };
}

// Zwei Lektionen zum selben Thema, die neuere ist eine Korrektur ("nicht mehr").
const alt = lek({ topic: 'deploy:api-port', what_worked: 'The API listens on port 8080.', ts: T('03-01') });
const neu = lek({ topic: 'deploy:api-port-neu', what_worked: 'The API moved to port 9000 (replaced the old setup).', ts: T('06-01') });

describe('Duplikat-Erkennung', () => {
  it('identischer Text unter aehnlichem Thema: aeltere wird geschlossen, juengere ist kanonisch', () => {
    const a = lek({ topic: 'ci:build-cache', what_worked: 'Enable the layer cache in the build step.', ts: T('02-01') });
    const b = lek({ topic: 'ci:build-cache-layer', what_worked: 'Enable the layer cache in the build step.', ts: T('05-01') });
    const p = plane([a, b], { jetzt: JETZT });
    expect(p.schliessungen).toHaveLength(1);
    expect(p.schliessungen[0]).toMatchObject({ topic: 'ci:build-cache', durch: 'ci:build-cache-layer', kategorie: 'doppelung', gilt_bis: b.ts });
    expect(p.cluster).toEqual([['ci:build-cache', 'ci:build-cache-layer']]);
  });
  it('Vektor-Doppelung (aehnliche Bedeutung, anderer Name) kommt ueber `aehnlich`', () => {
    const a = lek({ topic: 'keycloak:hostname', ts: T('02-01') });
    const b = lek({ topic: 'auth:kc-host-stillgelegt', ts: T('05-01') });
    const p = plane([a, b], { aehnlich: [{ neu: b.topic, alt: a.topic, naehe: 0.82 }], jetzt: JETZT });
    expect(p.schliessungen.map((s) => [s.topic, s.durch])).toEqual([['keycloak:hostname', 'auth:kc-host-stillgelegt']]);
  });
  it('Unverwandtes und Stuetzung werden NICHT geschlossen', () => {
    const a = lek({ topic: 'deploy:api-health', what_worked: 'Probe /health.', ts: T('02-01') });
    const b = lek({ topic: 'deploy:api-health-check', what_worked: 'Probe the health route and wait.', ts: T('05-01') });
    const p = plane([a, b], { jetzt: JETZT });
    expect(p.schliessungen).toEqual([]);
    expect(p.cluster.length).toBe(1); // sie gehoeren zusammen, aber nichts wird geschlossen
  });
});

describe('Widerspruchs-Aufloesung (Bi-Temporal)', () => {
  it('Ersetzung: alte Tatsache endet (gilt_bis = ts der neuen), nichts geloescht', async () => {
    const p = plane([alt, neu], { jetzt: JETZT });
    expect(p.schliessungen).toHaveLength(1);
    expect(p.schliessungen[0]).toMatchObject({ topic: 'deploy:api-port', durch: 'deploy:api-port-neu', gilt_bis: neu.ts });
    const m = speicher([alt, neu]);
    const r = await wendeAn(p, m.s, { trocken: false, lauf: 'L1', jetzt: new Date('2026-12-20T00:00:00Z') });
    expect(r.geschlossen).toEqual(['deploy:api-port']);
    const a = m.l.get('deploy:api-port')!;
    expect(a).toMatchObject({ gilt_bis: neu.ts, ersetzt_durch: 'deploy:api-port-neu', konsolidiert_lauf: 'L1' });
    expect(a.ersetzt_grund).toMatch(/^consolidation:ersetzung:/);
    expect(a.what_worked).toBe(alt.what_worked); // Text unveraendert
    expect(m.l.size).toBe(2);                     // nichts geloescht
    expect(m.l.get('deploy:api-port-neu')).toEqual(neu); // die Nachfolgerin bleibt unberuehrt
  });
  it('Widerspruch ohne Erfolg der neueren: Handpruefung statt Schliessung', () => {
    const a = lek({ topic: 'deploy:api-flag', what_worked: 'Enable the flag.', outcome: 'success', ts: T('02-01') });
    const b = lek({ topic: 'deploy:api-flag-versuch', what_worked: 'Enabling the flag does not work.', outcome: 'failure', ts: T('05-01') });
    const p = plane([a, b], { jetzt: JETZT });
    expect(p.schliessungen).toEqual([]);
    expect(p.handpruefung).toHaveLength(1);
    expect(p.handpruefung[0]!.grund).toMatch(/human decides/);
  });
  it('Widerspruch, neuere ist ein Erfolg: aeltere wird geschlossen', () => {
    const a = lek({ topic: 'deploy:api-flag', what_worked: 'Enabling the flag does not work.', outcome: 'failure', ts: T('02-01') });
    const b = lek({ topic: 'deploy:api-flag-fix', what_worked: 'Enable the flag after the migration.', outcome: 'success', ts: T('05-01') });
    const p = plane([a, b], { jetzt: JETZT });
    expect(p.schliessungen.map((s) => [s.topic, s.kategorie])).toEqual([['deploy:api-flag', 'widerspruch']]);
  });
  it('Gleicher Zeitstempel oder fehlender ts: nie raten', () => {
    const a = lek({ topic: 'deploy:api-port', ts: T('03-01') });
    const b = lek({ topic: 'deploy:api-port-neu', what_worked: 'Port 8080 is no longer used.', ts: T('03-01') });
    expect(plane([a, b], { jetzt: JETZT }).schliessungen).toEqual([]);
    expect(plane([a, { ...b, ts: undefined }], { jetzt: JETZT }).handpruefung).toHaveLength(1);
  });
  it('kritische Regeln werden nie automatisch geschlossen', () => {
    const r = lek({ topic: 'rule:api-port', severity: 'critical', what_worked: 'The API listens on port 8080.', ts: T('03-01') });
    const p = plane([r, neu], { jetzt: JETZT });
    expect(p.schliessungen).toEqual([]);
    expect(p.handpruefung[0]!.grund).toMatch(/critical rule/);
  });
  it('bereits geschlossene/ersetzte/archivierte Lektionen sind nicht mehr Kandidat', () => {
    const zu = { ...alt, gilt_bis: T('04-01') };
    expect(plane([zu, neu], { jetzt: JETZT }).cluster).toEqual([]);
    expect(plane([{ ...alt, ersetzt_durch: 'x' }, neu], { jetzt: JETZT }).cluster).toEqual([]);
    expect(plane([{ ...alt, state: 'archived' }, neu], { jetzt: JETZT }).cluster).toEqual([]);
  });
  it('Kette A<B<C: beide aeltere zeigen auf die Kanon-Lektion, keine Zyklen', () => {
    const a = lek({ topic: 'deploy:api-port', what_worked: 'Port is 8080.', ts: T('02-01') });
    const b = lek({ topic: 'deploy:api-port-v2', what_worked: 'Port is no longer 8080, now 9000.', ts: T('05-01') });
    const c = lek({ topic: 'deploy:api-port-v3', what_worked: 'Port is no longer 9000, now 9100.', ts: T('08-01') });
    // Eigener Detektor: alle Paare gelten als Ersetzung (der eingebaute Urteiler
    // hat vor allem deutsche Ersetzungs-Marker; die Kettenlogik soll davon unabhaengig geprueft werden).
    const alle = (l: readonly Lektion[]) => l.flatMap((x, i) => l.slice(i + 1).map((y) => ({ a: x, b: y, naehe: 1, beziehung: 'ersetzung' as const, grund: 'test' })));
    const p = plane([a, b, c], { jetzt: JETZT, detektor: alle });
    const ziele = new Set(p.schliessungen.map((s) => s.durch));
    expect(ziele).toEqual(new Set(['deploy:api-port-v3']));
    expect(p.schliessungen.map((s) => s.topic).sort()).toEqual(['deploy:api-port', 'deploy:api-port-v2']);
    expect(p.schliessungen.some((s) => s.topic === s.durch)).toBe(false);
  });
});

describe('Kanonische Zusammenfassung (nur Vorschlag)', () => {
  it('Text der Nachfolgerin zuerst, nur neue Saetze der uebrigen, ohne Duplikate, begrenzt', () => {
    const k = lek({ topic: 'k', what_worked: 'Use the cache. Run vet first.' });
    const o = lek({ topic: 'o', what_worked: 'Use the cache. Also pin the version.' });
    expect(kanonischeZusammenfassung(k, [o])).toBe('Use the cache. Run vet first. Also pin the version.');
    const lang = lek({ topic: 'l', what_worked: Array.from({ length: 100 }, (_, i) => `Sentence number ${i} here.`).join(' ') });
    expect(kanonischeZusammenfassung(lang, []).length).toBeLessThanOrEqual(600);
  });
  it('plane() schlaegt vor, schreibt aber nicht', async () => {
    const p = plane([alt, neu], { jetzt: JETZT });
    expect(p.vorschlaege).toHaveLength(1);
    expect(p.vorschlaege[0]).toMatchObject({ topic: 'deploy:api-port-neu', quellen: ['deploy:api-port', 'deploy:api-port-neu'] });
    expect(p.vorschlaege[0]!.what_worked).toContain('9000');
    const m = speicher([alt, neu]);
    await wendeAn(p, m.s, { trocken: false });
    expect(m.l.get('deploy:api-port-neu')!.what_worked).toBe(neu.what_worked); // Vorschlag wurde NICHT eingesetzt
  });
});

describe('Dry-Run aendert nichts', () => {
  it('Standard ist Dry-Run: null Schreibzugriffe, auch kein Journal', async () => {
    const m = speicher([alt, neu]);
    const p = plane([alt, neu], { jetzt: JETZT });
    const r = await wendeAn(p, m.s); // ohne Optionen
    expect(r.trocken).toBe(true);
    expect(r.geschlossen).toEqual(['deploy:api-port']); // zeigt, was passieren wuerde
    expect(m.schreib).toEqual([]);
    expect(m.l.get('deploy:api-port')).toEqual(alt);
  });
});

describe('Reversibilitaet', () => {
  it('Apply -> Undo stellt jedes Feld exakt wieder her (auch zuvor gesetzte Felder)', async () => {
    const vorbelegt = { ...alt, ersetzt_grund: 'frueher gesetzt' };
    const m = speicher([vorbelegt, neu]);
    const p = plane([vorbelegt, neu], { jetzt: JETZT });
    const ap = await wendeAn(p, m.s, { trocken: false, lauf: 'L2' });
    expect(m.l.get('deploy:api-port')).not.toEqual(vorbelegt);
    const u = await rueckgaengig(ap.lauf, m.s);
    expect(u.wiederhergestellt).toEqual(['deploy:api-port']);
    expect(m.l.get('deploy:api-port')).toEqual(vorbelegt);
    expect(m.l.get('deploy:api-port-neu')).toEqual(neu);
  });
  it('Journal liegt VOR den Lektionsschreibungen', async () => {
    const m = speicher([alt, neu]);
    await wendeAn(plane([alt, neu], { jetzt: JETZT }), m.s, { trocken: false, lauf: 'L3' });
    expect(m.schreib).toEqual(['journal:L3', 'lektion:deploy:api-port']);
  });
  it('Undo laesst Lektionen in Ruhe, die danach jemand anders geschrieben hat', async () => {
    const m = speicher([alt, neu]);
    await wendeAn(plane([alt, neu], { jetzt: JETZT }), m.s, { trocken: false, lauf: 'L4' });
    const geaendert = { ...m.l.get('deploy:api-port')!, what_worked: 'Neu geschrieben.', konsolidiert_lauf: undefined };
    m.l.set('deploy:api-port', geaendert as Lektion);
    const u = await rueckgaengig('L4', m.s);
    expect(u.wiederhergestellt).toEqual([]);
    expect(u.uebersprungen[0]!.grund).toMatch(/left alone/);
    expect(m.l.get('deploy:api-port')!.what_worked).toBe('Neu geschrieben.');
  });
  it('Undo ohne Journal ist ein harmloser No-op', async () => {
    const m = speicher([alt]);
    const u = await rueckgaengig('gibt-es-nicht', m.s);
    expect(u.wiederhergestellt).toEqual([]);
    expect(m.schreib).toEqual([]);
  });
  it('Zweiter Apply-Lauf ist idempotent: nichts mehr zu schliessen', async () => {
    const m = speicher([alt, neu]);
    await wendeAn(plane([alt, neu], { jetzt: JETZT }), m.s, { trocken: false, lauf: 'L5' });
    const erneut = plane([...m.l.values()], { jetzt: JETZT });
    expect(erneut.schliessungen).toEqual([]);
  });
  it('Seit dem Plan geaenderte Lektion wird uebersprungen, nicht ueberschrieben', async () => {
    const m = speicher([alt, neu]);
    const p = plane([alt, neu], { jetzt: JETZT });
    m.l.set('deploy:api-port', { ...alt, ersetzt_durch: 'andere' });
    const r = await wendeAn(p, m.s, { trocken: false, lauf: 'L6' });
    expect(r.geschlossen).toEqual([]);
    expect(r.uebersprungen[0]!.grund).toMatch(/already/);
    expect(m.schreib).toEqual([]);
  });
});

// ── Redis-Anbindung und Modul-Schalter ─────────────────────────────────────

function fakeRedis(start: Lektion[]) {
  const d = new Map<string, string>(start.map((l) => [`cachly:lesson:best:${l.topic}`, JSON.stringify(l)]));
  const log: string[] = [];
  const r: RedisLike = {
    async get(k) { log.push(`get ${k}`); return d.get(k) ?? null; },
    async set(k, v) { log.push(`set ${k}`); d.set(k, v); return 'OK'; },
    async scan(_c, ..._a) { log.push('scan'); return ['0', [...d.keys()].filter((k) => k.startsWith('cachly:lesson:best:'))]; },
  };
  return { r, d, log };
}
const AN = { env: { CACHLY_PLUGINS: 'consolidation' } };

describe('Modul-Einstieg (opt-in)', () => {
  it('Aus: kehrt sofort zurueck, Redis wird nicht angefasst', async () => {
    const f = fakeRedis([alt, neu]);
    const r = await konsolidiere(f.r, { env: {}, modus: 'apply' });
    expect(r).toEqual({ aktiv: false, modus: 'apply' });
    expect(f.log).toEqual([]);
  });
  it('Lizenz-Freigabe sperrt trotz Schalter', async () => {
    const f = fakeRedis([alt, neu]);
    expect((await konsolidiere(f.r, { ...AN, freigabe: () => false })).aktiv).toBe(false);
    expect(f.log).toEqual([]);
  });
  it('Standardmodus ist dry-run: liest, schreibt nichts', async () => {
    const f = fakeRedis([alt, neu]);
    const r = await konsolidiere(f.r, { ...AN, jetzt: new Date(JETZT) });
    expect(r.modus).toBe('dry-run');
    expect(r.plan!.schliessungen).toHaveLength(1);
    expect(f.log.some((x) => x.startsWith('set '))).toBe(false);
  });
  it('apply dann undo ueber Redis: Rundreise ist verlustfrei', async () => {
    const f = fakeRedis([alt, neu]);
    const vorher = new Map(f.d);
    const ap = await konsolidiere(f.r, { ...AN, modus: 'apply', jetzt: new Date(JETZT) });
    expect(ap.angewandt!.geschlossen).toEqual(['deploy:api-port']);
    expect(JSON.parse(f.d.get('cachly:lesson:best:deploy:api-port')!).gilt_bis).toBe(neu.ts);
    expect([...f.d.keys()].some((k) => k.startsWith('cachly:brain:konsolidierung:lauf:'))).toBe(true);
    const un = await konsolidiere(f.r, { ...AN, modus: 'undo', lauf: ap.angewandt!.lauf });
    expect(un.zurueck!.wiederhergestellt).toEqual(['deploy:api-port']);
    for (const [k, v] of vorher) expect(JSON.parse(f.d.get(k)!)).toEqual(JSON.parse(v));
  });
  it('undo ohne Lauf-Kennung wirft', async () => {
    await expect(konsolidiere(fakeRedis([]).r, { ...AN, modus: 'undo' })).rejects.toThrow(/run id/);
  });
  it('ladeLektionen/redisSpeicher ueberleben kaputtes JSON', async () => {
    const f = fakeRedis([alt]);
    f.d.set('cachly:lesson:best:kaputt', '{nicht json');
    expect((await ladeLektionen(f.r)).map((l) => l.topic)).toEqual(['deploy:api-port']);
    expect(await redisSpeicher(f.r).lies('kaputt')).toBeNull();
  });
});
