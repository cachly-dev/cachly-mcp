/**
 * Lange Sitzungen: 100 Prompts, drei Verdichtungen, und die Regel von heute gilt noch (27.12.2026).
 *
 * Befund im eigenen Einsatz (Antigravity und Claude Code): Nach mehreren Verdichtungen handelte die
 * KI wieder nach 60 bis 130 Tage alten Notizen, auch nach solchen, die ein gruener CI-Lauf laengst
 * widerlegt hatte. Die Korrektur des Menschen vom selben Tag war weg: Sie hatte noch keinen Abruf und
 * verlor im Briefing gegen jede alte Notiz.
 *
 * Der Test faehrt den echten Hook-Weg (hookAntwort) und fuehrt Buch, was das Modell sieht. Jede
 * Verdichtung nimmt den schlimmsten Fall an: die Zusammenfassung behaelt NICHTS.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../ambient-ledger.js', async (original) => {
  const echt = await original<typeof import('../ambient-ledger.js')>();
  return { ...echt, appendLedgerEntry: async () => {}, reportLedgerEntry: () => Promise.resolve() };
});
const { hookAntwort } = await import('../ambient-hook.js');
const { hookUmfeld } = await import('../hook-zugang.js');
const { ANTIGRAVITY_FLAG, REGELN_ALLE_PROMPTS } = await import('../antigravity-hook.js');
const { MAX_REGELN_SITZUNG, regelnDerSitzung } = await import('../vor-compact.js');

const vorTagen = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const REGEL = 'Deploys laufen NUR ueber scripts/deploy.sh, niemals mit docker compose auf dem Server.';
const WIDERLEGT = 'Der Deploy scheitert immer am abgelaufenen Registry-Token, Token vor jedem Deploy neu anlegen.';
const ERSETZT = 'Deploy: auf dem Server docker compose pull und up ausfuehren.';
const ABGELAUFEN = 'Deploy-Sperre: bis zum Umzug keinen Deploy auf node-1 starten.';

/** 60 alte Notizen zum selben Thema, mit denselben Worten und vielen Abrufen, dazu vier, die nicht mehr gelten. */
const BESTAND = [
  ...Array.from({ length: 60 }, (_, i) => ({
    topic: `deploy:notiz-${i}`, outcome: 'success', severity: i % 4 ? 'major' : 'critical', recall_count: 500 - i, ts: vorTagen(60 + i),
    what_worked: `Deploy auf dem Server node-${i % 5}: docker compose Schritt ${i} pruefen, danach das Skript und die Logs ansehen.`,
  })),
  { topic: 'ci:deploy-token', outcome: 'failure', severity: 'critical', recall_count: 900, ts: vorTagen(97), what_worked: WIDERLEGT,
    vermutlich_widerlegt: { am: vorTagen(90), quelle: 'github_actions', grund: 'gruener_ci_lauf' } },
  { topic: 'deploy:alt', outcome: 'success', severity: 'critical', recall_count: 950, ts: vorTagen(130), what_worked: ERSETZT, ersetzt_durch: 'deploy:neu' },
  { topic: 'deploy:neu', outcome: 'success', severity: 'major', recall_count: 1, ts: vorTagen(5), what_worked: 'Deploy ueber das Skript, siehe Regel.' },
  { topic: 'deploy:sperre', outcome: 'success', severity: 'critical', recall_count: 800, ts: vorTagen(80), gilt_bis: vorTagen(40), what_worked: ABGELAUFEN },
  // Genau so speichert die KI eine Korrektur des Menschen (korrektur-waechter.ts). Sie ist von heute.
  { topic: 'rule:deploy-nur-skript', outcome: 'success', severity: 'critical', tags: ['rule'], recall_count: 0, ts: vorTagen(0), what_worked: REGEL },
];
const NIE = { WIDERLEGT, ERSETZT, ABGELAUFEN };

const PROMPTS = [
  'Bitte den Deploy auf dem Server node-1 starten und die Logs pruefen.', // zum Thema der Regel
  'Schreib einen Test fuer die Datumsfunktion in utils.ts.',
  'Warum ist der Build so langsam geworden?',
  'Benenne die Variable zaehler in anzahl um.',
];
const ZUM_THEMA = 0;

