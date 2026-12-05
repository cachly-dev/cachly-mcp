// Stdin-Ende — der Server stirbt mit seiner Session, statt sie zu ueberleben.
//
// ── Der Befund (31.08.2026, Karte xm54lkjujmyi) ─────────────────────────────
//
// Drei verwaiste MCP-Server auf Heinrichs Laptop, jeder ~26.700 CPU-Sekunden
// in 7,4 Stunden = ein voller Kern DAUERHAFT, je Prozess. Alle drei Eltern
// (die Claude-Sessions) waren tot. Der Server hatte es nie erfahren:
//
//   - Das MCP-SDK (StdioServerTransport) registriert auf stdin nur 'data'
//     und 'error' — KEIN 'end', KEIN 'close'. Endet der Client, endet fuer
//     den Server nur der Datenstrom, nicht das Programm.
//   - Unser eigener Schutz `process.stdin.on('error', () => {})` schluckte
//     den Pipe-Bruch, ohne den Stream zu zerstoeren. Auf Windows liefert die
//     gebrochene Pipe dann Lesefehler in Serie — ein Brand ohne Flamme.
//
// ── Die Regel ───────────────────────────────────────────────────────────────
//
// Im stdio-Betrieb IST stdin die Session. Endet stdin (EOF), bricht es
// (error) oder schliesst es (close), gibt es niemanden mehr, der eine
// Antwort lesen koennte — der einzig richtige Zug ist: aufraeumen und gehen.
// Genau das tun SIGTERM/SIGINT schon; hier kommt derselbe Abgang fuer den
// Weg, auf dem Editoren tatsaechlich sterben (Fenster zu, Prozess gekillt —
// ein Signal schickt auf Windows niemand).
//
// Registriert wird NUR im stdio-Serverzweig. Die CLI-Befehle (configure,
// invite, doctor …) lesen stdin nicht als Kanal; ein globaler Handler
// wuerde `... configure < datei` mitten in der Arbeit beenden.

//
// ── Nachtrag 05.12.2026: auch stdout ist die Session ────────────────────────
//
// Stirbt der Auftraggeber, brechen alle drei Pipes. Bleibt stdin dabei offen
// (ein Zwischenprozess wie npx haelt es), kam bisher kein Ende an: Antworten
// gingen ins Leere, der Server lief weiter. Ein Schreibfehler "Pipe gebrochen"
// auf stdout heisst im stdio-Betrieb dasselbe wie stdin-Ende: niemand liest
// mehr mit. Andere Schreibfehler beenden nichts.

import type { Readable, Writable } from 'node:stream';

/** Fehlercodes, mit denen Node eine Pipe meldet, deren Leser weg ist. */
const PIPE_GEBROCHEN = new Set(['EPIPE', 'ECONNRESET', 'EOF', 'ERR_STREAM_DESTROYED']);

/** true, wenn der Fehler eine gebrochene Pipe meldet (Leser bzw. Gegenstelle weg). */
export function istPipeBruch(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && PIPE_GEBROCHEN.has(code);
}

/**
 * Ruft `beende(grund)` genau EINMAL, sobald der Stream endet, bricht oder
 * schliesst. Bei einem Fehler wird der Stream zusaetzlich zerstoert — das
 * stoppt die Leseschleife der gebrochenen Windows-Pipe sofort, noch bevor
 * der geordnete Abgang laeuft. Mit `ausgabe` (stdout) zaehlt auch eine dort
 * gebrochene Pipe als Ende.
 */
export function beiStdinEnde(stdin: Readable, beende: (grund: string) => void, ausgabe?: Writable): void {
  let gemeldet = false;
  const einmal = (grund: string) => {
    if (gemeldet) return;
    gemeldet = true;
    beende(grund);
  };
  stdin.once('end', () => einmal('stdin-end'));
  stdin.once('close', () => einmal('stdin-close'));
  stdin.on('error', () => {
    stdin.destroy();
    einmal('stdin-error');
  });
  ausgabe?.on('error', (e: NodeJS.ErrnoException) => {
    if (istPipeBruch(e)) einmal(`stdout-${e.code}`);
  });
}
