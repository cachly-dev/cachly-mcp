/**
 * Paritaet mit dem bewiesenen Regelkern (cortex-rs/crates/cachly-policy-kernel).
 *
 * Zwei Wege:
 *   1. Der Kern als WebAssembly beantwortet jeden Fall des Vertrags wie der Rust-Bau. Ist das WASM veraltet, wird das rot.
 *   2. Die Funktionen des Produkts geben auf dieselben und auf viele weitere Eingaben dieselbe Antwort wie der Kern.
 *
 * Das Produkt laedt das WASM nicht. Es bleibt bei seinem eigenen Code, hier wird nur verglichen.
 *
 * Neu erzeugen: siehe tests/contract.rs in der Crate.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kuerzeAnWortgrenze } from '../kuerzen.js';
import { raumGruppe, raumPrivat } from '../raeume.js';
import { normalisiereZeit } from '../zeit-normalisieren.js';

interface Scope { env: number; places: string[]; services: string[]; files: string[] }
interface Fact { tenant: string; entity: string; seq: string; scope: Scope }
interface Contract {
  version: number;
  tenant_tags: [string, boolean][];
  private_rooms: [string, string][];
  group_rooms: [string, string][];
  room_holds: [string, string, boolean][];
  scopes: { name: string; a: Scope; b: Scope; separate: boolean }[];
  displace: { name: string; new: Fact; old: Fact; may: boolean }[];
  utf8_cut: [string, number, number][];
  utf16_cut: [string, number, number][];
  month_before: [number, number, number][];
  date_months_before: [number, number, number][];
  date_days_before: [number, number, number][];
  acl: {
    name: string;
    user: { flags: string[]; passwords: string[]; commands: string; keys: string; channels: string; selectors: number };
    wanted: { password: string; commands: string; keys: string };
    match: boolean;
  }[];
  receipts: { key: string; body: string; seal: string | null; seq: string }[];
}

const datei = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const vertrag = JSON.parse(datei('policy-kernel.json').toString('utf8')) as Contract;

type Zahl = (...args: (number | bigint)[]) => number;
const { instance } = await WebAssembly.instantiate(datei('policy-kernel.wasm'), {});
const wasm = instance.exports as unknown as { memory: WebAssembly.Memory } & Record<`cpk_${string}`, Zahl>;

/** Legt die Eingaben in den Speicher des Kerns, ruft `f` mit ihren Adressen auf und raeumt auf. */
function mit<T>(eingaben: Uint8Array[], f: (...zeiger: number[]) => T): T {
  const laengen = eingaben.map((b) => Math.max(1, b.length));
  const zeiger = laengen.map((n) => wasm.cpk_alloc(n));
  try {
    expect(zeiger).not.toContain(0);
    eingaben.forEach((b, i) => new Uint8Array(wasm.memory.buffer).set(b, zeiger[i]));
    return f(...zeiger);
  } finally {
    zeiger.forEach((p, i) => wasm.cpk_free(p, laengen[i]));
  }
}
const lies = (p: number, n: number) => Buffer.from(new Uint8Array(wasm.memory.buffer, p, n));

const utf8 = (s: string) => Buffer.from(s, 'utf8');
const hex = (s: string) => Buffer.from(s, 'hex');
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
/** Das Format aus cachly-policy-kernel/src/wire.rs. */
const text = (s: string) => { const b = utf8(s); const n = Buffer.alloc(2); n.writeUInt16LE(b.length); return Buffer.concat([n, b]); };
const liste = (l: string[]) => Buffer.concat([Buffer.from([l.length]), ...l.map(text)]);
const bereich = (s: Scope) => Buffer.concat([u32(s.env), liste(s.places), liste(s.services), liste(s.files)]);
const fakt = (f: Fact) => Buffer.concat([text(f.tenant), text(f.entity), u64(BigInt(f.seq)), bereich(f.scope)]);

const utf8Schnitt = (s: string, max: number) => { const b = utf8(s); return mit([b], (p) => wasm.cpk_utf8_cut(p, b.length, max)); };
const utf16Schnitt = (s: string, max: number) => mit([Buffer.from(s, 'utf16le')], (p) => wasm.cpk_utf16_cut(p, s.length, max));
const raum = (ruf: (out: number) => number) => mit([new Uint8Array(31)], (out) => { expect(ruf(out)).toBe(1); return lies(out, 31).toString('latin1'); });
const kontoRaum = (id: string) => mit([hex(id.replace(/-/g, ''))], (p) => raum((out) => wasm.cpk_private_room(p, out)));
const gruppenRaum = (name: string) => mit([utf8(name)], (p) => raum((out) => wasm.cpk_group_room(p, utf8(name).length, out)));
function liegtIn(praefix: string, schluessel: string): boolean {
  const art = praefix[12] === 'p' ? 0 : 1;
  const k = utf8(schluessel);
  return mit([k], (p) => wasm.cpk_room_holds(art, BigInt.asIntN(64, BigInt(`0x${praefix.slice(14, 30)}`)), p, k.length)) === 1;
}

