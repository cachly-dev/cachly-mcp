/**
 * Ist ein Schalter aus der Umgebung ausgeschaltet: `0`, `off`, `aus` oder `false`? Nicht gesetzt heisst an.
 *
 * Eine Stelle statt vieler Abschriften: Das Hook-Buendel darf 256 KiB nicht erreichen (plugin-hooks.test.ts).
 */
export function abgeschaltet(name: string, env: Record<string, string | undefined> = process.env): boolean {
  return ['0', 'off', 'aus', 'false'].includes(String(env[name] ?? '').trim().toLowerCase());
}
