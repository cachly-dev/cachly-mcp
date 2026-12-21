/**
 * Den Code-Index wieder loeschen: BEIDE Kopien.
 *
 * index_project legt jeden Auszug zweimal ab: im Wortindex (`cachly:idx:<datei>`)
 * und im semantischen Speicher (Eintrag beim Server, seine Kennung steht in
 * `<namensraum>:val:<id>`). `cache_delete` erreicht nur die erste Kopie.
 *
 * Geloescht wird nur, was index_project geschrieben hat: ein Eintrag, dessen
 * Text mit der Zeile `File: <datei>` beginnt und dessen Wert-Schluessel genau
 * diese Datei nennt oder schon fehlt.
 */
import type { Redis } from 'ioredis';

export interface IndexLoeschen {
  redis: Pick<Redis, 'scan' | 'get' | 'del'>;
  /** Basisadresse des semantischen Speichers (`.../v1/sem/<token>`) oder null. */
  vektor: string | null;
  namespace: string;
  /** false = nur auflisten. */
  loeschen: boolean;
  zeile: (text: string) => void;
}

interface Eintrag { id: string; datei: string }

/** Eine Anfrage; bei 429 warten, wie der Server sagt (Bremse je Minute), hoechstens fuenfmal. */
async function anfrage(ziel: string, methode: string, zeile: IndexLoeschen['zeile']): Promise<Response> {
  for (let versuch = 0; ; versuch++) {
    const r = await fetch(ziel, { method: methode, signal: AbortSignal.timeout(15_000) });
    if (r.status !== 429 || versuch >= 5) return r;
    const sekunden = Math.min(Number(r.headers.get('retry-after') ?? 60) || 0, 120);
    zeile(`Rate limit of your plan: waiting ${sekunden} s ...`);
    await new Promise((fertig) => setTimeout(fertig, sekunden * 1000));
  }
}

async function alleSchluessel(redis: IndexLoeschen['redis'], muster: string): Promise<string[]> {
  const alle = new Set<string>();
  let zeiger = '0';
  do {
    const [weiter, teil] = await redis.scan(zeiger, 'MATCH', muster, 'COUNT', 500);
    for (const k of teil) alle.add(k);
    zeiger = weiter;
  } while (zeiger !== '0');
  return [...alle];
}

/** Die Eintraege des Index im semantischen Speicher, Seite fuer Seite. */
async function vektorEintraege(o: IndexLoeschen): Promise<Eintrag[]> {
  if (!o.vektor) return [];
  const treffer: Eintrag[] = [];
  const gesehen = new Set<string>();
  for (let ab = 0; ;) {
    const r = await anfrage(`${o.vektor}/entries?namespace=${encodeURIComponent(o.namespace)}&limit=1000&offset=${ab}`, 'GET', o.zeile);
    if (!r.ok) throw new Error(`the semantic store answered HTTP ${r.status}`);
    const seite = ((await r.json()) as { data?: { id?: string; prompt?: string }[] | null }).data ?? [];
    const neue = seite.filter((e) => e.id && !gesehen.has(e.id));
    if (neue.length === 0) return treffer;
    ab += seite.length;
    for (const e of neue) {
      gesehen.add(e.id!);
      const datei = /^File: ([^\n]+)\n/.exec(e.prompt ?? '')?.[1];
      if (!datei) continue;
      const wert = await o.redis.get(`${o.namespace}:val:${e.id}`);
      if (wert === null || wert === datei) treffer.push({ id: e.id!, datei });
    }
  }
}

/** Listet oder loescht den Code-Index. Liefert den Exit-Code. */
export async function entferneIndex(o: IndexLoeschen): Promise<number> {
  let eintraege: Eintrag[];
  let schluessel: string[];
  try {
    schluessel = await alleSchluessel(o.redis, 'cachly:idx:*');
    eintraege = await vektorEintraege(o);
  } catch (fehler) {
    o.zeile(`Could not list the code index: ${(fehler as Error).message}. Nothing was removed. Please run the command again.`);
    return 1;
  }
  const woerter = schluessel.filter((k) => !k.startsWith('cachly:idx:hash:')).map((k) => k.slice('cachly:idx:'.length));
  const dateien = [...new Set([...woerter, ...eintraege.map((e) => e.datei)])].sort();
  if (dateien.length === 0 && schluessel.length === 0) {
    o.zeile('This Brain has no code index. Nothing to remove.');
    return 0;
  }

  if (!o.loeschen) {
    o.zeile(`Code index of this Brain: ${dateien.length} file(s), ${woerter.length} keyword and ${eintraege.length} semantic copies.`);
    for (const d of dateien) o.zeile(`  ${d}`);
    o.zeile('');
    o.zeile('Nothing was removed. To remove both copies of all these files:');
    o.zeile('  npx -y @cachly-dev/mcp-server@latest unindex --yes');
    o.zeile('Lessons, memories and other entries stay. A project is indexed again the next time the index runs there.');
    return 0;
  }

  // Erst die Vektoren, dann die Stichwoerter: bricht der Lauf ab, findet der naechste alles wieder.
  let semantisch = 0;
  const liegen: string[] = [];
  try {
    for (const e of eintraege) {
      const r = await anfrage(`${o.vektor}/entries/${encodeURIComponent(e.id)}`, 'DELETE', o.zeile);
      if (!r.ok && r.status !== 404) { liegen.push(`${e.datei} (HTTP ${r.status})`); continue; }
      await o.redis.del(`${o.namespace}:val:${e.id}`);
      semantisch++;
    }
    for (let i = 0; i < schluessel.length; i += 500) await o.redis.del(...schluessel.slice(i, i + 500));
  } catch (fehler) {
    o.zeile(`Stopped after ${semantisch} semantic copies: ${(fehler as Error).message}. Run the command again to remove the rest.`);
    return 1;
  }
  o.zeile(`Removed ${woerter.length} keyword and ${semantisch} semantic copies. Lessons, memories and other entries stay.`);
  if (liegen.length === 0) return 0;
  o.zeile(`${liegen.length} semantic copies could not be removed. Run the command again:`);
  for (const l of liegen) o.zeile(`  ${l}`);
  return 1;
}
