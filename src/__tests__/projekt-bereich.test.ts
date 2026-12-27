/**
 * Projekt-Trennung (27.12.2026): Eine Lektion aus einem anderen Projekt kommt nicht von selbst in diese
 * Sitzung. Ausgeblendet wird nur mit Beleg; die zweite Haelfte prueft, was NICHT verschwinden darf.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fremdesProjekt, merkeProjekte, nenntFremdes, projektKontext, projektStempel, sichtVon, stempelNachUpdate, trenne, zaehlung, MEHRERE,
  type ProjektKontext,
} from '../projekt-bereich.js';

let heim = '';
beforeEach(() => { heim = mkdtempSync(join(tmpdir(), 'cachly-bereich-')); });
afterEach(() => { rmSync(heim, { recursive: true, force: true }); });

function repo(name: string, besitzer = 'ich', remote = true): string {
  const ordner = join(heim, 'projekte', name);
  mkdirSync(join(ordner, '.git'), { recursive: true });
  writeFileSync(join(ordner, '.git', 'config'), remote ? `[remote "origin"]\n\turl = https://github.com/${besitzer}/${name}.git\n` : '[core]\n');
  return ordner;
}
const kontext = (ordner: string, mehr = {}): ProjektKontext => projektKontext(ordner, { heim, env: {}, ...mehr })!;
/** cachly mit bekannten Nachbarn fambande und kanzlei-kompass. */
function cachly(): ProjektKontext {
  const ich = repo('cachly'); repo('fambande'); repo('kanzlei-kompass');
  merkeProjekte(ich, heim);
  return kontext(ich);
}

describe('Beleg fuer ein anderes Projekt: ausgeblendet', () => {
  it('Themenanfang, auch als Teil des Namens und hinter rule:', () => {
    const k = cachly();
    expect(fremdesProjekt({ topic: 'fambande:deploy-coolify' }, k)).toBe('fambande');
    expect(fremdesProjekt({ topic: 'kanzlei:fristen' }, k)).toBe('kanzlei-kompass');
    expect(fremdesProjekt({ topic: 'Kanzlei_Kompass:fristen' }, k)).toBe('kanzlei-kompass');
    expect(fremdesProjekt({ topic: 'rule:fambande-rollen-nur-ueber-policy' }, k)).toBe('fambande');
  });

  it('Tag project:<name> und absolute Pfade durch den Ordner des anderen Projekts', () => {
    const k = cachly();
    expect(fremdesProjekt({ topic: 'rule:tests-pest', tags: ['rule', 'project:fambande'] }, k)).toBe('fambande');
    expect(fremdesProjekt({ topic: 'mail:postmark', file_paths: ['C:\\Users\\x\\projekte\\fambande\\app\\Mail\\A.php'] }, k)).toBe('fambande');
  });

  it('der Stempel genuegt allein, auch wenn das Projekt sonst unbekannt ist', () => {
    const k = kontext(repo('cachly'));
    expect(k.fremde.size).toBe(0);
    expect(fremdesProjekt({ topic: 'auth:login', projekt: { id: 'p_0123456789abcdef', name: 'fambande' } }, k)).toBe('fambande');
    expect(fremdesProjekt({ topic: 'auth:login', projekt: { id: 'p_0123456789abcdef' } }, k)).toBe('another project');
  });

  it('ein Stempel im Bestand macht das Projekt bekannt: dann zaehlt auch der Themenanfang der alten Lektionen', () => {
    const ich = repo('cachly');
    const alt = { topic: 'fambande:alt-ohne-stempel' };
    expect(fremdesProjekt(alt, kontext(ich))).toBeNull();
    expect(fremdesProjekt(alt, kontext(ich, { lektionen: [{ topic: 'x:y', projekt: { id: 'p_0123456789abcdef', name: 'fambande' } }] }))).toBe('fambande');
    expect(fremdesProjekt(alt, kontext(ich, { gebunden: [{ project_id: 'p_1', project_name: 'fambande' }] }))).toBe('fambande');
  });
});

