import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent } from 'node:http';
import { connect, createServer, type AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Redis } from 'ioredis';
import {
  BEIDE, INSTANZ, KOPF, SCHLUESSEL, frage, rpc, startePruefstand, valkeyLeitung, werkzeug, type ApiHaken, type Pruefstand,
} from './helfer/remote-prozess.js';

/*
 * Vertrag des Remote-Servers mit seinen Clients (23.12.2026), siehe remote-strom.ts.
 *
 * Der echte Prozess gegen eine Attrappen-API; die fuenf Kernwerkzeuge dazu gegen
 * einen echten Valkey (CACHLY_TEST_VALKEY_URL, in der CI Pflicht), aufgerufen mit
 * dem Client des MCP-SDK, also so, wie Editoren den Server ansprechen.
 *
 * Gemessen vor der Aenderung: 24 s ohne ein Byte auf dem Antwortstrom, GET /mcp
 * offen ohne Ende, ruhende Verbindung nach 6 s zu, SIGTERM riss die Antwort ab.
 */

const ADRESSE = process.env.CACHLY_TEST_VALKEY_URL ?? '';
const PFLICHT = process.env.CACHLY_ECHTER_SPEICHER_PFLICHT === '1';
/** Eigene Datenbank: echter-speicher.sichtbarkeit.test.ts verlangt eine leere 0. */
const DB = 9;
const LESEN = { action: 'read', as: 'claude' };

/** Die API braucht fuer das Postfach `ms`. */
const langsam = (ms: number): ApiHaken => (req, res) => {
  if (!req.url?.includes('/postfach')) return false;
  setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"nachrichten":[]}'); }, ms);
  return true;
};
const antwortet = (status: number, koepfe: Record<string, string> = {}, mal = Infinity): ApiHaken => {
  let n = 0;
  return (req, res) => {
    if (!req.url?.includes('/postfach') || n++ >= mal) return false;
    res.writeHead(status, { 'Content-Type': 'application/json', ...koepfe }); res.end('{"error":"probe"}');
    return true;
  };
};

