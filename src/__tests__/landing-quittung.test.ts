/**
 * Die Startseite von cachly.dev zeigt im ersten Bild, was cachly nach /compact, beim Projektwechsel und in einer
 * neuen Sitzung druckt (web/components/marketing/buehnen/hero-simulation-texte.ts, HERO_SZENEN[].quittung).
 *
 * Das ist nur ehrlich, solange es Zeichen fuer Zeichen die Ausgabe des Produkts ist. Dieser Test erzeugt die drei
 * Zeilen mit dem echten Code aus den Regeln, die dort stehen, und zwei Zahlen aus dem Gespraech. Aendert jemand
 * quittung.ts, anker.ts oder die Texte der Seite, wird er rot. Er steht hier und nicht bei der Website, weil der Bau
 * der Website die Abhaengigkeiten dieses Pakets nicht installiert.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { baueAnker } from '../anker.js';
import { estimateTokens } from '../einblendung.js';
import { neuerZettel, nimmEingabe } from '../merkzettel.js';
import { ankerZeile, startZeile } from '../quittung.js';
import { IM_MONOREPO, wurzelPfad } from './im-monorepo.js';

const TEXTE = wurzelPfad('web/components/marketing/buehnen/hero-simulation-texte.ts');

interface Seite {
  HERO_SZENEN: ReadonlyArray<{ id: 'regel' | 'projekt' | 'sitzung'; quittung: string }>;
  HERO_SIMULATION: { en: { szenen: Record<'regel' | 'projekt' | 'sitzung', { regel: string }> } };
}

const lektion = (topic: string, what_worked: string, mehr: Record<string, unknown> = {}) => ({
  topic, what_worked, outcome: 'success', severity: 'minor', ts: '2026-12-03T10:00:00Z', ...mehr,
});
const regel = (topic: string, text: string) => lektion(topic, text, { severity: 'critical', tags: ['rule'] });

// Im oeffentlichen Spiegel (cachly-mcp) liegt web/ nicht daneben.
describe.runIf(IM_MONOREPO)('Quittungen auf der Startseite', () => {
  let seite: Seite;
  let regeln: ReturnType<typeof lektion>[];
  beforeAll(async () => {
    seite = await import(TEXTE) as Seite;
    const { szenen } = seite.HERO_SIMULATION.en;
    regeln = [
      regel('rule:package-manager', szenen.regel.regel),
      regel('rule:stripe-webhook', szenen.sitzung.regel),
      regel('rule:release', szenen.projekt.regel),
    ];
  });
  const gezeigt = (id: Seite['HERO_SZENEN'][number]['id']) => seite.HERO_SZENEN.find((s) => s.id === id)!.quittung;

  it('/compact: genau die Zeile, die nach dem Verdichten kommt, samt Token', () => {
    const zettel = neuerZettel();
    for (const satz of ['The staging port is 8081.', 'The upload limit is 25 MB.']) nimmEingabe(zettel, satz);
    zettel.verdichtet = 1;
    const anker = baueAnker(regeln, zettel);
    // Die drei Regeln stehen wirklich im Anker, nicht nur in der Zahl.
    for (const r of regeln) expect(anker.text).toContain(r.what_worked);
    expect(gezeigt('regel')).toBe(ankerZeile(anker, estimateTokens(anker.text)));
  });

  it('Projektwechsel und neue Sitzung: genau die Zeile vom Sitzungsstart', () => {
    const hier = [
      ...regeln,
      lektion('redis:timeout', 'Raise the client timeout to 5 s.'),
      lektion('ci:cache', 'Key the pnpm cache by lockfile hash.'),
    ];
    const ausDemBlog = [lektion('blog:deploy', 'Deploy with vercel --prod.'), lektion('blog:images', 'Resize before upload.')];
    expect(gezeigt('projekt')).toBe(startZeile(hier, new Map([['blog', ausDemBlog]])));
    expect(gezeigt('sitzung')).toBe(startZeile(hier, new Map()));
  });
});