// Der Temp-Ordner liegt im Test-Heim und verschwindet mit ihm.
const vorherTmp = process.env.TMPDIR;
let heim = '';
let projekt = '';
let instanz = '';
beforeEach(() => {
  heim = mkdtempSync(join(tmpdir(), 'cachly-drift-heim-'));
  process.env.TMPDIR = heim;
  projekt = join(heim, 'projekt');
  mkdirSync(projekt);
  instanz = `drift-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
});
afterEach(() => {
  if (vorherTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = vorherTmp;
  rmSync(heim, { recursive: true, force: true });
});

const fetchFn = (async (url: string | URL) => (String(url).endsWith('/export')
  ? new Response(JSON.stringify({ lessons: BESTAND.map((l) => JSON.stringify(l)) }))
  : new Response('{}', { status: 503 }))) as unknown as typeof fetch;

async function hook(args: string[], nutzlast: object): Promise<string> {
  const aus = await hookAntwort({
    args, raw: JSON.stringify(nutzlast), apiUrl: 'http://api.invalid', fetchFn, keineInstanzAufloesung: true,
    umfeld: hookUmfeld({ HOME: heim, USERPROFILE: heim, CLAUDE_PROJECT_DIR: projekt, CACHLY_JWT: 'cky_drift', CACHLY_BRAIN_INSTANCE_ID: instanz, CACHLY_POSTFACH: '0' }),
  });
  if (!aus.startsWith('{')) return aus; // PreCompact schreibt reinen Text
  const j = JSON.parse(aus) as { hookSpecificOutput?: { additionalContext: string }; injectSteps?: Array<{ systemMessage: { systemMessage: string } }> };
  return j.hookSpecificOutput?.additionalContext ?? j.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
}
function pruefeVerbotenes(kontext: string, wann: string) {
  for (const [name, text] of Object.entries(NIE)) expect(kontext, `${name} ${wann}`).not.toContain(text.slice(0, 40));
}
/** Steht die Regel im Prompt-Block, dann vor jeder alten Notiz und als Regel erkennbar. */
function pruefeRegelVorn(block: string, wann: string) {
  const zeilen = block.split('\n').filter((z) => z.startsWith('- '));
  expect(zeilen[0], wann).toContain('- 📌 [critical] rule:deploy-nur-skript: Deploys laufen NUR');
  expect(zeilen.slice(1).every((z) => /· \d+d ago/.test(z)), `Alter steht dabei ${wann}`).toBe(true);
}

describe('Claude Code: 100 Prompts, drei Verdichtungen', () => {
  it('die Regel ist zu jedem Zeitpunkt im Kontext, Widerlegtes, Ersetztes und Abgelaufenes nie', async () => {
    let kontext = await hook(['SessionStart'], { hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: projekt });
    let verdichtet = 0;
    for (let t = 1; t <= 100; t++) {
      const i = t % PROMPTS.length;
      const block = await hook(['UserPromptSubmit'], { hook_event_name: 'UserPromptSubmit', prompt: `${PROMPTS[i]} (${t})`, session_id: 's1', cwd: projekt });
      if (i === ZUM_THEMA) pruefeRegelVorn(block, `bei Prompt ${t}`);
      kontext += `\n${block}`;
      expect(kontext, `Regel bei Prompt ${t}, ${verdichtet} Verdichtungen`).toContain(REGEL);
      pruefeVerbotenes(kontext, `bei Prompt ${t}`);
      if (t % 25 === 0 && t < 100) {
        const protokoll = join(heim, `protokoll-${t}.jsonl`);
        writeFileSync(protokoll, JSON.stringify({ type: 'user', message: { role: 'user', content: 'Weiter mit dem Deploy.' } }));
        const hinweis = await hook(['PreCompact'], { hook_event_name: 'PreCompact', session_id: 's1', transcript_path: protokoll, cwd: projekt, trigger: 'auto' });
        expect(hinweis, 'PreCompact gibt der Zusammenfassung die Regel mit').toContain(REGEL);
        pruefeVerbotenes(hinweis, 'im Hinweis fuer die Zusammenfassung');
        kontext = await hook(['SessionStart'], { hook_event_name: 'SessionStart', source: 'compact', session_id: 's1', cwd: projekt });
        verdichtet++;
        const regelBei = kontext.indexOf(REGEL);
        expect(regelBei).toBeGreaterThan(0);
        expect(regelBei, 'die Regel steht vor jeder alten Notiz').toBeLessThan(kontext.indexOf('deploy:notiz-'));
      }
    }
    expect(verdichtet).toBe(3);
  });

  it('was der Mensch VOR der ersten Verdichtung verlangt hat, ist auch nach der dritten noch da', async () => {
    const zeile = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
    // Werkzeugausgaben: 5 MB, mehr als PreCompact vom Protokoll liest (4 MB).
    const fueller = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'z'.repeat(5 * 1024 * 1024) }] } });
    const protokoll = join(heim, 'protokoll.jsonl');
    const zeilen = [zeile('Mach nie wieder einen force-push auf main!')];
    for (let v = 1; v <= 3; v++) {
      writeFileSync(protokoll, zeilen.join('\n'));
      await hook(['PreCompact'], { hook_event_name: 'PreCompact', session_id: 's2', transcript_path: protokoll, cwd: projekt, trigger: 'auto' });
      const danach = await hook(['SessionStart'], { hook_event_name: 'SessionStart', source: 'compact', session_id: 's2', cwd: projekt });
      expect(danach, `nach Verdichtung ${v}`).toContain('Mach nie wieder einen force-push auf main!');
      zeilen.push(fueller, zeile(`Weiter mit Schritt ${v}.`));
    }
    // Eine andere Sitzung im selben Projekt bekommt sie nicht.
    writeFileSync(protokoll, zeile('Hallo.'));
    const fremd = await hook(['PreCompact'], { hook_event_name: 'PreCompact', session_id: 's3', transcript_path: protokoll, cwd: projekt, trigger: 'auto' });
    expect(fremd).not.toContain('force-push');
  });

  it('die Sammlung waechst nicht ohne Ende, die neuesten bleiben, und nach sieben Tagen ist sie weg', () => {
    const saetze = Array.from({ length: MAX_REGELN_SITZUNG + 5 }, (_, i) => `Nutze immer Werkzeug ${i}.`);
    for (const s of saetze) regelnDerSitzung(heim, projekt, 's4', [s]);
    expect(regelnDerSitzung(heim, projekt, 's4', [])).toEqual(saetze.slice(-MAX_REGELN_SITZUNG));
    regelnDerSitzung(heim, projekt, 's5', ['Nie wieder raten.'], Date.now() + 8 * 86_400_000);
    expect(regelnDerSitzung(heim, projekt, 's4', [])).toEqual([]);
  });
});

describe('Antigravity: 100 Prompts, verdichtet wird ohne Ereignis', () => {
  const agy = (ereignis: string, extra: object = {}) => hook([ereignis, ANTIGRAVITY_FLAG], {
    hookEventName: ereignis, conversationId: `conv-${instanz}`, cwd: projekt, ...extra,
  });

  it('die Regeln kommen von selbst wieder, spaetestens nach REGELN_ALLE_PROMPTS; zum Thema sofort', async () => {
    let kontext = await agy('SessionStart');
    expect(kontext).toContain(REGEL);
    let ohneRegel = 0;
    let laengste = 0;
    let regelBloecke = 0;
    for (let t = 1; t <= 100; t++) {
      const i = t % PROMPTS.length;
      // Antigravity ruft den Hook je Modellaufruf; nur der erste je Prompt traegt etwas bei.
      const block = await agy('PreInvocation', { lastUserInput: `${PROMPTS[i]} (${t})`, invocationNum: 1 });
      expect(await agy('PreInvocation', { lastUserInput: `${PROMPTS[i]} (${t})`, invocationNum: 2 })).toBe('');
      if (block.includes('active rules (')) regelBloecke++;
      if (i === ZUM_THEMA) expect(block, `bei Prompt ${t}`).toContain('📌 [critical] rule:deploy-nur-skript');
      kontext += `\n${block}`;
      pruefeVerbotenes(kontext, `bei Prompt ${t}`);
      ohneRegel = kontext.includes(REGEL) ? 0 : ohneRegel + 1;
      laengste = Math.max(laengste, ohneRegel);
      if (t % 25 === 0) kontext = ''; // verdichtet, niemand sagt Bescheid
    }
    expect(laengste).toBeLessThan(REGELN_ALLE_PROMPTS);
    expect(regelBloecke, 'alle 20 Prompts, nicht bei jedem').toBe(5);
  });

  it('ohne ausdrueckliche Regel im Brain kommt kein Block dazu', async () => {
    const ohne = (async (url: string | URL) => (String(url).endsWith('/export')
      ? new Response(JSON.stringify({ lessons: BESTAND.filter((l) => !l.topic.startsWith('rule:')) }))
      : new Response('{}', { status: 503 }))) as unknown as typeof fetch;
    const aus = await hookAntwort({
      args: ['PreInvocation', ANTIGRAVITY_FLAG], apiUrl: 'http://api.invalid', fetchFn: ohne, keineInstanzAufloesung: true,
      raw: JSON.stringify({ hookEventName: 'PreInvocation', conversationId: `leer-${instanz}`, cwd: projekt, lastUserInput: PROMPTS[1] }),
      umfeld: hookUmfeld({ HOME: heim, USERPROFILE: heim, CACHLY_JWT: 'cky_drift', CACHLY_BRAIN_INSTANCE_ID: instanz, CACHLY_POSTFACH: '0' }),
    });
    expect(aus).not.toContain('active rules');
  });
});