describe('Remote-Vertrag: Transport', () => {
  let p: Pruefstand;
  beforeAll(async () => { p = await startePruefstand({ env: { CACHLY_STROM_HERZ_MS: '200', CACHLY_WERKZEUG_FRIST_MS: '3000' } }); }, 60_000);
  afterAll(async () => { await p?.stopp(); });

  it('langsames Werkzeug: Lebenszeichen, dann die Antwort', async () => {
    p.setzeHaken(langsam(1500));
    const a = await werkzeug(p, 'agent_inbox', LESEN);
    expect(a.stuecke.filter((s) => s.text === ': ping\n\n').length).toBeGreaterThanOrEqual(5);
    expect(a.koepfe['x-accel-buffering']).toBe('no');
    expect(rpc(a, 1)?.result?.content?.[0].text).toContain('No unread messages');
    expect(a.abgerissen).toBe(false);
  });

  it('ein Proxy, der nach 700 ms Stille kappt, laesst ein Werkzeug von 2 s durch', async () => {
    p.setzeHaken(langsam(2000));
    const proxy = createServer((ein) => {
      const aus = connect(p.port, '127.0.0.1');
      for (const [a, b] of [[ein, aus], [aus, ein]] as const) {
        a.setTimeout(700, () => { ein.destroy(); aus.destroy(); });
        a.on('error', () => b.destroy()); a.pipe(b);
      }
    });
    await new Promise<void>((r) => { proxy.listen(0, '127.0.0.1', r); });
    try {
      const a = await frage((proxy.address() as AddressInfo).port, 'POST', '/mcp', KOPF,
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_inbox', arguments: LESEN } });
      expect(a.abgerissen).toBe(false);
      expect(rpc(a, 1)?.result).toBeDefined();
    } finally { proxy.close(); }
  });

  it('einfaches JSON (Client ohne text/event-stream) bleibt sauberes JSON ohne Lebenszeichen', async () => {
    p.setzeHaken(langsam(700));
    const a = await werkzeug(p, 'agent_inbox', LESEN, 'j', { ...KOPF, Accept: 'application/json' });
    expect(a.koepfe['content-type']).toContain('application/json');
    expect((JSON.parse(a.text) as { id: unknown }).id).toBe('j');
  });

  it('haengendes Werkzeug: klare Antwort nach der Frist statt offener Verbindung', async () => {
    p.setzeHaken((req) => !!req.url?.includes('/postfach'));
    const a = await werkzeug(p, 'agent_inbox', LESEN);
    expect(a.ms).toBeLessThan(4500);
    expect(rpc(a, 1)?.result?.isError).toBe(true);
    expect(rpc(a, 1)?.result?.content?.[0].text).toContain('did not finish within 3 s');
  });

  it('GET /mcp: 405 mit Allow statt eines Stroms, der nie etwas liefert', async () => {
    const a = await frage(p.port, 'GET', '/mcp', { ...KOPF, Accept: 'text/event-stream' }, undefined, undefined, 3000);
    expect(a.status).toBe(405);
    expect(a.koepfe.allow).toContain('POST');
  });

  it('GET /mcp ohne Anmeldung: weiter 401 mit WWW-Authenticate', async () => {
    const a = await frage(p.port, 'GET', '/mcp', { Accept: 'text/event-stream' });
    expect(a.status).toBe(401);
    expect(a.koepfe['www-authenticate']).toContain('resource_metadata');
  });

  it('ruhende Verbindung ueberlebt 7 s (Node schloss sie nach 6 s)', async () => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      await frage(p.port, 'GET', '/health', {}, undefined, agent);
      const leitung = Object.values(agent.freeSockets)[0]?.[0];
      await new Promise((r) => setTimeout(r, 7000));
      expect(leitung?.destroyed).toBe(false);
    } finally { agent.destroy(); }
  });

  it('/ready sagt, ob die API erreichbar ist; /health bleibt davon unberuehrt', async () => {
    p.setzeHaken((req, res) => { if (req.url !== '/health') return false; res.writeHead(200); res.end('{}'); return true; });
    expect((await frage(p.port, 'GET', '/ready', {})).status).toBe(200);
    p.setzeHaken((req, res) => { if (req.url !== '/health') return false; res.writeHead(503); res.end(); return true; });
    const a = await frage(p.port, 'GET', '/ready', {});
    expect([a.status, (JSON.parse(a.text) as { status: string }).status]).toEqual([503, 'api-unreachable']);
    expect((await frage(p.port, 'GET', '/health', {})).status).toBe(200);
  });
});

