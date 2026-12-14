import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fuehreAus, plane } from '../uninstall.js';

/*
 * Livetest 14.12.2026: Mit eingespritztem ENOSPC liess `uninstall` eine
 * config.yaml von 136993 Bytes mit 0 Bytes zurueck. Hier schlaegt jedes
 * Schreiben in eine passende Datei fehl, nachdem es sie schon geleert hat.
 */

const platte = vi.hoisted(() => ({ voll: null as null | ((name: string) => boolean) }));

vi.mock('node:fs', async (original) => {
  const echt = await original<typeof import('node:fs')>();
  const writeFileSync: typeof echt.writeFileSync = (pfad, daten, optionen) => {
    if (platte.voll?.(basename(String(pfad)))) {
      echt.writeFileSync(pfad, '', optionen);
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    }
    echt.writeFileSync(pfad, daten, optionen);
  };
  return { ...echt, default: { ...echt, writeFileSync }, writeFileSync };
});

const ordner: string[] = [];
afterEach(() => {
  platte.voll = null;
  for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true });
});

const INHALT = 'mcp_servers:\n  cachly:\n    command: npx\n    args: [-y, "@cachly-dev/mcp-server@latest"]\n  fs:\n    command: x\n';

function vorbereitet() {
  const h = mkdtempSync(join(tmpdir(), 'cachly-voll-'));
  const leer = mkdtempSync(join(tmpdir(), 'cachly-voll-leer-'));
  ordner.push(h, leer);
  writeFileSync(join(h, 'config.yaml'), INHALT);
  return { h, plan: plane({ projekt: leer, heim: leer, tmp: leer, hermesHome: h }) };
}

describe('uninstall bei vollem Datentraeger', () => {
  it.each([
    ['die neue Fassung', (n: string) => n.startsWith('config.yaml') && !n.includes('backup')],
    ['die Sicherung', (n: string) => n.includes('backup')],
  ])('%s laesst sich nicht schreiben: config.yaml bleibt ganz, keine halben Reste', (_n, welche) => {
    const { h, plan } = vorbereitet();
    platte.voll = welche;
    const zeilen = fuehreAus(plan.funde);
    platte.voll = null;
    expect(readFileSync(join(h, 'config.yaml'), 'utf8')).toBe(INHALT);
    expect(zeilen.find((z) => z.fund.pfad.endsWith('config.yaml'))?.status).toBe('uebersprungen');
    for (const rest of readdirSync(h).filter((n) => n !== 'config.yaml')) {
      expect(readFileSync(join(h, rest), 'utf8'), rest).toBe(INHALT);
    }
  });
});
