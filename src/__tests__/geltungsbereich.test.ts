/**
 * Aehnliche Regeln in EINEM Projekt: welche gehoert zur Frage, und welche teilt nur Worte mit ihr.
 * Hook (einblendung.ts waehleAus, geltungsort) und smart_recall (geltungs-marke.ts) sagen es mit demselben Wort.
 */
import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { ANDERER_BEREICH, geltungsort, promptKontext, selectRelevant, type EinblendLektion } from '../einblendung.js';
import { andererBereich } from '../geltungs-marke.js';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';

const l = (topic: string, what_worked: string, mehr: Record<string, unknown> = {}): EinblendLektion => ({
  topic, what_worked, outcome: 'success', severity: 'major', ts: '2026-12-01T10:00:00Z', verified_at: '2026-12-01T10:00:00Z', recall_count: 0, confidence: 1, ...mehr,
} as EinblendLektion);

describe('Der Ordner, in dem eine Regel gilt', () => {
  it('ist der gemeinsame Anfang der Pfade', () => {
    expect(geltungsort(l('a', 'x', { file_paths: ['src/billing/rappen.ts', 'src/billing/steuer/satz.ts'] }))).toBe('src/billing');
    expect(geltungsort(l('a', 'x', { file_paths: ['./src/reports/pdf.ts'] }))).toBe('src/reports');
  });
  it('bleibt leer ohne gemeinsamen Ordner, bei absoluten Pfaden (Benutzername) und bei sehr langen', () => {
    for (const file_paths of [undefined, [], ['a.ts'], ['api/x.go', 'web/y.ts'], ['/home/mina/projekt/x.ts'], ['C:\\Users\\mina\\x.ts'], [`${'sehr-tief/'.repeat(6)}x.ts`]]) {
      expect(geltungsort(l('a', 'x', { file_paths })), String(file_paths)).toBe('');
    }
  });
});

const FRAGE = 'Runde den Endbetrag der Rechnung auf fuenf Rappen';
const REGELN = [
  l('abrechnung:rappen-rundung', 'Der Endbetrag einer Rechnung wird auf fuenf Rappen gerundet, erst ganz am Ende, nie je Position.', { file_paths: ['src/billing/total.ts'] }),
  l('bericht:zahlenformat', 'Ein Betrag im Bericht steht mit Tausenderpunkt und zwei Stellen.', { file_paths: ['src/reports/format.ts'] }),
  l('druck:papierformat', 'Die Rechnung wird auf A5 gedruckt, der Rand bleibt frei.', { file_paths: ['src/print/a5.ts'] }),
];

describe('Hook', () => {
  it('beschriftet, was nur Worte teilt; Platz und Text bleiben', () => {
    const a = selectRelevant(FRAGE, REGELN, { minBelege: 1 });
    expect(a.lessons[0]!.topic).toBe('abrechnung:rappen-rundung');
    const text = promptKontext(a);
    expect(text).toContain(`"${ANDERER_BEREICH}" = shares words`);
    const zeile = (t: string) => text.split('\n').find((z) => z.includes(t))!;
    expect(zeile('abrechnung:rappen-rundung')).toContain('[src/billing]');
    expect(zeile('abrechnung:rappen-rundung')).not.toContain(ANDERER_BEREICH);
    for (const x of a.lessons.slice(1)) expect(zeile(String(x.topic))).toContain(ANDERER_BEREICH);
    expect(a.lessons.length).toBeGreaterThan(1);
  });

  it('traegt keine den Namen der Frage, gibt es keine zustaendige, und nichts wird beschriftet', () => {
    const a = selectRelevant(FRAGE, REGELN.map((x, i) => ({ ...x, topic: `notiz:${i}` })), { minBelege: 1 });
    expect(a.lessons.length).toBeGreaterThan(1);
    expect(promptKontext(a)).not.toContain(ANDERER_BEREICH);
  });
});

describe('smart_recall', () => {
  it('die Regel: nie der erste, nie mit Frage-Wort im Namen, nur wenn Wort UND Bedeutung schwach sind', () => {
    const t = (topic: string, wort: number, naehe?: number) => ({ topic, wort, naehe });
    const erste = t('abrechnung:rappen-rundung', 1, 0.8);
    const marke = (...rest: ReturnType<typeof t>[]) => [...andererBereich(FRAGE, [erste, ...rest])];
    expect(marke(t('druck:papierformat', 0.3, 0.5))).toEqual([1]);
    expect(marke(t('druck:papierformat', 0.3, 0.78))).toEqual([]); // nah nach Bedeutung
    expect(marke(t('druck:papierformat', 0.9, 0.5))).toEqual([]); // stark nach Worten
    expect(marke(t('rechnung:druck', 0.1, 0.1))).toEqual([]); // Frage-Wort im Namen
    expect([...andererBereich(FRAGE, [t('druck:papierformat', 0.1), t('bericht:zahlenformat', 0.1)])]).toEqual([]); // keine zustaendige
    // Ohne Bedeutungssuche zaehlen nur die Worte, strenger.
    expect([...andererBereich(FRAGE, [t('abrechnung:rappen-rundung', 1), t('druck:papierformat', 0.5), t('bericht:zahlenformat', 0.3)])]).toEqual([2]);
  });

  it('zeigt Ordner und Wort an der Lektion, und erklaert das Wort einmal', async () => {
    const redis = new MockRedis();
    for (const x of REGELN) await redis.set(`cachly:lesson:best:${String(x.topic)}`, JSON.stringify(x));
    const text = String(await handleBrainTool('smart_recall', { instance_id: 'i', query: FRAGE }, async () => redis as unknown as Redis,
      (async () => { throw new Error('kein Netz im Test'); }) as never));
    const kopf = (t: string) => text.split('\n').find((z) => z.startsWith(`**💡 ${t}`))!;
    expect(kopf('abrechnung:rappen-rundung')).toContain('[src/billing]');
    expect(kopf('abrechnung:rappen-rundung')).not.toContain(ANDERER_BEREICH);
    expect(kopf('druck:papierformat')).toMatch(/\[src\/print\] · other scope/);
    expect(text.split(`"${ANDERER_BEREICH}" =`)).toHaveLength(2);
    // Der volle Text bleibt: entscheiden muss der Leser.
    expect(text).toContain('Die Rechnung wird auf A5 gedruckt, der Rand bleibt frei.');
  });
});
