import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Ajv2020Modul from 'ajv/dist/2020.js';
import { installOpencodeMcp, opencodeSchnipsel, OPENCODE_FELDER } from '../opencode.js';

/**
 * Jede opencode.json, die cachly schreibt oder auf cachly.dev zeigt, muss gegen
 * das offizielle Schema https://opencode.ai/config.json gueltig sein.
 *
 * Grundlage: fixtures/opencode-config-schema.json, ein Auszug des Schemas vom
 * 12.12.2026 (opencode-ai 1.19.6 ist "latest" auf npm). `$schema` und `mcp`
 * stehen dort vollstaendig, jedes andere oberste Feld als `{}`. Ein unbekanntes
 * oberstes Feld faellt so auf: OpenCode lehnt es mit ConfigInvalidError ab.
 *
 * Neu laden: curl -sS https://opencode.ai/config.json und die Teile
 * properties.$schema, properties.mcp und $defs McpLocalConfig, McpRemoteConfig,
 * McpOAuthConfig, Mcp.Protocol, Mcp.LocalConfigEncoded, Mcp.RemoteConfigEncoded,
 * Mcp.OAuthConfigEncoded uebernehmen.
 *
 * Warum V1 (`mcp.cachly`), obwohl das Schema diese Form als "deprecated" fuehrt:
 * Gemessen mit dem echten OpenCode 1.19.6 (12.12.2026, Testserver mit 40 s
 * Startzeit): `mcp.cachly` mit `timeout: 90000` verbindet nach 42 s. Die V2-Form
 * `mcp.servers.cachly` mit `timeout: { startup: 90000 }` bricht nach 30 s ab,
 * weil 1.19.6 die V2-Wartezeit beim Umrechnen verwirft (`opencode debug config`).
 * Ein kalter `npx`-Start dauert bis zu 13 s, auf langsamen Leitungen laenger.
 *
 * Gegenprobe (12.12.2026, vor dem Fix in opencode.ts): "Mischform",
 * "V2 mit V1-Feldern", "V1 mit V2-Feldern", "fremdes Feld im Eintrag",
 * "${VAR} wird {env:VAR}" und "Schnipsel" waren rot.
 */

type Pruefer = ((d: unknown) => boolean) & { errors?: unknown };
const Ajv2020 = ((Ajv2020Modul as unknown as { default?: unknown }).default ?? Ajv2020Modul) as new (o: object) => {
  compile: (s: object) => Pruefer;
};
const SCHEMA = JSON.parse(readFileSync(resolve(__dirname, 'fixtures', 'opencode-config-schema.json'), 'utf-8'));
const pruefe = new Ajv2020({ strict: false, allErrors: true }).compile(SCHEMA);
const gueltig = (d: unknown): string[] => (pruefe(d) ? [] : [JSON.stringify(pruefe.errors)]);

const ENV = { CACHLY_BRAIN_INSTANCE_ID: 'inst-1' };
const PAKET = ['npx', '-y', '@cachly-dev/mcp-server@latest'];
let ordner: string[] = [];
afterEach(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); ordner = []; });
const projekt = (inhalt?: unknown) => {
  const p = mkdtempSync(join(tmpdir(), 'cachly-oc-schema-'));
  ordner.push(p);
  if (inhalt !== undefined) writeFileSync(join(p, 'opencode.json'), JSON.stringify(inhalt));
  return p;
};
const lies = (p: string) => JSON.parse(readFileSync(join(p, 'opencode.json'), 'utf-8'));

