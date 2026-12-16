import { describe, expect, it } from 'vitest';
import { TOOLS } from '../tools.js';
import { CODEMODE_WERKZEUGE, KERNWERKZEUGE, RECALL_WERKZEUGE, SCHLANK_WERKZEUGE, VERTEILER, sichtbareWerkzeuge } from '../werkzeug-auswahl.js';
import { HINWEISE, mitHinweisen } from '../werkzeug-hinweise.js';

const ALLE = TOOLS as unknown as { name: string; description?: string }[];
const beschreibung = (n: string) => ALLE.find((w) => w.name === n)?.description ?? '';

describe('Werkzeug-Hinweise: Vollstaendigkeit (Claude-Verzeichnis: title + readOnlyHint/destructiveHint je Werkzeug)', () => {
  it('JEDES Werkzeug in TOOLS hat einen Eintrag mit Titel und mindestens einem Hinweis (readOnlyHint oder destructiveHint)', () => {
    expect(ALLE.length).toBe(125);
    for (const w of ALLE) {
      const h = HINWEISE[w.name];
      expect(h, `kein Eintrag fuer ${w.name}`).toBeDefined();
      expect(typeof h.title === 'string' && h.title.trim().length > 0, `${w.name}: Titel fehlt`).toBe(true);
      expect(h.readOnlyHint === undefined && h.destructiveHint === undefined, `${w.name}: weder readOnlyHint noch destructiveHint`).toBe(false);
    }
  });

  it('der volle Katalog (CACHLY_ALLE_WERKZEUGE=1) traegt bei jedem Werkzeug annotations', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, { CACHLY_ALLE_WERKZEUGE: '1' });
    const voll = mitHinweisen(katalog);
    expect(voll.length).toBe(125);
    expect(voll.filter((w) => !w.annotations).map((w) => w.name)).toEqual([]);
  });

  it('jedes sichtbare Werkzeug aller Profile hat einen Eintrag', () => {
    const sichtbar = new Set([...KERNWERKZEUGE, ...SCHLANK_WERKZEUGE, ...RECALL_WERKZEUGE, ...CODEMODE_WERKZEUGE, VERTEILER]);
    const ohne = [...sichtbar].filter((n) => !HINWEISE[n]);
    expect(ohne).toEqual([]);
  });

  it('jeder Eintrag: Titel 1 bis 40 Zeichen, eindeutig; schreibende Werkzeuge nennen destructiveHint', () => {
    const titel = new Set<string>();
    for (const [name, h] of Object.entries(HINWEISE)) {
      expect(h.title.length, name).toBeGreaterThan(0);
      expect(h.title.length, name).toBeLessThanOrEqual(40);
      expect(titel.has(h.title), `Titel doppelt: ${h.title}`).toBe(false);
      titel.add(h.title);
      expect(typeof h.readOnlyHint, name).toBe('boolean');
      expect(typeof h.openWorldHint, name).toBe('boolean');
      if (h.readOnlyHint) {
        expect(h.destructiveHint, name).toBeUndefined();
        expect(h.idempotentHint, `${name}: idempotentHint ist bei nur lesenden Werkzeugen ohne Sinn`).toBeUndefined();
      } else expect(typeof h.destructiveHint, name).toBe('boolean');
    }
  });

  it('kein Eintrag fuer ein Werkzeug, das es nicht gibt', () => {
    const namen = new Set([...ALLE.map((w) => w.name), VERTEILER]);
    expect(Object.keys(HINWEISE).filter((n) => !namen.has(n))).toEqual([]);
  });
});

