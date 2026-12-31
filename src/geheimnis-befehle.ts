/**
 * Weitere Geheimnis-Formen fuer alle Schreibwege des Servers (geheimnis-filter.ts).
 *
 * Eigene Datei, weil sie nicht ins Hook-Buendel passt (256-KiB-Grenze des
 * Spiegels, mirror-skills.yml). index.ts ruft ergaenzeGeheimnisMuster() einmal.
 */
import { GEMISCHT, MUSTER, VERWEIS, type Muster } from './geheimnis-filter.js';

const ZUSATZ: Muster[] = [
  // Stripe-Webhook, Slack- und Discord-Webhook (die Adresse ist der Schluessel: nur ihr Ende faellt weg).
  { name: 'Webhook-Geheimnis', re: /\b(?:whsec_|hooks\.slack\.com\/services\/\w+\/\w+\/|discord(?:app)?\.com\/api\/webhooks\/\d+\/)([\w+/-]{16,})/g, gruppe: 1 },
  // `curl -u name:passwort`, `wget --user=name:passwort`, `sshpass -p passwort`.
  {
    name: 'Passwort im Befehl',
    re: /(?:\b(?:curl|wget)\b[^\n]{0,400}?\s(?:-u|--user)[\s=]*["']?[^\s:"'$<{]{1,128}:|\bsshpass\s+-p\s*["']?)((?![$<{%])[^\s"']{6,})/g,
    gruppe: 1,
    ausser: VERWEIS,
  },
  // `--password wert` ohne `=`. Variablen, Pfade, `id=...` (docker --secret) und reine Woerter bleiben.
  {
    name: 'Geheimnis als Schalter',
    re: /--(?:password|passwd|client-secret|api-key|apikey|token|auth-token|access-token|secret|secret-key)[ \t]+["']?((?![$<{%\-/~.]|id=|src=|file=)[^\s"'`|;&]{8,})/gi,
    gruppe: 1,
    ausser: (w) => VERWEIS(w) || !GEMISCHT(w),
  },
];

/** Haengt die Formen einmal an. */
export function ergaenzeGeheimnisMuster(): void {
  if (!MUSTER.includes(ZUSATZ[0]!)) MUSTER.push(...ZUSATZ);
}