describe('Schema-Auszug selbst', () => {
  it('kennt beide Formen und markiert V1 als veraltet', () => {
    expect(SCHEMA.$id).toBe('https://opencode.ai/config.json');
    expect(SCHEMA.properties.mcp.additionalProperties.deprecated).toBe(true);
    expect(SCHEMA.properties.mcp.properties.servers).toBeDefined();
  });

  it('die erlaubten Felder in opencode.ts stimmen mit dem Schema ueberein', () => {
    expect([...OPENCODE_FELDER.v1].sort()).toEqual(Object.keys(SCHEMA.$defs.McpLocalConfig.properties).sort());
    expect([...OPENCODE_FELDER.v2].sort()).toEqual(Object.keys(SCHEMA.$defs['Mcp.LocalConfigEncoded'].properties).sort());
  });

  it('lehnt ein unbekanntes Feld ab (sonst waere der Test wertlos)', () => {
    expect(gueltig({ mcp: { cachly: { type: 'local', command: ['x'], foo: 1 } } })).not.toEqual([]);
    expect(gueltig({ mcps: {} })).not.toEqual([]);
    expect(gueltig({ mcp: { servers: { cachly: { type: 'local', command: ['x'], timeout: 5 } } } })).not.toEqual([]);
  });
});

describe('Was autopilot und init schreiben, ist gueltig', () => {
  it.each<[string, unknown]>([
    ['leeres Projekt', undefined],
    ['fremde Felder und ein remote-Server', { model: 'anthropic/claude', permission: { edit: 'ask' }, mcp: { github: { type: 'remote', url: 'https://example.com/mcp' } } }],
    ['V2-Form', { mcp: { servers: { a: { type: 'local', command: ['a'] } } } }],
    ['nur die Abschaltung einer globalen Vorgabe', { mcp: { cachly: { enabled: false } } }],
  ])('%s', async (_n, inhalt) => {
    const p = projekt(inhalt);
    await installOpencodeMcp(p, ENV);
    expect(gueltig(lies(p))).toEqual([]);
  });

  it('Mischform: ein vorhandenes mcp.cachly bleibt an seinem Ort, kein zweiter Eintrag unter servers', async () => {
    const p = projekt({ mcp: { cachly: { type: 'local', command: PAKET, enabled: true }, servers: { a: { type: 'local', command: ['a'] } } } });
    await installOpencodeMcp(p, ENV);
    const d = lies(p);
    expect(d.mcp.servers.cachly).toBeUndefined();
    expect(d.mcp.cachly).toMatchObject({ type: 'local', environment: ENV, timeout: 90000 });
    expect(gueltig(d)).toEqual([]);
  });

  it('V2 mit V1-Feldern: enabled:false wird disabled:true, eine Zahl als timeout wird startup', async () => {
    const p = projekt({ mcp: { servers: { cachly: { type: 'local', command: PAKET, enabled: false, timeout: 1234 } } } });
    const r = await installOpencodeMcp(p, ENV);
    const c = lies(p).mcp.servers.cachly;
    expect(c).toEqual({ type: 'local', command: PAKET, environment: ENV, disabled: true, timeout: { startup: 1234 } });
    expect(r.aus).toBe(true);
    expect(gueltig(lies(p))).toEqual([]);
  });

  it('V1 mit V2-Feldern: disabled:true wird enabled:false, timeout.startup wird eine Zahl', async () => {
    const p = projekt({ mcp: { cachly: { type: 'local', command: PAKET, disabled: true, timeout: { startup: 4321 } } } });
    const r = await installOpencodeMcp(p, ENV);
    const c = lies(p).mcp.cachly;
    expect(c).toEqual({ type: 'local', command: PAKET, enabled: false, environment: ENV, timeout: 4321 });
    expect(r.aus).toBe(true);
    expect(gueltig(lies(p))).toEqual([]);
  });

  it('ein fremdes Feld im cachly-Eintrag faellt heraus, erlaubte wie cwd bleiben', async () => {
    const p = projekt({ mcp: { cachly: { type: 'local', command: PAKET, cwd: 'sub', foo: 1 } } });
    await installOpencodeMcp(p, ENV);
    const c = lies(p).mcp.cachly;
    expect(c.foo).toBeUndefined();
    expect(c.cwd).toBe('sub');
    expect(gueltig(lies(p))).toEqual([]);
  });

  it('${VAR}, ${env:VAR} und $VAR wird {env:VAR}: OpenCode ersetzt nur diese Form', async () => {
    const p = projekt({ mcp: { cachly: { type: 'local', command: PAKET, environment: {
      CACHLY_JWT: '${CACHLY_JWT}', CACHLY_API_URL: '${env:CACHLY_API_URL}', CACHLY_API_KEY: '$CACHLY_API_KEY', ANDERES: 'a ${X} b',
    } } } });
    await installOpencodeMcp(p, ENV);
    expect(lies(p).mcp.cachly.environment).toEqual({
      CACHLY_JWT: '{env:CACHLY_JWT}', CACHLY_API_URL: '{env:CACHLY_API_URL}', CACHLY_API_KEY: '{env:CACHLY_API_KEY}', ANDERES: 'a ${X} b', ...ENV,
    });
  });

  it('Schnipsel zum Selbsteintragen: gueltig, gleiche Form wie die Datei', async () => {
    const s = JSON.parse(opencodeSchnipsel(ENV));
    expect(gueltig(s)).toEqual([]);
    const p = projekt();
    await installOpencodeMcp(p, ENV);
    expect(s).toEqual(lies(p));
  });
});

