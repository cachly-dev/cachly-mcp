import { createServer, type IncomingMessage, type Server } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * FREMDNUTZER-WAECHTER, Prozess-Teil (Eingaenge 1 und 4).
 *
 * Ein kalter Fremder hat: leeres Home-Verzeichnis, keinen Schluessel, keine
 * CACHLY_*-Umgebung. Hier laeuft ECHTE Software als eigener Prozess gegen eine
 * Attrappen-API; nichts wird importiert, nichts gemockt ausser dem Netz:
 *
 *  Eingang 4 (Hook / Auto-Einrichtung)
 *   - Hook beim ersten Sitzungsstart OHNE Schluessel, als Plugin: legt das
 *     Sofort-Test-Konto an, schreibt den Schluessel ins Home, sagt dem Nutzer,
 *     was passiert ist, und meldet sich als eigenes Werkzeug (User-Agent).
 *   - Sperrt die Gegenstelle den Sofort-Test (403 sign_in_required), steht der
 *     Befehl `autopilot` im Hinweis: keine stille Sackgasse.
 *   - Ohne --plugin und ohne Schluessel bleibt der Hook STUMM und beendet sich
 *     mit 0: ein Hook darf nie den Zug des Fremden brechen.
 *
 *  Eingang 1 (MCP, erster smart_recall)
 *   - Der Server startet kalt, nennt smart_recall in der Werkzeugliste und
 *     beantwortet den ersten Aufruf mit dem Schluessel des Fremden: der Aufruf
 *     kommt an der Gegenstelle mit Bearer-Schluessel und Instanz an, die
 *     Antwort erreicht den Aufrufer.
 *   - Ohne jeden Schluessel stuerzt der Server nicht ab und antwortet mit
 *     einem Text mit Link UND Code zur Geraete-Anmeldung (/device?code=...), also
 *     genau dem Weg, den Spec 02 im Browser weitergeht. Kein leeres Schweigen.
 */

const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
const hookEinstieg = fileURLToPath(new URL('../ambient-hook-start.ts', import.meta.url));
const serverEinstieg = fileURLToPath(new URL('../../index.ts', import.meta.url));

const FREMDE_INSTANZ = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeee01';
const FREMDER_KEY = 'cky_live_fremdernutzer0123456789';
const TEST_KEY = 'cky_trial_probe0123456789abcdef';
const GERAETE_CODE = 'WXYZ-1234';
const TEST_INSTANZ = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffff02';

interface Anfrage { methode: string; pfad: string; kopf: Record<string, string | string[] | undefined>; body: string }

let attrappe: Server;
let port = 0;
const anfragen: Anfrage[] = [];
/** Wie die Gegenstelle auf /auth/instant-trial antwortet. */
let sofortTest: 'ok' | 'anmeldung-noetig' = 'ok';

function lies(req: IncomingMessage): Promise<string> {
  return new Promise((ok) => {
    let t = '';
    req.on('data', (c: Buffer) => { t += c.toString(); });
    req.on('end', () => ok(t));
  });
}

beforeAll(async () => {
  attrappe = createServer(async (req, res) => {
    const body = await lies(req);
    const a: Anfrage = { methode: req.method ?? '', pfad: req.url ?? '', kopf: req.headers, body };
    anfragen.push(a);
    const json = (status: number, d: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(d));
    };
    // Geraete-Anmeldung wie die echte API: Code, Adresse, Takt, Frist.
    if (a.pfad === '/auth/device' && a.methode === 'POST') {
      return json(200, { device_code: 'dev-code-fremder', user_code: GERAETE_CODE, verification_uri: 'https://cachly.dev/device', interval: 5, expires_in: 1800 });
    }
    if (a.pfad === '/auth/device/token') return json(400, { error: 'authorization_pending' });
    if (a.pfad === '/auth/instant-trial') {
      if (sofortTest === 'anmeldung-noetig') return json(403, { error: 'sign_in_required' });
      return json(200, { api_key: TEST_KEY, instance_id: TEST_INSTANZ, trial_ends_at: '2027-01-01T00:00:00Z' });
    }
    if (a.pfad.startsWith('/remote-mcp')) {
      const rpc = JSON.parse(body) as { id: number; params: { name: string; arguments: { query?: string } } };
      return json(200, {
        jsonrpc: '2.0', id: rpc.id,
        result: { content: [{ type: 'text', text: `LEKTION fuer "${rpc.params.arguments.query}": erst pruefen, dann deployen.` }] },
      });
    }
    return json(200, {});
  });
  await new Promise<void>((r) => attrappe.listen(0, '127.0.0.1', r));
  port = (attrappe.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((r) => attrappe.close(() => r()));
});

/** Umgebung eines Fremden: leeres Home, nichts von cachly, nur was wir setzen. */
function fremdenUmgebung(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CACHLY_|CLAUDE_|MCP_)/.test(k)) continue;
    env[k] = v;
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    CACHLY_UPDATE_CHECK: 'false',
    CACHLY_NO_TELEMETRY: '1',
    ...extra,
  };
}