describe('Ohne Beleg bleibt alles stehen', () => {
  it('Sachgebiete, unbekannte Namen und Nennungen im Text sind kein Beleg', () => {
    const k = cachly();
    for (const l of [
      { topic: 'docker:layer-cache' }, { topic: 'infra:kanzlei-server-umzug' }, { topic: 'deploy:health-check' },
      { topic: 'spedilink:route' }, // kein bekanntes Projekt
      { topic: 'web:formular', what_worked: 'Anders als in fambande pruefen wir im Server.' },
      { topic: 'web:x', tags: ['project:migration-2026'] },
      { topic: 'mail:x', file_paths: ['app/Mail/Einladung.php'] }, // relativ: kann hier geloescht worden sein
    ]) expect(fremdesProjekt(l, k), JSON.stringify(l)).toBeNull();
  });

  it('ein Nachbar mit allgemeinem Namen nimmt dem Sachgebiet nichts weg', () => {
    const ich = repo('cachly'); repo('docs'); repo('infra'); repo('playwright');
    merkeProjekte(ich, heim);
    const k = kontext(ich);
    for (const topic of ['docs:stil', 'infra:hetzner', 'playwright:locator']) expect(fremdesProjekt({ topic }, k), topic).toBeNull();
  });

  it('ein geklontes Repo eines anderen Besitzers ist kein Projekt des Nutzers, ausser cachly ist dort eingerichtet', () => {
    const ich = repo('cachly'); repo('zustand', 'pmndrs'); const eigenes = repo('fambande', 'anderer');
    merkeProjekte(ich, heim);
    expect([...kontext(ich).fremde.keys()]).toEqual([]);
    writeFileSync(join(eigenes, '.mcp.json'), '{"mcpServers":{"cachly":{}}}');
    merkeProjekte(ich, heim);
    expect([...kontext(ich).fremde.keys()]).toEqual(['fambande']);
  });

  it('der eigene Stempel, der Stempel "mehrere" und ein umgezogenes Repo gleichen Namens gehoeren hierher', () => {
    const k = cachly();
    expect(fremdesProjekt({ topic: 'kanzlei:kunde-import', projekt: { id: k.id, name: 'cachly' } }, k)).toBeNull();
    expect(fremdesProjekt({ topic: 'fambande:x', projekt: { id: MEHRERE } }, k)).toBeNull();
    expect(fremdesProjekt({ topic: 'x:y', projekt: { id: 'p_ffffffffffffffff', name: 'cachly' } }, k)).toBeNull();
  });

  it('ein Produkt in mehreren Repos bleibt zusammen; CACHLY_PROJEKT_AUCH nimmt weitere dazu', () => {
    const ich = repo('shop-api'); repo('shop-web'); repo('lager');
    merkeProjekte(ich, heim);
    expect([...kontext(ich).fremde.keys()]).toEqual(['lager']);
    expect(fremdesProjekt({ topic: 'lager:x' }, kontext(ich))).toBe('lager');
    expect(fremdesProjekt({ topic: 'lager:x' }, kontext(ich, { env: { CACHLY_PROJEKT_AUCH: 'Lager' } }))).toBeNull();
    expect(fremdesProjekt({ topic: 'a:b', projekt: { id: 'p_1', name: 'Lager' } }, kontext(ich, { env: { CACHLY_PROJEKT_AUCH: 'Lager' } }))).toBeNull();
  });

  it('ohne Git-Projekt und mit CACHLY_PROJEKT_TRENNUNG=0 wird nicht getrennt', () => {
    const ohneGit = join(heim, 'ordner'); mkdirSync(ohneGit);
    expect(projektKontext(ohneGit, { heim, env: {} })).toBeNull();
    expect(projektKontext(repo('cachly'), { heim, env: { CACHLY_PROJEKT_TRENNUNG: '0' } })).toBeNull();
    const alle = [{ topic: 'fambande:x', projekt: { id: 'p_1', name: 'fambande' } }];
    expect(trenne(alle, null)).toEqual({ hier: alle, woanders: new Map() });
  });
});

