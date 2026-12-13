/**
 * NO_COLOR (https://no-color.org): ist die Variable gesetzt und nicht leer,
 * gibt die CLI keine Farbcodes aus. Gleiches gilt fuer TERM=dumb.
 *
 * Die ANSI-Codes stehen an ueber hundert Stellen fest im Text. Statt jede zu
 * aendern, werden sie beim Schreiben entfernt. Der MCP-Kanal bleibt
 * unberuehrt: JSON.stringify schreibt ESC als \u001b, nie als rohes Byte.
 *
 * Nebenwirkung beim Import: muss vor allem stehen, was etwas ausgibt.
 */

// Nur Farbe und Stil (SGR, endet auf "m"). Cursor-Befehle bleiben.
const FARBCODE = /\x1b\[[0-9;]*m/g;

export function farbeAus(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.NO_COLOR) || env.TERM === 'dumb';
}

export function ohneFarbe(text: string): string {
  return text.replace(FARBCODE, '');
}

type Strom = { write: (...args: any[]) => boolean };

export function entfaerbe(strom: Strom): void {
  const schreibe = strom.write.bind(strom);
  strom.write = (chunk: unknown, ...rest: unknown[]) =>
    schreibe(typeof chunk === 'string' ? ohneFarbe(chunk) : chunk, ...rest);
}

if (farbeAus(process.env)) {
  entfaerbe(process.stdout);
  entfaerbe(process.stderr);
}