function ausfuehren(args: string[], env: NodeJS.ProcessEnv, stdin: string, fristMs = 40_000): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((ok, fehler) => {
    const kind = spawn(process.execPath, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    kind.stdout!.on('data', (d: Buffer) => { out += d.toString(); });
    kind.stderr!.on('data', (d: Buffer) => { err += d.toString(); });
    const uhr = setTimeout(() => { kind.kill('SIGKILL'); fehler(new Error(`Prozess hing. stderr: ${err.slice(0, 400)}`)); }, fristMs);
    kind.on('exit', (code) => { clearTimeout(uhr); ok({ code, out, err }); });
    kind.stdin!.end(stdin);
  });
}

const heime: string[] = [];
function neuesHome(): string {
  const d = mkdtempSync(join(tmpdir(), 'fremder-'));
  heime.push(d);
  return d;
}
afterAll(() => { for (const d of heime) rmSync(d, { recursive: true, force: true }); });

const SESSION_START = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'fremder-1' });

describe('Fremder 4: Hook und Auto-Einrichtung, kalt', () => {
  it('Plugin-Hook ohne Schluessel legt das Sofort-Test-Konto an, speichert den Schluessel, sagt es dem Nutzer', async () => {
    const home = neuesHome();
    const projekt = neuesHome();
    anfragen.length = 0;
    sofortTest = 'ok';
    const env = fremdenUmgebung(home, {
      CACHLY_API_URL: `http://127.0.0.1:${port}`,
      CLAUDE_PROJECT_DIR: projekt,
      CACHLY_STARTWISSEN: '0',
    });
    const r = await ausfuehren([tsx, hookEinstieg, 'SessionStart', '--plugin'], env, SESSION_START);
    expect(r.code, r.err).toBe(0);

    const trial = anfragen.filter((a) => a.pfad === '/auth/instant-trial');
    expect(trial, 'genau ein Sofort-Test-Aufruf').toHaveLength(1);
    // Er meldet sich als eigenes Werkzeug (Plugin), nicht als "unbekannt".
    expect(String(trial[0].kopf['user-agent'])).toMatch(/^cachly-claude-code-plugin\//);

    // Der Schluessel liegt jetzt im Home des Fremden.
    const datei = join(home, '.cachly', 'credentials.json');
    expect(existsSync(datei), 'credentials.json fehlt').toBe(true);
    expect(readFileSync(datei, 'utf8')).toContain(TEST_KEY);

    // Und der Nutzer erfaehrt es: gueltige Hook-Antwort mit Kontext-Text.
    const antwort = JSON.parse(r.out) as { hookSpecificOutput?: { hookEventName?: string; additionalContext?: string } };
    expect(antwort.hookSpecificOutput?.hookEventName).toBe('SessionStart');
    expect((antwort.hookSpecificOutput?.additionalContext ?? '').length).toBeGreaterThan(40);
  }, 60_000);

  it('Sofort-Test gesperrt: der Hinweis nennt den Befehl autopilot (keine stille Sackgasse)', async () => {
    const home = neuesHome();
    anfragen.length = 0;
    sofortTest = 'anmeldung-noetig';
    const env = fremdenUmgebung(home, {
      CACHLY_API_URL: `http://127.0.0.1:${port}`,
      CLAUDE_PROJECT_DIR: neuesHome(),
      CACHLY_STARTWISSEN: '0',
    });
    const r = await ausfuehren([tsx, hookEinstieg, 'SessionStart', '--plugin'], env, SESSION_START);
    expect(r.code, r.err).toBe(0);
    const antwort = JSON.parse(r.out) as { hookSpecificOutput?: { additionalContext?: string } };
    const text = antwort.hookSpecificOutput?.additionalContext ?? '';
    expect(text).toContain('npx -y @cachly-dev/mcp-server@latest autopilot');
    expect(existsSync(join(home, '.cachly', 'credentials.json'))).toBe(false);
  }, 60_000);

  it('ohne --plugin und ohne Schluessel: stumm, Exit 0, kein Netzaufruf', async () => {
    const home = neuesHome();
    anfragen.length = 0;
    sofortTest = 'ok';
    const env = fremdenUmgebung(home, { CACHLY_API_URL: `http://127.0.0.1:${port}`, CLAUDE_PROJECT_DIR: neuesHome() });
    const r = await ausfuehren([tsx, hookEinstieg, 'SessionStart'], env, SESSION_START);
    expect(r.code, r.err).toBe(0);
    expect(r.out.trim()).toBe('');
    expect(anfragen.filter((a) => a.pfad === '/auth/instant-trial')).toHaveLength(0);
  }, 60_000);

  it('Muell auf stdin bricht den Hook nicht: Exit 0', async () => {
    const env = fremdenUmgebung(neuesHome(), { CACHLY_API_URL: `http://127.0.0.1:${port}` });
    const r = await ausfuehren([tsx, hookEinstieg, 'UserPromptSubmit'], env, '{ das ist kein json');
    expect(r.code, r.err).toBe(0);
  }, 60_000);
});

/** Kleiner stdio-Client fuer den MCP-Server (zeilenweises JSON-RPC). */
class StdioClient {
  private puffer = '';
  private wartende = new Map<number, (m: unknown) => void>();
  private naechste = 1;
  stderr = '';
  constructor(private kind: ChildProcess) {
    kind.stdout!.on('data', (d: Buffer) => {
      this.puffer += d.toString();
      let i: number;
      while ((i = this.puffer.indexOf('\n')) >= 0) {
        const zeile = this.puffer.slice(0, i).trim();
        this.puffer = this.puffer.slice(i + 1);
        if (!zeile) continue;
        try {
          const m = JSON.parse(zeile) as { id?: number };
          if (m.id !== undefined) this.wartende.get(m.id)?.(m);
        } catch { /* keine JSON-Zeile */ }
      }
    });
    kind.stderr!.on('data', (d: Buffer) => { this.stderr += d.toString(); });
  }
  anfrage<T = Record<string, unknown>>(methode: string, params: unknown, fristMs = 40_000): Promise<T> {
    const id = this.naechste++;
    return new Promise((ok, fehler) => {
      const uhr = setTimeout(() => fehler(new Error(`${methode}: keine Antwort. stderr: ${this.stderr.slice(0, 500)}`)), fristMs);
      this.wartende.set(id, (m) => { clearTimeout(uhr); ok(m as T); });
      this.kind.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: methode, params })}\n`);
    });
  }
  melde(methode: string) {
    this.kind.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: methode })}\n`);
  }
  ende() { this.kind.kill('SIGKILL'); }
}