describe('Remote-Vertrag: klare Fehler und Selbstheilung', () => {
  let p: Pruefstand;
  beforeAll(async () => { p = await startePruefstand(); }, 60_000);
  afterAll(async () => { await p?.stopp(); });
  const fehler = async (): Promise<string> => rpc(await werkzeug(p, 'agent_inbox', LESEN), 1)?.error?.message ?? '';

  it('429 der API: Wartezeit genannt, keine neue Anmeldung verlangt', async () => {
    p.setzeHaken(antwortet(429, { 'Retry-After': '17' }));
    expect(await fehler()).toMatch(/429[\s\S]*Rate limit reached\. Wait 17 s[\s\S]*no new sign-in/);
  });

  it('ein einzelnes 502 beim Lesen heilt der Server selbst', async () => {
    p.setzeHaken(antwortet(502, {}, 1));
    expect(rpc(await werkzeug(p, 'agent_inbox', LESEN), 1)?.result?.content?.[0].text).toContain('No unread messages');
  });

  it('Schreiben wird nach 502 NICHT wiederholt (sonst doppelte Post)', async () => {
    p.setzeHaken(antwortet(502));
    p.apiAufrufe.length = 0;
    const a = await werkzeug(p, 'agent_inbox', { action: 'send', to: 'cursor', as: 'claude', message: 'hallo' });
    expect(rpc(a, 1)?.error?.message).toMatch(/briefly unavailable/);
    expect(p.apiAufrufe.filter((z) => z.startsWith('POST') && z.includes('/postfach'))).toHaveLength(1);
  });

  it('Schluessel mitten in der Sitzung widerrufen: klarer Satz, die naechste Anfrage bekommt HTTP 401', async () => {
    p.setzeHaken((_req, res) => { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"revoked"}'); return true; });
    const text = await fehler();
    expect(text).toMatch(/sign-in or API key expired or was revoked/);
    expect(text).not.toMatch(/CACHLY_JWT/);
    const a = await werkzeug(p, 'agent_inbox', LESEN, 77);
    expect(a.status).toBe(401);
    expect(a.koepfe['www-authenticate']).toContain('invalid_token');
    expect(rpc(a, 77)?.error?.message).toMatch(/rejected/); // die ID der Anfrage, nicht null
  });

  it('API ganz weg: 502 mit Retry-After und ID, kein nackter 500er', async () => {
    p.setzeHaken((_req, res) => { res.destroy(); return true; });
    const a = await werkzeug(p, 'agent_inbox', LESEN, 'x', { ...KOPF, Authorization: 'Bearer cky_live_BBBBBBBBBBBBBBBBBBBB' });
    expect([a.status, a.koepfe['retry-after']]).toEqual([502, '5']);
    expect(rpc(a, 'x')?.error?.message).toMatch(/not reachable right now/);
  });
});

describe('Remote-Vertrag: Neustart mitten in der Arbeit (SIGTERM)', () => {
  it('eine Anfrage, die noch fertig wird, bekommt ihre Antwort; danach endet der Prozess sauber', async () => {
    const p = await startePruefstand();
    try {
      p.setzeHaken(langsam(1500));
      const laeuft = werkzeug(p, 'agent_inbox', LESEN, 7);
      await new Promise((r) => setTimeout(r, 500));
      p.kind.kill('SIGTERM');
      const a = await laeuft;
      expect(a.abgerissen).toBe(false);
      expect(rpc(a, 7)?.result?.content?.[0].text).toContain('No unread messages');
      expect(await p.ende).toBe(0);
    } finally { await p.stopp(); }
  }, 60_000);

  it('was nicht mehr fertig wird, endet mit einer Antwort: SSE, JSON und die Epoche 2026-07-28', async () => {
    const p = await startePruefstand({ env: { CACHLY_ABGANG_FRIST_MS: '500' } });
    try {
      p.setzeHaken((req) => !!req.url?.includes('/postfach'));
      const neu = {
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'agent_inbox', arguments: LESEN, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'probe', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } },
      };
      const laeuft = [
        werkzeug(p, 'agent_inbox', LESEN, 1),
        werkzeug(p, 'agent_inbox', LESEN, 2, { ...KOPF, Accept: 'application/json' }),
        frage(p.port, 'POST', '/mcp', { ...KOPF, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'agent_inbox' }, neu),
      ];
      await new Promise((r) => setTimeout(r, 700));
      p.kind.kill('SIGTERM');
      for (const [i, a] of (await Promise.all(laeuft)).entries()) {
        expect(a.abgerissen, `Anfrage ${i + 1}`).toBe(false);
        expect(rpc(a, i + 1)?.error?.message, `Anfrage ${i + 1}: ${a.text}`).toMatch(/is restarting/);
      }
      expect(await p.ende).toBe(0);
    } finally { await p.stopp(); }
  }, 60_000);
});

