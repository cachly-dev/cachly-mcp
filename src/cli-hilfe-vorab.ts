// Erster Import von index.ts: `<befehl> --help` endet hier, bevor irgendein Modul
// eine Datei liest, schreibt oder das Netz fragt (Befund 12.12.2026: `autopilot --help`
// meldete an und schrieb Editor-Konfigurationen um).
import { writeSync } from 'node:fs';
import { befehlsHilfe } from './cli-argumente.js';

const hilfe = befehlsHilfe(process.argv.slice(2));
if (hilfe !== null) {
  writeSync(1, hilfe);
  process.exit(0);
}