async function starteServer(env: NodeJS.ProcessEnv): Promise<StdioClient> {
  const kind = spawn(process.execPath, [tsx, serverEinstieg], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const c = new StdioClient(kind);
  await c.anfrage('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fremdnutzer-waechter', version: '1' } });
  c.melde('notifications/initialized');
  return c;
}

type ListeAntwort = { result?: { tools?: { name: string }[] } };
type RufAntwort = { result?: { content?: { type: string; text?: string }[]; isError?: boolean }; error?: { message?: string } };

describe('Fremder 1: MCP startet kalt, erster smart_recall', () => {
  it('mit dem Schluessel des Fremden: smart_recall erreicht die Gegenstelle mit Bearer und Instanz, die Antwort kommt an', async () => {
    const home = neuesHome();
    anfragen.length = 0;
    const env = fremdenUmgebung(home, {
      CACHLY_API_URL: `http://127.0.0.1:${port}`,
      // Andere Herkunft als die API, sonst haengt die API-Huelle ihre Koepfe an.
      CACHLY_REMOTE_MCP_URL: `http://localhost:${port}/remote-mcp`,
      CACHLY_TRANSPORT: 'https',
      CACHLY_JWT: FREMDER_KEY,
      CACHLY_BRAIN_INSTANCE_ID: FREMDE_INSTANZ,
    });
    const c = await starteServer(env);
    try {
      const liste = await c.anfrage<ListeAntwort>('tools/list', {});
      const namen = (liste.result?.tools ?? []).map((t) => t.name);
      expect(namen, 'smart_recall fehlt in der Werkzeugliste').toContain('smart_recall');

      const antwort = await c.anfrage<RufAntwort>('tools/call', {
        name: 'smart_recall',
        arguments: { query: 'deploy pruefen', instance_id: FREMDE_INSTANZ },
      }, 60_000);
      expect(antwort.error, JSON.stringify(antwort.error)).toBeUndefined();
      const text = (antwort.result?.content ?? []).map((x) => x.text ?? '').join('\n');
      expect(text).toContain('LEKTION fuer "deploy pruefen"');

      const remote = anfragen.filter((a) => a.pfad === '/remote-mcp');
      expect(remote.length, `kein Aufruf an der Gegenstelle. stderr: ${c.stderr.slice(0, 400)}`).toBeGreaterThanOrEqual(1);
      expect(remote[0].kopf.authorization).toBe(`Bearer ${FREMDER_KEY}`);
      expect(remote[0].kopf['x-cachly-instance']).toBe(FREMDE_INSTANZ);
    } finally {
      c.ende();
    }
  }, 120_000);

  it('ohne jeden Schluessel: kein Absturz, smart_recall antwortet mit einem naechsten Schritt', async () => {
    const home = neuesHome();
    anfragen.length = 0;
    sofortTest = 'anmeldung-noetig';
    const env = fremdenUmgebung(home, { CACHLY_API_URL: `http://127.0.0.1:${port}` });
    const c = await starteServer(env);
    try {
      const antwort = await c.anfrage<RufAntwort>('tools/call', { name: 'smart_recall', arguments: { query: 'erster Aufruf' } }, 60_000);
      const text = (antwort.result?.content ?? []).map((x) => x.text ?? '').join('\n') || antwort.error?.message || '';
      // Nicht leer, und sie sagt, was zu tun ist: Link UND Code, beide echt.
      expect(text.length, 'stilles Schweigen').toBeGreaterThan(40);
      expect(text).not.toContain('undefined');
      expect(text).toContain(`https://cachly.dev/device?code=${GERAETE_CODE}`);
      expect(text).toContain(`Code: **${GERAETE_CODE}**`);
    } finally {
      c.ende();
    }
  }, 120_000);
});
