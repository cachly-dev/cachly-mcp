import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/*
 * Volle Platte: Schreiben leert die Datei zuerst und scheitert dann. Wer an Ort
 * und Stelle schreibt, laesst dem Nutzer 0 Bytes zurueck, wo vorher sein Text
 * oder ein brauchbarer Zwischenstand lag.
 */
const platte = vi.hoisted(() => ({ voll: null as null | RegExp }));

vi.mock('node:fs', async (original) => {
  const echt = await original<typeof import('node:fs')>();
  const enospc = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const writeFileSync: typeof echt.writeFileSync = (pfad, daten, optionen) => {
    if (platte.voll?.test(String(pfad))) { echt.writeFileSync(pfad, '', optionen); throw enospc(); }
    echt.writeFileSync(pfad, daten, optionen);
  };
  const appendFileSync: typeof echt.appendFileSync = (pfad, daten, optionen) => {
    if (platte.voll?.test(String(pfad))) throw enospc();
    echt.appendFileSync(pfad, daten, optionen);
  };
  return { ...echt, default: { ...echt, writeFileSync, appendFileSync }, writeFileSync, appendFileSync };
});
vi.mock('node:fs/promises', async (original) => {
  const echt = await original<typeof import('node:fs/promises')>();
  const enospc = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const writeFile: typeof echt.writeFile = async (pfad, daten, optionen) => {
    if (platte.voll?.test(String(pfad))) { await echt.writeFile(pfad, '', optionen); throw enospc(); }
    await echt.writeFile(pfad, daten, optionen);
  };
  const appendFile: typeof echt.appendFile = async (pfad, daten, optionen) => {
    if (platte.voll?.test(String(pfad))) { await echt.appendFile(pfad, String(daten).slice(0, 20), optionen); throw enospc(); }
    await echt.appendFile(pfad, daten, optionen);
  };
  return { ...echt, default: { ...echt, writeFile, appendFile }, writeFile, appendFile };
});

const { bestandPfad, leseBestand, trageInBestandEin } = await import('../bestand-datei.js');
const { setzeAnweisungsblock, CLAUDE_MD_MARKER_START, CLAUDE_MD_MARKER_END } = await import('../projektdateien.js');
const { installiereSelbstbewertung, uebertrageAusgang, pfadAusgang } = await import('../selbstbewertung.js');

let d: string;
beforeEach(() => { d = mkdtempSync(join(tmpdir(), 'cachly-voll-')); });
afterEach(() => {
  platte.voll = null;
  rmSync(d, { recursive: true, force: true });
});

describe('volle Platte', () => {
  it('der Bestand bleibt lesbar, wenn eine neue Lektion nicht mehr hineinpasst', () => {
    const instanz = `voll-${process.pid}-${Date.now()}`;
    const pfad = bestandPfad(instanz);
    try {
      writeFileSync(pfad, JSON.stringify({ at: 1, seit: 1, lessons: [{ topic: 'a:b', what_worked: 'x' }] }));
      platte.voll = /./;
      expect(trageInBestandEin(instanz, [{ topic: 'c:d' } as never])).toBe(0);
      platte.voll = null;
      expect(leseBestand(pfad)?.lessons.map((l) => l.topic)).toEqual(['a:b']);
    } finally {
      rmSync(pfad, { force: true });
    }
  });

  it.each([
    ['mit Block', `Mein Text\n${CLAUDE_MD_MARKER_START}\nalt\n${CLAUDE_MD_MARKER_END}\nmehr\n`],
    ['ohne Block', 'Mein Text\n'],
  ])('CLAUDE.md %s bleibt Byte fuer Byte, wie sie war', async (_n, inhalt) => {
    const datei = join(d, 'CLAUDE.md');
    writeFileSync(datei, inhalt);
    platte.voll = /./;
    await expect(setzeAnweisungsblock(datei, `${CLAUDE_MD_MARKER_START}\nneu\n${CLAUDE_MD_MARKER_END}`)).rejects.toThrow('ENOSPC');
    platte.voll = null;
    expect(readFileSync(datei, 'utf8')).toBe(inhalt);
    expect(readdirSync(d)).toEqual(['CLAUDE.md']);
  });

  it('.claude/settings.json bleibt ganz', () => {
    const datei = join(d, '.claude', 'settings.json');
    mkdirSync(join(d, '.claude'));
    const inhalt = '{\n  "permissions": { "allow": ["Bash(ls)"] }\n}\n';
    writeFileSync(datei, inhalt);
    platte.voll = /settings\.json/;
    expect(installiereSelbstbewertung(d, true, { heim: d }).settings).toBe('skipped');
    platte.voll = null;
    expect(readFileSync(datei, 'utf8')).toBe(inhalt);
  });
});

describe('Ausgangskorb der Selbstbewertung', () => {
  const an = { ordner: '', einstellungen: { aktiv: true } as never };
  const satz = (n: number) => JSON.stringify({
    ts: `2026-12-24T00:00:0${n}Z`, quelle: 'abgeleitet', frage: `f${n}`, thema: 'a:b', geholfen: true, platz: 1,
  });

  it('Verbindung weg und Platte voll: kein Signal geht verloren', async () => {
    const pfad = pfadAusgang(d, 'i');
    writeFileSync(pfad, `${satz(1)}\n${satz(2)}\n`);
    platte.voll = /./;
    await uebertrageAusgang('i', async () => { throw new Error('ECONNRESET'); }, { ...an, ordner: d });
    platte.voll = null;
    const da: string[] = [];
    await uebertrageAusgang('i', async (e) => { da.push(e.frage); }, { ...an, ordner: d });
    expect(da).toEqual(['f1', 'f2']);
    expect(readdirSync(d).filter((n) => n.endsWith('.work'))).toEqual([]);
  });

  it('nach einem Absturz mitten im Uebertragen holt der naechste Lauf den Rest', async () => {
    const pfad = pfadAusgang(d, 'i');
    // Diese Prozessnummer gibt es nicht: der Lauf ist tot.
    writeFileSync(`${pfad}.2147483646.work`, `${satz(1)}\n`);
    writeFileSync(pfad, `${satz(2)}\n`);
    const da: string[] = [];
    expect(await uebertrageAusgang('i', async (e) => { da.push(e.frage); }, { ...an, ordner: d })).toBe(2);
    expect(da.sort()).toEqual(['f1', 'f2']);
    expect(existsSync(pfad)).toBe(false);
  });

  it('was ein lebender Prozess gerade uebertraegt, bleibt seins', async () => {
    const fremd = `${pfadAusgang(d, 'i')}.${process.ppid}.work`;
    writeFileSync(fremd, `${satz(1)}\n`);
    const da: string[] = [];
    await uebertrageAusgang('i', async (e) => { da.push(e.frage); }, { ...an, ordner: d });
    expect(da).toEqual([]);
    expect(existsSync(fremd)).toBe(true);
  });
});
