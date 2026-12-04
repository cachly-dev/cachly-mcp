import { existsSync } from 'node:fs';

/**
 * Kann dieser Rechner dem Menschen ein Browserfenster zeigen?
 *
 * ── Anlass (05.12.2026) ──────────────────────────────────────────────────────
 *
 * Die Geraete-Anmeldung startete immer `xdg-open`, `open` oder `cmd /c start`.
 * Auf einem Server ueber SSH, in einem Container oder unter Linux ohne
 * Oberflaeche gibt es dort keinen Bildschirm. Gemessen 06.-16.11.2026: beide
 * `device_browser_failed` trugen `enoent` (kein xdg-open). Und wo der Start
 * gelingt, kann er am falschen Ort gelingen: ueber SSH auf einem Mac oeffnet
 * `open` das Fenster auf dem entfernten Bildschirm, den niemand ansieht.
 *
 * Deshalb wird in diesen drei Faellen gar kein Browser versucht. Der Server
 * gibt Link und Code aus; der Mensch oeffnet sie am eigenen Rechner oder
 * Telefon. Ueberall sonst bleibt alles wie vorher.
 *
 * Reine Funktion: die Umgebung kommt als Eingabe, damit die Probe jede
 * Plattform nachstellen kann, ohne sie zu faelschen.
 */

export type OhneBrowserGrund = 'ssh' | 'container' | 'keine-anzeige';

export interface BrowserUmgebung {
  /** Umgebungsvariablen, in der Regel `process.env`. */
  env: Readonly<Record<string, string | undefined>>;
  /** `process.platform`. */
  platform: string;
  /** Gibt es die Datei `/.dockerenv`? */
  dockerenv: boolean;
}

function gesetzt(wert: string | undefined): boolean {
  return typeof wert === 'string' && wert.trim() !== '';
}

/**
 * Warum hier kein Browser aufgehen kann, oder `null`, wenn einer kann.
 *
 * Reihenfolge: SSH vor Container vor fehlender Anzeige. Ein Container, in den
 * man per SSH kommt, heisst damit "ssh" — die Anweisung ist dieselbe.
 */
export function ohneBrowserGrund(u: BrowserUmgebung): OhneBrowserGrund | null {
  const e = u.env;
  if (gesetzt(e.SSH_CONNECTION) || gesetzt(e.SSH_TTY)) return 'ssh';
  if (
    u.dockerenv
    || gesetzt(e.CODESPACES)
    || gesetzt(e.REMOTE_CONTAINERS)
    || gesetzt(e.GITPOD_WORKSPACE_ID)
  ) {
    return 'container';
  }
  if (u.platform === 'linux' && !gesetzt(e.DISPLAY) && !gesetzt(e.WAYLAND_DISPLAY)) {
    return 'keine-anzeige';
  }
  return null;
}

/** True, wenn ein Fehlerwert von openInBrowser einer der drei Gruende ist. */
export function istOhneBrowserGrund(wert: unknown): wert is OhneBrowserGrund {
  return wert === 'ssh' || wert === 'container' || wert === 'keine-anzeige';
}

/** Der Grund in Worten, fuer die Ausgabe an den Menschen. */
export const OHNE_BROWSER_NAME: Record<OhneBrowserGrund, string> = {
  ssh: 'SSH session',
  container: 'container',
  'keine-anzeige': 'Linux without a display',
};

/** Der Grund fuer DIESEN Prozess. */
export function hierOhneBrowser(): OhneBrowserGrund | null {
  return ohneBrowserGrund({
    env: process.env,
    platform: process.platform,
    dockerenv: existsSync('/.dockerenv'),
  });
}