describe('Werkzeug-Hinweise: Einteilung passt zu dem, was die Werkzeuge ueber sich sagen', () => {
  it('wer "Read-only" in der Beschreibung traegt, ist readOnlyHint true', () => {
    const lesend = Object.keys(HINWEISE).filter((n) => /(^|[.)] )read-only/i.test(beschreibung(n)));
    expect(lesend.length).toBeGreaterThanOrEqual(4);
    for (const n of lesend) expect(HINWEISE[n].readOnlyHint, n).toBe(true);
  });

  it('wer ueberschreibt oder loescht, ist destructiveHint true und nie readOnly', () => {
    const zerstoerend = Object.keys(HINWEISE).filter((n) => /will overwrite|overwrites any existing|^(permanently )?delete|^revoke and|destructive and irreversible|this action is irreversible/i.test(beschreibung(n)));
    expect(zerstoerend.length).toBeGreaterThanOrEqual(8);
    for (const n of zerstoerend) {
      expect(HINWEISE[n].destructiveHint, n).toBe(true);
      expect(HINWEISE[n].readOnlyHint, n).toBe(false);
    }
  });

  it('feste Liste der zerstoerenden Werkzeuge: eine Aenderung daran ist eine bewusste Entscheidung', () => {
    const z = Object.entries(HINWEISE).filter(([, h]) => h.destructiveHint === true).map(([n]) => n).sort();
    expect(z).toEqual([
      'autopilot', 'brain_import', 'brain_resolve_conflict', 'brain_seed_starter', 'brain_set_pref', 'brain_unshare', 'cache_delete', 'cache_lock_release',
      'cache_mset', 'cache_set', 'cache_stream_set', 'cachly_tool', 'delete_instance', 'forget_context', 'global_learn',
      'madc_deliberate', 'memory_consolidate', 'remember_context', 'roadmap_update', 'set_cost_per_call',
      'team_assign_role', 'team_grant_scope',
    ]);
  });

  it('nichts, was die Beschreibung "Read-only" nennt, ist schreibend; nichts mit Schreib-Merkmal ist readOnly', () => {
    for (const w of ALLE) {
      if (/(^|[.)] )read-only/i.test(w.description ?? '')) expect(HINWEISE[w.name].readOnlyHint, w.name).toBe(true);
    }
    for (const [n, h] of Object.entries(HINWEISE)) {
      if (/^(delete|create|invite|publish|assign|set|forget|remember|unshare)_?/.test(n) && n !== 'set_cost_per_call') {
        expect(h.readOnlyHint, n).toBe(false);
      }
    }
  });

  it('idempotentHint steht nur an Werkzeugen, die schreiben', () => {
    for (const [n, h] of Object.entries(HINWEISE)) if (h.idempotentHint) expect(h.readOnlyHint, n).toBe(false);
  });

  it('Werkzeuge mit Aussenkontakt sind openWorld, rein eigene nicht', () => {
    const offen = Object.entries(HINWEISE).filter(([, h]) => h.openWorldHint).map(([n]) => n).sort();
    expect(offen).toEqual([
      'brain_contribute_signal', 'brain_discover', 'brain_import', 'brain_import_meta', 'brain_install', 'brain_marketplace',
      'brain_share', 'brain_unshare', 'cachly_tool', 'fedbrain_confirm', 'fedbrain_contribute', 'fedbrain_search',
      'import_public_brain', 'invite_member', 'publish_lesson', 'syndicate', 'syndicate_search', 'syndicate_stats',
      'syndicate_trending',
    ]);
  });

  it('das Nur-Lese-Profil (CACHLY_PROFILE=recall) ist wirklich nur lesend', () => {
    for (const n of RECALL_WERKZEUGE) expect(HINWEISE[n].readOnlyHint, n).toBe(true);
  });

  it('der Verteiler erreicht auch loeschende Werkzeuge: nie readOnly, immer destructive', () => {
    expect(HINWEISE[VERTEILER]).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
  });

  it('Lektionen schreiben gilt als hinzufuegend, weil jede Fassung im Verlauf bleibt (merkeVorfassung)', () => {
    expect(HINWEISE.learn_from_attempts).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(HINWEISE.team_learn).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

describe('mitHinweisen', () => {
  it('haengt annotations an, laesst Unbekanntes und die Eingabe unveraendert', () => {
    const ein = [{ name: 'smart_recall', description: 'x' }, { name: 'gibt_es_nicht' }];
    const kopie = JSON.parse(JSON.stringify(ein));
    const aus = mitHinweisen(ein);
    expect(aus[0].annotations).toEqual(HINWEISE.smart_recall);
    expect(aus[1]).not.toHaveProperty('annotations');
    expect(ein).toEqual(kopie);
  });

  // Gemessen 30.11.2026: 27 Werkzeuge, 33.253 -> 35.895 Zeichen JSON (+2.642, +7,9 %).
  // 02.12.2026: idempotentHint an zehn schreibenden Kernwerkzeugen, Grenze bewusst auf 2.900 gehoben.
  // Jedes Byte geht mit JEDER Anfrage mit; wer mehr will, muss diese Grenze bewusst heben.
  it('Kosten je Anfrage: der Standardkatalog waechst um hoechstens 2.900 Byte', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, {});
    const vorher = JSON.stringify(katalog).length;
    const nachher = JSON.stringify(mitHinweisen(katalog)).length;
    expect(nachher - vorher).toBeGreaterThan(0);
    expect(nachher - vorher).toBeLessThanOrEqual(2900);
  });
});