describe('trenne, Auswege und Zaehlung', () => {
  const alle = [{ topic: 'cachly:a' }, { topic: 'fambande:b' }, { topic: 'docker:c' }, { topic: 'fambande:d' }, { topic: 'kanzlei:e' }];

  it('behaelt die Reihenfolge und nennt, was woanders liegt', () => {
    const { hier, woanders } = trenne(alle, cachly());
    expect(hier.map((l) => l.topic)).toEqual(['cachly:a', 'docker:c']);
    expect(zaehlung(woanders)).toBe('fambande 2, kanzlei-kompass 1');
  });

  it('nennt die Frage ein anderes Projekt, kommt alles in der alten Reihenfolge', () => {
    const k = cachly();
    for (const f of ['Wie war das bei Fambande?', 'login (kanzlei-kompass)', 'Kanzlei Kompass: Deploy']) {
      expect(nenntFremdes(f, k), f).toBe(true);
      expect(trenne(alle, k, f).hier).toBe(alle);
    }
    // "Kanzlei" allein ist ein gewoehnliches Wort.
    expect(nenntFremdes('Die Kanzlei hat angerufen', k)).toBe(false);
  });

  it('scope="<projekt>" zeigt die Sicht des anderen Projekts', () => {
    const k = cachly();
    expect(trenne(alle, sichtVon(k, 'fambande')).hier.map((l) => l.topic)).toEqual(['fambande:b', 'docker:c', 'fambande:d']);
    expect(sichtVon(k, 'gibt-es-nicht')).toBeNull();
  });
});

describe('Register und Stempel', () => {
  it('merkt sich Projekte ueber Ordner hinweg und schreibt nur bei Aenderung', () => {
    const ich = repo('cachly');
    merkeProjekte(ich, heim);
    const datei = join(heim, '.cachly', 'projekte.json');
    const vorher = readFileSync(datei, 'utf8');
    expect(Object.values((JSON.parse(vorher) as { projekte: object }).projekte)).toEqual(['cachly']);
    // Ein Projekt ganz woanders auf der Platte: dort lief cachly auch schon.
    const fern = join(heim, 'arbeit', 'spedilink');
    mkdirSync(join(fern, '.git'), { recursive: true });
    writeFileSync(join(fern, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:kunde/spedilink.git\n');
    merkeProjekte(fern, heim);
    expect([...kontext(ich).fremde.keys()]).toEqual(['spedilink']);
    rmSync(datei);
    writeFileSync(datei, vorher);
    merkeProjekte(ich, heim);
    expect(readFileSync(datei, 'utf8')).toBe(vorher);
  });

  it('eine kaputte Registerdatei und ein fehlender Ordner werfen nie', () => {
    mkdirSync(join(heim, '.cachly'));
    writeFileSync(join(heim, '.cachly', 'projekte.json'), '{kaputt');
    const ich = repo('cachly');
    expect(kontext(ich).fremde.size).toBe(0);
    expect(() => merkeProjekte(join(heim, 'fehlt'), heim)).not.toThrow();
  });

  it('gestempelt wird nur in einem Git-Projekt; ein zweites Projekt macht daraus "gilt ueberall"', () => {
    const a = projektStempel(repo('cachly'))!;
    const b = projektStempel(repo('fambande'))!;
    expect(a).toEqual({ id: expect.stringMatching(/^p_[0-9a-f]{16}$/), name: 'cachly' });
    const ohneGit = join(heim, 'Familie Meier'); mkdirSync(ohneGit);
    expect(projektStempel(ohneGit)).toBeUndefined();
    expect(stempelNachUpdate(a, a)).toEqual(a);
    expect(stempelNachUpdate(a, b)).toEqual({ id: MEHRERE });
    expect(stempelNachUpdate({ id: MEHRERE }, a)).toEqual({ id: MEHRERE });
    expect(stempelNachUpdate(undefined, a)).toBeUndefined();
    expect(stempelNachUpdate(a, undefined)).toEqual(a);
    expect(existsSync(join(heim, '.cachly', 'projekte.json'))).toBe(false);
  });
});
