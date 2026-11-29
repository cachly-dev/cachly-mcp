// Erster Aufbau der Verbindung zum Brain — mit genau einem zweiten Versuch und
// mit dem ECHTEN Grund, wenn beide scheitern.
//
// Anlass (Film D, 28.11.2026, nachgestellt mit 0.10.284 gegen das Test-Brain
// n8n-test): Im ersten frischen MCP-Prozess scheiterte der erste session_start
// nach 8,55 s mit "Could not reach Brain instance … Technical detail: Connection
// is closed." Der zweite Aufruf im selben Prozess klappte nach 3,6 s. In zwei
// weiteren frischen Prozessen klappte schon der erste Aufruf (1,4 s).
//
// Zwei Fehler steckten darin:
//
// 1. Der Grund war verdeckt. ioredis' connect() verwirft sein Versprechen beim
//    ersten "close" IMMER mit "Connection is closed" — die eigentliche Ursache
//    (Zeitüberschreitung, ECONNRESET, TLS) kommt nur als "error"-Ereignis.
//    Genau dieses Ereignis ging an einen Aufräumer, der sofort disconnect()
//    rief. Der Nutzer las also nie, was wirklich los war.
//
// 2. Der eine Wiederholversuch, den reconnectOnce verspricht, kam beim ersten
//    Aufbau nie zum Zug: connect() war beim ersten "close" schon verworfen, und
//    disconnect() stoppte den Neuversuch. Ein kurzer Aussetzer beim allerersten
//    Kontakt wurde so zur Fehlermeldung, die der Nutzer selbst mit einem zweiten
//    Aufruf heilen musste.
//
// Darum hier: ein frischer Client je Versuch, höchstens zwei Versuche, 200 ms
// Pause dazwischen (wie reconnectOnce). Eine wirklich nicht erreichbare Instanz
// kostet damit einen Versuch mehr, keine Schleife.

/** Das, was der Aufbau vom Redis-Client braucht (ioredis erfüllt es). */
export interface AufbauClient {
  connect(): Promise<unknown>;
  disconnect(): void;
  on(ereignis: 'error', fn: (fehler: unknown) => void): unknown;
}

export const ERSTER_AUFBAU_VERSUCHE = 2;
export const ERSTER_AUFBAU_PAUSE_MS = 200;

/** Der lesbare Grund eines Fehlers, ohne Stapel. */
export function grundText(fehler: unknown): string {
  if (fehler instanceof Error) return fehler.message;
  return String(fehler);
}

/** Beide Versuche gescheitert. `grund` ist der echte Fehler des letzten Versuchs. */
export class ErsterAufbauGescheitert extends Error {
  readonly grund: unknown;
  readonly versuche: number;
  constructor(grund: unknown, versuche: number) {
    super(grundText(grund));
    this.name = 'ErsterAufbauGescheitert';
    this.grund = grund;
    this.versuche = versuche;
  }
}

export interface AufbauOptionen {
  versuche?: number;
  pauseMs?: number;
  /** Zeitmarke je gescheitertem Versuch (zeitmessung.ts). */
  melde?: (was: string) => void;
  /** Für Tests; sonst setTimeout. */
  warte?: (ms: number) => Promise<void>;
}

/**
 * Baut die Verbindung auf. `neu` liefert je Versuch einen FRISCHEN Client samt
 * allem, was der Aufrufer dazu braucht (z. B. die Hülle `nutzbar`).
 *
 * Während des Aufbaus hängt am Client nur ein Merker für den ersten Fehler,
 * kein Aufräumer. Der Aufrufer hängt seine eigenen error/end-Behandler erst an,
 * wenn diese Funktion erfolgreich zurückkommt.
 */
export async function verbindeErstmals<T extends { roh: AufbauClient }>(
  neu: () => T,
  optionen: AufbauOptionen = {},
): Promise<T> {
  const versuche = Math.max(1, optionen.versuche ?? ERSTER_AUFBAU_VERSUCHE);
  const pauseMs = optionen.pauseMs ?? ERSTER_AUFBAU_PAUSE_MS;
  const warte = optionen.warte ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let letzterGrund: unknown = new Error('no connection attempt made');
  for (let versuch = 1; versuch <= versuche; versuch++) {
    const paket = neu();
    let ersterFehler: unknown;
    // Bleibt am verworfenen Client hängen: späte "error"-Ereignisse eines
    // getrennten Clients landen hier statt als "Unhandled error event" auf stderr.
    paket.roh.on('error', (fehler) => {
      if (ersterFehler === undefined) ersterFehler = fehler;
    });
    try {
      await paket.roh.connect();
      return paket;
    } catch (fehler: unknown) {
      paket.roh.disconnect();
      letzterGrund = ersterFehler ?? fehler;
      optionen.melde?.(`verbindung: Versuch ${versuch}/${versuche} gescheitert: ${grundText(letzterGrund)}`);
      if (versuch < versuche) await warte(pauseMs);
    }
  }
  throw new ErsterAufbauGescheitert(letzterGrund, versuche);
}
