import { describe, expect, it } from 'vitest';
import { Agent, createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Abgang } from '../remote-strom.js';

/** Der geordnete Abgang (remote-strom.ts) an einem echten HTTP-Server mit echten Verbindungen. */
const warte = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

async function starte(antwortNach: number): Promise<{ server: Server; url: string; abgang: Abgang }> {
  const abgang = new Abgang();
  const server = createServer((_req, res) => {
    abgang.beginne(res, () => { res.writeHead(503); res.end('neustart'); });
    setTimeout(() => { if (!res.writableEnded) res.end('fertig'); }, antwortNach).unref();
  });
  server.keepAliveTimeout = 125_000;
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, abgang };
}

function hole(url: string, agent?: Agent): Promise<{ text: string; verbindung?: string }> {
  return new Promise((gut, schlecht) => {
    get(url, { agent }, (res) => {
      let text = '';
      res.on('data', (d) => { text += String(d); });
      res.on('end', () => gut({ text, verbindung: res.headers.connection }));
      res.on('error', schlecht);
    }).on('error', schlecht);
  });
}

describe('Abgang am echten Server', () => {
  it('beantwortet alles, was schon laeuft, schliesst danach und nimmt nichts Neues an', async () => {
    const { server, url, abgang } = await starte(300);
    const agent = new Agent({ keepAlive: true });
    const laufend = Array.from({ length: 20 }, () => hole(url, agent));
    await warte(100);
    const ende = abgang.gehe(server, 5_000);
    await warte(20);
    await expect(hole(url)).rejects.toThrow(/ECONNREFUSED/);
    // Ohne "close" schickte der Proxy die naechste Anfrage ueber dieselbe Verbindung in den endenden Prozess.
    expect(await Promise.all(laufend)).toEqual(Array(20).fill({ text: 'fertig', verbindung: 'close' }));
    expect(await ende).toBe(0);
    agent.destroy();
  });

  it('wartet nicht auf Verbindungen im Leerlauf', async () => {
    const { server, url, abgang } = await starte(0);
    const agent = new Agent({ keepAlive: true });
    await hole(url, agent);
    const t0 = Date.now();
    expect(await abgang.gehe(server, 5_000)).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1_000);
    agent.destroy();
  });

  it('antwortet nach der Frist klar auf das, was nie fertig wird, und zaehlt es', async () => {
    const { server, url, abgang } = await starte(60_000);
    const haengt = hole(url);
    await warte(50);
    expect(await abgang.gehe(server, 200)).toBe(1);
    expect((await haengt).text).toBe('neustart');
  });
});