describe('Kernwerkzeuge gegen echten Valkey', () => {
  it.runIf(PFLICHT)('die Adresse des echten Speichers ist gesetzt', () => { expect(ADRESSE).not.toBe(''); });

  describe.runIf(ADRESSE)('mit dem Client des MCP-SDK', () => {
    let p: Pruefstand; let leitung: { port: number; zu: () => void }; let client: Client;
    const fehler: Error[] = [];
    const leere = async (): Promise<void> => {
      const r = new Redis(ADRESSE, { db: DB });
      await r.flushdb();
      await r.quit();
    };
    const rufe = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, JSON.stringify(r)).not.toBe(true);
      return (r.content as { text: string }[])[0].text;
    };
    beforeAll(async () => {
      await leere();
      leitung = await valkeyLeitung(ADRESSE, DB);
      p = await startePruefstand({ valkeyPort: leitung.port });
      client = new Client({ name: 'vertrag', version: '1' });
      client.onerror = (e) => { fehler.push(e); };
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${p.port}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${SCHLUESSEL}` } },
      }));
    }, 60_000);
    afterAll(async () => { await client?.close(); await p?.stopp(); leitung?.zu(); await leere(); });

    it('tools/list nennt alle fuenf', async () => {
      const namen = (await client.listTools()).tools.map((t) => t.name);
      expect(namen).toEqual(expect.arrayContaining(['session_start', 'smart_recall', 'remember_context', 'learn_from_attempts', 'agent_inbox']));
    });

    it('session_start gibt die Uebersicht', async () => {
      expect(await rufe('session_start', { focus: 'Vertrag' })).toContain('Session Briefing');
    });

    it('learn_from_attempts, danach findet smart_recall die Lektion', async () => {
      const text = await rufe('learn_from_attempts', { topic: 'deploy:vertrag-probe', outcome: 'success', what_worked: 'Zuerst den neuen Container starten, dann den Verkehr umschalten' });
      expect(text).toContain('deploy:vertrag-probe');
      expect(await rufe('smart_recall', { query: 'deploy Container starten Verkehr umschalten' })).toContain('Zuerst den neuen Container starten');
    });

    it('remember_context, danach liefert recall_context den Text', async () => {
      await rufe('remember_context', { key: 'vertrag', content: 'Stand: Schritt 3 von 5' });
      expect(await rufe('recall_context', { key: 'vertrag' })).toContain('Schritt 3 von 5');
    });

    it('agent_inbox: gesendet von claude, gelesen von cursor', async () => {
      expect(await rufe('agent_inbox', { action: 'send', to: 'cursor', as: 'claude', message: 'Bitte PR ansehen' })).toContain('saved');
      expect(await rufe('agent_inbox', { action: 'read', as: 'cursor' })).toContain('Bitte PR ansehen');
    });

    it('fehlendes Pflichtfeld: ein Satz, kein Absturz', async () => {
      const r = await client.callTool({ name: 'remember_context', arguments: { key: 'x' } });
      expect(r.isError).toBe(true);
      expect((r.content as { text: string }[])[0].text).toContain('content');
    });

    it('Verbindung zum Brain weg: der naechste Aufruf baut sie neu auf', async () => {
      leitung.zu();
      const port = leitung.port;
      leitung = await valkeyLeitung(ADRESSE, DB, port);
      expect(await rufe('recall_context', { key: 'vertrag' })).toContain('Schritt 3 von 5');
    });

    it('der SDK-Client hat bei alldem keinen Transportfehler gesehen', () => {
      expect(fehler.map(String)).toEqual([]);
    });

    // Kopfzeilen, wie die Clients sie senden (belegt in http-accept.ts, zwei-epochen.ts, https-fallback.ts).
    it.each([
      ['Claude Code, Cursor, Antigravity: beide Typen', { Accept: BEIDE, 'MCP-Protocol-Version': '2025-06-18' }],
      ['Codex, Hermes: Reihenfolge umgekehrt, ohne Versionskopf', { Accept: 'text/event-stream, application/json' }],
      ['OpenClaw: nur JSON', { Accept: 'application/json' }],
      ['ganz ohne Accept', {}],
    ])('%s', async (_name, koepfe) => {
      const a = await werkzeug(p, 'recall_context', { key: 'vertrag', instance_id: INSTANZ }, 9, { 'Content-Type': 'application/json', Authorization: `Bearer ${SCHLUESSEL}`, ...koepfe } as Record<string, string>);
      expect(rpc(a, 9)?.result?.content?.[0].text, a.text).toContain('Schritt 3 von 5');
    });
  });
});