/** Fester Startwert: jeder Lauf prueft dieselben Eingaben. */
function zufall(saat: number): (n: number) => number {
  let s = saat;
  return (n) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

/** Alle Faelle eines Abschnitts; die Meldung nennt die ersten falschen. */
function alle<F>(faelle: F[], falsch: (f: F) => boolean): void {
  expect(faelle.length).toBeGreaterThan(5);
  expect(faelle.filter(falsch).slice(0, 5)).toEqual([]);
}

describe('der Kern als WebAssembly beantwortet den Vertrag wie in Rust', () => {
  it('Fassung', () => {
    expect(wasm.cpk_abi_version()).toBe(1);
    expect(vertrag.version).toBe(1);
  });
  it('Mandanten und Raeume', () => {
    alle(vertrag.tenant_tags, ([t, ok]) => { const b = utf8(t); return mit([b], (p) => wasm.cpk_tenant_tag_is_valid(p, b.length)) !== Number(ok); });
    alle(vertrag.private_rooms, ([id, praefix]) => kontoRaum(id) !== praefix);
    alle(vertrag.group_rooms, ([name, praefix]) => gruppenRaum(name) !== praefix);
    alle(vertrag.room_holds, ([praefix, k, drin]) => liegtIn(praefix, k) !== drin);
  });
  it('Geltungsbereich und Schreib-Waechter', () => {
    const frage = (ruf: Zahl, b: Buffer) => mit([b], (p) => ruf(p, b.length));
    alle(vertrag.scopes, (f) => frage(wasm.cpk_scopes_are_separate, Buffer.concat([bereich(f.a), bereich(f.b)])) !== Number(f.separate));
    alle(vertrag.displace, (f) => frage(wasm.cpk_may_displace, Buffer.concat([fakt(f.new), fakt(f.old)])) !== Number(f.may));
    // Ein Rest am Ende oder ein fehlendes Byte ist ein Fehler, kein Nein.
    const ganz = Buffer.concat([bereich(vertrag.scopes[0].a), bereich(vertrag.scopes[0].b)]);
    expect(frage(wasm.cpk_scopes_are_separate, Buffer.concat([ganz, Buffer.from([0])]))).toBe(-1);
    expect(frage(wasm.cpk_scopes_are_separate, ganz.subarray(0, -1))).toBe(-1);
  });
  it('Schnitt und Kalender', () => {
    alle(vertrag.utf8_cut, ([s, max, n]) => utf8Schnitt(s, max) !== n);
    alle(vertrag.utf16_cut, ([s, max, n]) => utf16Schnitt(s, max) !== n);
    alle(vertrag.month_before, ([m, n, soll]) => wasm.cpk_month_before(m, n) !== soll);
    alle(vertrag.date_months_before, ([d, n, soll]) => wasm.cpk_date_months_before(d, n) !== soll);
    alle(vertrag.date_days_before, ([d, n, soll]) => wasm.cpk_date_days_before(d, n) !== soll);
  });
  it('ACL und Loeschnachweis', () => {
    alle(vertrag.acl, ({ user: u, wanted: w, match }) => {
      const b = Buffer.concat([
        liste(u.flags), liste(u.passwords), text(u.commands), text(u.keys), text(u.channels), u32(u.selectors),
        text(w.password), text(w.commands), text(w.keys),
      ]);
      return mit([b], (p) => wasm.cpk_acl_matches(p, b.length)) !== Number(match);
    });
    alle(vertrag.receipts, (f) => {
      const [key, body] = [hex(f.key), hex(f.body)];
      const siegel = mit([key, body, new Uint8Array(32)], (k, b, out) =>
        (wasm.cpk_receipt_seal(k, key.length, b, out) === 1 ? lies(out, 32).toString('hex') : null));
      return siegel !== f.seal;
    });
  });
});

describe('das Produkt antwortet wie der Kern', () => {
  it('Raeume: gleiche Praefixe, und kein Schluessel eines Kontos liegt im Raum eines anderen', () => {
    alle(vertrag.private_rooms, ([id, praefix]) => raumPrivat(id) !== praefix);
    alle(vertrag.group_rooms, ([name, praefix]) => raumGruppe(name) !== praefix);
    const z = zufall(1);
    const konten = Array.from({ length: 60 }, () => Array.from({ length: 32 }, () => z(16).toString(16)).join(''));
    for (const a of konten) {
      expect(raumPrivat(a)).toBe(kontoRaum(a));
      for (const b of konten) expect(liegtIn(raumPrivat(a), `${raumPrivat(b)}k:ctx:x`)).toBe(a === b);
    }
  });

  it('kuerzeAnWortgrenze schneidet einen Text ohne Leerraum genau dort, wo der Kern schneidet', () => {
    const zeichen = ['a', 'Z', 'ä', '€', '語', '🦀', '👩', '\uffff', '\u{10ffff}'];
    const z = zufall(2);
    for (let i = 0; i < 4000; i++) {
      const s = Array.from({ length: 1 + z(12) }, () => zeichen[z(zeichen.length)]).join('');
      const max = 2 + z(s.length + 2);
      const soll = s.length <= max ? s : `${s.slice(0, utf16Schnitt(s, max - 1))}…`;
      expect(kuerzeAnWortgrenze(s, max)).toBe(soll);
    }
  });

  it('kuerzeAnWortgrenze laesst nie ein halbes Zeichen stehen und wird nie zu lang', () => {
    const zeichen = ['a', 'ä', '🦀', '👩\u200d👧', ' ', '\n', '.', '–'];
    const z = zufall(3);
    for (let i = 0; i < 4000; i++) {
      const s = Array.from({ length: 1 + z(20) }, () => zeichen[z(zeichen.length)]).join('');
      const max = 2 + z(20);
      const kurz = kuerzeAnWortgrenze(s, max);
      expect(kurz.length).toBeLessThanOrEqual(max);
      // Ein halbes Zeichen wird beim Kodieren zu U+FFFD und kaeme anders zurueck.
      expect(utf8(kurz).toString('utf8')).toBe(kurz);
    }
  });

  it('Monate und Tage zurueck: jeder Tag von 2023 bis 2028, dazu 1 bis 999 zurueck', () => {
    const iso = (n: number) => `${Math.floor(n / 10000)}-${String(Math.floor(n / 100) % 100).padStart(2, '0')}-${String(n % 100).padStart(2, '0')}`;
    const isoMonat = (n: number) => `${Math.floor(n / 100)}-${String(n % 100).padStart(2, '0')}`;
    const z = zufall(4);
    let tage = 0;
    for (const d = new Date(2023, 0, 1, 12); d.getFullYear() < 2029; d.setDate(d.getDate() + 1)) {
      const monat = d.getFullYear() * 100 + d.getMonth() + 1;
      const tag = monat * 100 + d.getDate();
      const n = 1 + z(999);
      expect(normalisiereZeit('last month', d)).toBe(`last month (${isoMonat(wasm.cpk_month_before(monat, 1))})`);
      expect(normalisiereZeit(`vor ${n} Monaten`, d)).toBe(`vor ${n} Monaten (${isoMonat(wasm.cpk_month_before(monat, n))})`);
      expect(normalisiereZeit('gestern', d)).toBe(`gestern (${iso(wasm.cpk_date_days_before(tag, 1))})`);
      expect(normalisiereZeit(`vor ${n} Tagen`, d)).toBe(`vor ${n} Tagen (${iso(wasm.cpk_date_days_before(tag, n))})`);
      tage++;
    }
    expect(tage).toBe(2192);
  });

  it('das Siegel eines Loeschnachweises ist HMAC-SHA256, wie Node es rechnet, und die Kette haengt zusammen', () => {
    for (const f of vertrag.receipts.filter((x) => x.seal)) {
      expect(createHmac('sha256', hex(f.key)).update(hex(f.body)).digest('hex')).toBe(f.seal);
    }
    const kette = vertrag.receipts.slice(0, 8);
    const pruefe = (i: number, vorher: number | null) => {
      const [f, v] = [kette[i], vorher === null ? null : kette[vorher]];
      const ein = [f.key, f.body, f.seal!, ...(v ? [v.body, v.seal!] : [])].map(hex);
      return mit(ein, (k, b, s, vb = 0, vs = 0) => wasm.cpk_receipt_verify(k, 32, b, s, vb, vs));
    };
    kette.forEach((_, i) => expect(pruefe(i, i === 0 ? null : i - 1)).toBe(1));
    expect(pruefe(3, 1)).toBe(0); // eine Zeile fehlt
    expect(pruefe(3, null)).toBe(0); // der Anfang fehlt
  });
});
