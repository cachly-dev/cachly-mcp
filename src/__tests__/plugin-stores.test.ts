/**
 * Drei Plugin-Stores und fuenf Sprachen (17.12.2026).
 *
 * Neben `.claude-plugin/` liegen `.cursor-plugin/plugin.json` und
 * `.codex-plugin/plugin.json`, dazu die Begleit-READMEs auf Deutsch, Japanisch,
 * Koreanisch und Chinesisch. Alles geht ueber den Spiegel (mirror-mcp.yml, rsync
 * von sdk/mcp/) nach cachly-dev/cachly-mcp. Dieser Waechter prueft:
 *
 *   1. Beide neuen Manifeste halten die Regeln ihres Stores und tragen die Nummer
 *      aus package.json (Gegenproben: ein falscher Pfad, ein unbekanntes Feld,
 *      eine abweichende Nummer, ein zu langer Kurztext machen den Test rot).
 *   2. `npm version` zieht die Nummer in beide Manifeste nach.
 *   3. Der Spiegel nimmt Punktordner und README.*.md mit.
 *   4. Jede Begleit-README hat die Sprachleiste, die Installationsbefehle
 *      woertlich, nur gueltige relative Links und keine langen Gedankenstriche.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import {
  pfadFehler, pruefeAlles, pruefeCodex, pruefeCursor, pruefeMcpDatei,
} from '../../scripts/plugin-stores-pruefen.mjs';
import { STELLEN, ziehNach, zaehleStellen } from '../../scripts/nummer-nachziehen.mjs';
import { CROSS_LINGUAL_MAP } from '../search.js';

const SDK = resolve(__dirname, '..', '..');
const REPO = resolve(SDK, '..', '..');
const lies = (rel: string) => readFileSync(join(SDK, rel), 'utf8');
const json = (rel: string) => JSON.parse(lies(rel));
const paket = json('package.json');
const ctx = {
  paketVersion: paket.version as string,
  paketLizenz: paket.license as string,
  existiert: (rel: string) => existsSync(join(SDK, rel)),
};

// Lange Gedankenstriche und das Minuszeichen: U+2013, U+2014, U+2015, U+2212.
const LANGE_STRICHE = /[\u2013\u2014\u2015\u2212]/;

const BEGLEIT = ['README.de.md', 'README.ja.md', 'README.ko.md', 'README.zh-CN.md'] as const;
const ALLE_SPRACHEN = ['README.md', ...BEGLEIT];

describe('Cursor- und Codex-Plugin halten die Regeln ihres Stores', () => {
  it('Wurzel ist in Ordnung: keine Fehler, Nummer gleich package.json', () => {
    const { fehler, version } = pruefeAlles(SDK);
    expect(fehler).toEqual([]);
    expect(version).toBe(paket.version);
    expect(json('.claude-plugin/plugin.json').version).toBe(paket.version);
  });

  it('die Cursor-Datei traegt nur Felder, die das Schema kennt, und author nur name', () => {
    const m = json('.cursor-plugin/plugin.json');
    expect(pruefeCursor(m, ctx)).toEqual([]);
    expect(Object.keys(m.author)).toEqual(['name']);
    expect(m).not.toHaveProperty('$schema');
    expect(m).not.toHaveProperty('interface');
    expect(m).not.toHaveProperty('userConfig');
  });

  it('die Codex-Datei hat interface mit allen Pflichtfeldern und 30-Zeichen-Grenze', () => {
    const m = json('.codex-plugin/plugin.json');
    expect(pruefeCodex(m, ctx)).toEqual([]);
    expect(m.interface.displayName.length).toBeLessThanOrEqual(30);
    expect(m.interface.shortDescription.length).toBeLessThanOrEqual(30);
    expect(m.interface.defaultPrompt.length).toBeLessThanOrEqual(3);
  });

  it('beide zeigen auf dieselben Dateien, und es gibt sie', () => {
    const cursor = json('.cursor-plugin/plugin.json');
    const codex = json('.codex-plugin/plugin.json');
    expect(cursor.skills).toBe('./skills/');
    expect(codex.skills).toBe('./skills/');
    expect(cursor.mcpServers).toBe('./mcp.json');
    expect(codex.mcpServers).toBe('./mcp.json');
    for (const p of [cursor.logo, codex.interface.logo, codex.interface.composerIcon]) {
      expect(pfadFehler('x', p, ctx.existiert)).toBeNull();
    }
    expect(pruefeMcpDatei(json('mcp.json'))).toEqual([]);
  });

  it('kein .mcp.json an der Wurzel: Claude Code wuerde den Server ein zweites Mal starten', () => {
    expect(existsSync(join(SDK, '.mcp.json'))).toBe(false);
    expect(json('.claude-plugin/marketplace.json').plugins[0].source).toBe('./');
  });

  describe('Gegenproben: ein kaputtes Manifest wird gefunden', () => {
    const cursor = () => json('.cursor-plugin/plugin.json');
    const codex = () => json('.codex-plugin/plugin.json');

    it('Cursor: unbekanntes Feld, author.url, falscher Pfad, abweichende Nummer', () => {
      expect(pruefeCursor({ ...cursor(), userConfig: {} }, ctx).join('\n')).toMatch(/userConfig/);
      expect(pruefeCursor({ ...cursor(), author: { name: 'cachly', url: 'https://cachly.dev' } }, ctx).join('\n')).toMatch(/author\.url/);
      expect(pruefeCursor({ ...cursor(), skills: './gibt-es-nicht/' }, ctx).join('\n')).toMatch(/ins Leere/);
      expect(pruefeCursor({ ...cursor(), logo: '../draussen.png' }, ctx).join('\n')).toMatch(/\.\./);
      expect(pruefeCursor({ ...cursor(), version: '0.0.1' }, ctx).join('\n')).toMatch(/weicht von package\.json ".+" ab/);
      expect(pruefeCursor({ ...cursor(), name: 'Cachly Brain' }, ctx).join('\n')).toMatch(/Bindestrichen/);
    });

    it('Codex: Kurztext zu lang, interface fehlt, zu viele Prompts, http statt https', () => {
      const m = codex();
      expect(pruefeCodex({ ...m, interface: { ...m.interface, shortDescription: 'x'.repeat(31) } }, ctx).join('\n')).toMatch(/shortDescription/);
      expect(pruefeCodex({ ...m, interface: undefined }, ctx).join('\n')).toMatch(/interface fehlt/);
      expect(pruefeCodex({ ...m, interface: { ...m.interface, defaultPrompt: ['a', 'b', 'c', 'd'] } }, ctx).join('\n')).toMatch(/defaultPrompt/);
      expect(pruefeCodex({ ...m, interface: { ...m.interface, privacyPolicyURL: 'http://cachly.dev/p' } }, ctx).join('\n')).toMatch(/privacyPolicyURL/);
      expect(pruefeCodex({ ...m, mcpServers: 'mcp.json' }, ctx).join('\n')).toMatch(/"\.\/"/);
      expect(pruefeCodex({ ...m, version: '9.9.9' }, ctx).join('\n')).toMatch(/weicht von package\.json ".+" ab/);
    });

    it('mcp.json: CACHLY_QUELLE und Claude-Platzhalter werden abgelehnt', () => {
      const ok = json('mcp.json');
      const mitQuelle = { mcpServers: { cachly: { ...ok.mcpServers.cachly, env: { CACHLY_QUELLE: 'claude-code-plugin' } } } };
      expect(pruefeMcpDatei(mitQuelle).join('\n')).toMatch(/CACHLY_QUELLE/);
      const mitWurzel = { mcpServers: { cachly: { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'], cwd: '${CLAUDE_PLUGIN_ROOT}' } } };
      expect(pruefeMcpDatei(mitWurzel).join('\n')).toMatch(/Platzhalter/);
    });
  });
});

describe('npm version zieht die Nummer in beide neuen Manifeste', () => {
  it('beide stehen in STELLEN und tragen genau ein Versionsfeld', () => {
    for (const datei of ['.cursor-plugin/plugin.json', '.codex-plugin/plugin.json']) {
      expect(STELLEN).toContain(datei);
      expect(zaehleStellen(lies(datei), datei)).toBe(1);
    }
  });

  it('ziehNach setzt die neue Nummer und laesst den Rest unveraendert', () => {
    for (const datei of ['.cursor-plugin/plugin.json', '.codex-plugin/plugin.json']) {
      const alt = lies(datei);
      const neu = ziehNach(alt, datei, '9.8.7');
      expect(JSON.parse(neu).version).toBe('9.8.7');
      expect(neu.replace('9.8.7', paket.version)).toBe(alt);
    }
  });

  it('die gemeinsame mcp.json traegt keine Nummer und steht nicht in STELLEN', () => {
    expect(STELLEN).not.toContain('mcp.json');
    expect(lies('mcp.json')).not.toMatch(/"version"/);
  });
});

describe('Der Spiegel nimmt Punktordner und README.*.md mit', () => {
  const workflow = readFileSync(join(REPO, '.github', 'workflows', 'mirror-mcp.yml'), 'utf8');

  it('mirror-mcp.yml gleicht sdk/mcp/ mit rsync ab und schliesst keine der neuen Dateien aus', () => {
    expect(workflow).toMatch(/rsync -av --delete[\s\S]*sdk\/mcp\/ "\$\{RUNNER_TEMP\}\/mirror"\//);
    const ausschluesse = [...workflow.matchAll(/--exclude='([^']+)'/g)].map((m) => m[1]);
    for (const a of ausschluesse) {
      expect(a).not.toMatch(/cursor-plugin|codex-plugin|README|\*\.md|mcp\.json/);
    }
    expect(workflow).toContain("'sdk/mcp/**'");
  });

  it.skipIf(!existsSync(join(REPO, '.git')))('git ignoriert keine der neuen Dateien', () => {
    const pfade = [
      'sdk/mcp/.cursor-plugin/plugin.json', 'sdk/mcp/.codex-plugin/plugin.json', 'sdk/mcp/mcp.json',
      ...BEGLEIT.map((n) => `sdk/mcp/${n}`),
    ];
    for (const p of pfade) {
      const r = spawnSync('git', ['check-ignore', '-q', p], { cwd: REPO });
      expect(r.status, `${p} wird von .gitignore verschluckt`).toBe(1);
    }
  });
});

describe('Die vier Begleit-READMEs', () => {
  const LEISTE = ['README.md', 'README.de.md', 'README.ja.md', 'README.ko.md', 'README.zh-CN.md'];

  it('jede Datei hat die Sprachleiste mit allen fuenf Sprachen und markiert die eigene fett', () => {
    for (const datei of ALLE_SPRACHEN) {
      const text = lies(datei);
      const zeile = text.split('\n').find((z) => z.includes('<p align="center">') && z.includes('·'));
      expect(zeile, `${datei}: Sprachleiste fehlt`).toBeTruthy();
      for (const ziel of LEISTE) {
        if (ziel === datei) continue;
        expect(zeile, `${datei} verlinkt ${ziel} nicht`).toContain(`href="${ziel}"`);
      }
      expect(zeile).toContain('<strong>');
      expect(zeile).not.toContain(`href="${datei}"`);
    }
    // Die Zeile in README.md ist wortgleich die vom Auftrag.
    expect(lies('README.md')).toContain(
      '<p align="center"><strong>English</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.zh-CN.md">简体中文</a></p>',
    );
  });

  it('jede Datei sagt dasselbe Wichtige: Installationsbefehle woertlich, Rang und Verfahren', () => {
    for (const datei of BEGLEIT) {
      const text = lies(datei);
      expect(text, datei).toContain('/plugin marketplace add cachly-dev/cachly-mcp');
      expect(text, datei).toContain('/plugin install cachly-brain@cachly');
      expect(text, datei).toContain('npx -y @cachly-dev/mcp-server@latest autopilot');
      expect(text, datei).toMatch(/90[.,]71/);
      expect(text, datei).toContain('OmniMemEval');
      expect(text, datei).toContain('Intl.Segmenter');
      expect(text, datei).toContain('NFKC');
      expect(text, datei).toContain('ML-KEM-768');
      expect(text, datei).toContain('배포를');
      expect(text, datei).toContain('.cursor-plugin');
      expect(text, datei).toContain('.codex-plugin');
    }
  });

  it('jede Datei hat 100 bis 200 Zeilen und verlinkt zurueck auf README.md', () => {
    for (const datei of BEGLEIT) {
      const zeilen = lies(datei).split('\n').length;
      expect(zeilen, `${datei}: ${zeilen} Zeilen`).toBeGreaterThanOrEqual(100);
      expect(zeilen, `${datei}: ${zeilen} Zeilen`).toBeLessThanOrEqual(200);
      expect(lies(datei)).toContain('(./README.md)');
    }
  });

  it('jeder relative Link zeigt auf eine Datei, die es gibt', () => {
    for (const datei of ALLE_SPRACHEN) {
      const text = lies(datei);
      const ziele = [...text.matchAll(/\]\(([^)\s]+)\)|href="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
      for (const z of ziele) {
        if (/^(https?:|mailto:|#)/.test(z)) continue;
        const ohneAnker = z.split('#')[0];
        expect(existsSync(resolve(dirname(join(SDK, datei)), ohneAnker)), `${datei}: ${z}`).toBe(true);
      }
    }
  });

  it('die Zahlen zur Begriffstabelle stimmen mit der Tabelle ueberein (45 Begriffe; 35 ja, 40 ko, 40 zh)', () => {
    // Gemessen am 17.12.2026 an src/search.ts (CROSS_LINGUAL_MAP): englische Schluessel, die mindestens
    // einen japanischen, koreanischen oder chinesischen Eintrag haben. Aendert sich die Tabelle, muessen
    // die vier READMEs mit.
    const CJK = { ja: /[\u3040-\u30ff]/, ko: /[\uac00-\ud7af]/, zh: /[\u4e00-\u9fff]/ };
    const werte = (v: unknown) => [...(v as Iterable<string>)];
    const eintraege = [...CROSS_LINGUAL_MAP.entries()].filter(([k]) => /^[a-z0-9 .+#_-]+$/i.test(k));
    const zahl = (re: RegExp) => eintraege.filter(([, v]) => werte(v).some((x) => re.test(x))).length;
    const gesamt = eintraege.filter(([, v]) => werte(v).some((x) => CJK.ja.test(x) || CJK.ko.test(x) || CJK.zh.test(x))).length;
    expect({ gesamt, ja: zahl(CJK.ja), ko: zahl(CJK.ko), zh: zahl(CJK.zh) }).toEqual({ gesamt: 45, ja: 35, ko: 40, zh: 40 });
    expect(lies('README.de.md')).toContain('45 englischen Fachbegriffen');
    expect(lies('README.ja.md')).toContain('45語');
    expect(lies('README.ko.md')).toContain('45개');
    expect(lies('README.zh-CN.md')).toContain('45 个英文技术术语');
  });

  it('keine langen Gedankenstriche in den neuen Dateien', () => {
    const neu = [
      ...BEGLEIT, '.cursor-plugin/plugin.json', '.codex-plugin/plugin.json', 'mcp.json',
    ];
    for (const datei of neu) {
      const treffer = lies(datei).split('\n').filter((z) => LANGE_STRICHE.test(z));
      expect(treffer, `${datei} enthaelt lange Striche`).toEqual([]);
    }
  });
});
