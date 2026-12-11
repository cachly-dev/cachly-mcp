/**
 * Schrittweite (SCAN COUNT) fuer das Durchsehen ALLER Schluessel eines Brains.
 *
 * SCAN mit MATCH prueft je Aufruf rund COUNT Schluessel des ganzen Speichers,
 * nicht nur die passenden. Das Haupt-Brain hatte am 11.12.2026 69.466
 * Schluessel, davon nur 3.022 Lektionen; der Rest sind Graph-Kanten und
 * Vektoren. Mit COUNT 500 brauchte jedes Muster rund 140 Hin-und-Her-Anfragen
 * uebers Internet: Kaltstart smart_recall 38 bis 44 s, davon 17 s nur fuer den
 * Wortbestand. Mit 5000 sind es rund 14 Anfragen je Muster.
 *
 * Der Preis auf der Serverseite ist klein: ein SCAN-Aufruf mit 5000 Schritten
 * dauert in Valkey deutlich unter 1 ms und gibt nur die Treffer zurueck.
 */
export const BESTAND_SCAN_SCHRITT = 5000;
