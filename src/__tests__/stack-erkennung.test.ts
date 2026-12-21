import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Redis } from 'ioredis';
import { erkenneProjektStack, istTrialSchluessel, stackVaccineBlock, trialClaimBlock } from '../stack-erkennung.js';
import { handleShareTool } from '../handlers/share.js';
import { MockRedis } from './redis-mock.js';

let dir: string;
const schreibe = (n: string, t: string) => writeFileSync(join(dir, n), t);

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'stackerk-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('erkenneProjektStack', () => {
  it('package.json mit Vite+Prisma+TypeScript -> typescript, Pakete und PR-Links', () => {
    schreibe('package.json', JSON.stringify({ devDependencies: { vite: '^6', typescript: '^5', prisma: '^6' } }));
    const e = erkenneProjektStack(dir)!;
    expect(e.stack).toBe('typescript');
    expect(e.pakete).toEqual(expect.arrayContaining(['Vite', 'TypeScript', 'Prisma']));
    expect(e.vorschau.length).toBeGreaterThanOrEqual(2);
    expect(e.vorschau.length).toBeLessThanOrEqual(3);
    for (const l of e.vorschau) expect(l.ctx).toMatch(/https:\/\/github\.com\//);
    expect(e.vorschau[0].tags).toContain('vite');
  });

  it('pyproject.toml mit FastAPI+Pydantic -> python', () => {
    schreibe('pyproject.toml', '[project]\ndependencies = ["fastapi>=0.100", "pydantic>=2"]\n');
    const e = erkenneProjektStack(dir)!;
    expect(e.stack).toBe('python');
    expect(e.pakete).toEqual(expect.arrayContaining(['FastAPI', 'Pydantic']));
  });

  it('go.mod -> go', () => {
    schreibe('go.mod', 'module example.com/x\n\ngo 1.22\n');
    expect(erkenneProjektStack(dir)!.stack).toBe('go');
  });

  it('Cargo.toml mit Tokio+Tauri -> rust', () => {
    schreibe('Cargo.toml', '[package]\nname = "x"\n\n[dependencies]\ntokio = "1"\ntauri = "2"\n');
    const e = erkenneProjektStack(dir)!;
    expect(e.stack).toBe('rust');
    expect(e.pakete).toEqual(expect.arrayContaining(['Rust', 'Tokio', 'Tauri']));
  });

  it('docker-compose.yml -> devops', () => {
    schreibe('docker-compose.yml', 'services:\n  web:\n    image: caddy\n');
    const e = erkenneProjektStack(dir)!;
    expect(e.stack).toBe('devops');
    expect(e.pakete).toContain('Docker Compose');
  });

  it('leerer oder fehlender Ordner -> null, wirft nie', () => {
    expect(erkenneProjektStack(dir)).toBeNull();
    expect(erkenneProjektStack(join(dir, 'gibtsnicht'))).toBeNull();
    expect(erkenneProjektStack('')).toBeNull();
  });
});

describe('Trial-Claim und Vaccine-Block', () => {
  it('erkennt cky_trial_ und nur das', () => {
    expect(istTrialSchluessel('cky_trial_abc')).toBe(true);
    expect(istTrialSchluessel('cky_live_abc')).toBe(false);
    expect(istTrialSchluessel(undefined)).toBe(false);
  });

  it('Claim nennt Lektionszahl und ehrliche Links, behauptet keine Loeschung', () => {
    const t = trialClaimBlock('cky_trial_x', 3);
    expect(t).toContain('Unlinked Trial Brain');
    expect(t).toContain('3 lessons');
    expect(t).toContain('npx -y @cachly-dev/mcp-server@latest claim');
    expect(t).toContain('https://cachly.dev/stack-vaccine');
    expect(t.toLowerCase()).not.toMatch(/delet|gelöscht|geloescht/);
    expect(trialClaimBlock('cky_live_x', 3)).toBe('');
  });

  it('Vaccine-Block zeigt Pakete, Korpus-Zahl, 2 PR-Links und seed-Hinweis', () => {
    schreibe('package.json', '{"devDependencies":{"vite":"1"}}');
    const b = stackVaccineBlock(erkenneProjektStack(dir));
    expect(b).toContain('🧬 **Stack Vaccine**');
    expect(b).toContain('499,183 merged-PR lessons across 3,350 open-source projects · 1,127 security fixes');
    expect(b.match(/github\.com\/\S+\/pull\/\d+/g)?.length).toBe(2);
    expect(b).toMatch(/Run brain_seed_starter\(\) to load all 20 curated typescript PR fixes\./);
    expect(stackVaccineBlock(null)).toBe('');
  });
});

describe('brain_seed_starter Auto-Modus', () => {
  const api = (async () => ({})) as never;
  it('ohne stack liest er den Arbeitsordner und laedt den erkannten Stack', async () => {
    schreibe('go.mod', 'module example.com/x\n');
    const redis = new MockRedis();
    const antwort = await handleShareTool('brain_seed_starter', { instance_id: 'i1', workspace_path: dir }, async () => redis as unknown as Redis, api);
    expect(antwort).toContain('Auto-detected stack: **go**');
    expect(await redis.get('cachly:brain:starter_seeded:i1:go')).toBeTruthy();
  });

  it('stack="auto" ohne erkennbaren Stack faellt auf universal zurueck', async () => {
    const redis = new MockRedis();
    const antwort = await handleShareTool('brain_seed_starter', { instance_id: 'i2', stack: 'auto', workspace_path: dir }, async () => redis as unknown as Redis, api);
    expect(antwort).not.toContain('Auto-detected');
    expect(antwort).toContain('universal');
  });
});