/** Alle JSON-Beispiele mit `opencode.ai/config.json` in README und Website. */
const WURZEL = resolve(__dirname, '..', '..', '..', '..');
const DOKU = [
  'README.md',
  'sdk/mcp/README.md',
  // Seit #1688 teilen sich die Doku-Seiten den Block aus dieser Datei (OPENCODE_JSON).
  'web/lib/opencode-config.ts',
  'web/app/docs/mcp/page.tsx',
  'web/app/(marketing)/blog/opencode-claude-code-shared-memory-omarchy/page.tsx',
];
function beispiele(text: string): string[] {
  const bloecke = [...text.matchAll(/```json\n([\s\S]*?)```/g), ...text.matchAll(/=\s*`(\{[\s\S]*?\})`;/g)].map((m) => m[1]);
  return bloecke.filter((b) => b.includes('opencode.ai/config.json'));
}

describe('Beispiele in README und auf cachly.dev', () => {
  it('Dashboard-Schnipsel (web/lib/opencode-config.ts): gueltig, mit timeout', async () => {
    const { opencodeConfig } = await import(join(WURZEL, 'web', 'lib', 'opencode-config.ts')) as { opencodeConfig: (i: string, k: string) => string };
    const d = JSON.parse(opencodeConfig('inst-1', 'cky_live_x'));
    expect(gueltig(d)).toEqual([]);
    expect(d.mcp.cachly.timeout).toBe(90000);
  });

  it.each(['web/app/docs/setup/page.tsx', 'web/app/docs/opencode/page.tsx'])('%s zeigt den gemeinsamen Block', (rel) => {
    expect(readFileSync(join(WURZEL, rel), 'utf-8')).toContain('{OPENCODE_JSON}');
  });

  it.each(DOKU)('%s: gueltig und in der Form, die autopilot schreibt', async (rel) => {
    const liste = beispiele(readFileSync(join(WURZEL, rel), 'utf-8'));
    expect(liste.length).toBeGreaterThan(0);
    const p = projekt();
    await installOpencodeMcp(p, ENV);
    const soll = Object.keys(lies(p).mcp.cachly).sort();
    for (const b of liste) {
      const d = JSON.parse(b);
      expect(gueltig(d)).toEqual([]);
      // Ohne timeout bricht OpenCode einen Start nach 30 s ab (gemessen mit 1.19.6).
      expect(Object.keys(d.mcp.cachly).filter((k) => k !== 'environment').sort()).toEqual(soll.filter((k) => k !== 'environment'));
      expect(d.mcp.cachly.timeout).toBe(90000);
      expect(b).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
