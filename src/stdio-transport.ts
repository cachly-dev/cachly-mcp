/**
 * stdio-Transport, der auf jede Zeile antwortet (rahmen-pruefung.ts).
 *
 * Ersetzt StdioServerTransport aus dem SDK: dort landet eine Zeile, die nicht
 * passt, in `onerror`, und der Client wartet bis zu seiner Frist. Gueltige
 * Nachrichten gehen unveraendert durch.
 */
import type { Readable, Writable } from 'node:stream';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { pruefeZeile } from './rahmen-pruefung.js';

const ZEILENENDE = 0x0a;

export class StdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  /** Teile der noch offenen Zeile. Erst am Zeilenende zusammengesetzt, damit 5 MB nicht je Stueck kopiert werden. */
  private teile: Buffer[] = [];
  private gestartet = false;

  constructor(private readonly ein: Readable = process.stdin, private readonly aus: Writable = process.stdout) {}

  private readonly beiDaten = (stueck: Buffer | string): void => {
    const b = typeof stueck === 'string' ? Buffer.from(stueck, 'utf8') : stueck;
    let ab = 0;
    for (let nl = b.indexOf(ZEILENENDE); nl !== -1; nl = b.indexOf(ZEILENENDE, ab)) {
      this.teile.push(b.subarray(ab, nl));
      // Erst die ganze Zeile entschluesseln: ein Umlaut darf auf zwei Stuecke verteilt sein.
      const zeile = Buffer.concat(this.teile).toString('utf8');
      this.teile = [];
      ab = nl + 1;
      this.zeile(zeile);
    }
    if (ab < b.length) this.teile.push(b.subarray(ab));
  };

  private readonly beiFehler = (err: Error): void => { this.onerror?.(err); };

  private zeile(text: string): void {
    if (text.trim() === '') return; // Leerzeile oder nur CR: keine Nachricht
    for (const r of pruefeZeile(text)) {
      try {
        if (r.art === 'gut') { this.onmessage?.(r.nachricht); continue; }
        this.onerror?.(new Error(r.grund));
        if (r.art === 'ablehnen') void this.send(r.antwort);
      } catch (err) {
        this.onerror?.(err as Error);
      }
    }
  }

  async start(): Promise<void> {
    if (this.gestartet) throw new Error('StdioTransport already started');
    this.gestartet = true;
    this.ein.on('data', this.beiDaten);
    this.ein.on('error', this.beiFehler);
  }

  async close(): Promise<void> {
    this.ein.off('data', this.beiDaten);
    this.ein.off('error', this.beiFehler);
    if (this.ein.listenerCount('data') === 0) this.ein.pause();
    this.teile = [];
    this.onclose?.();
  }

  send(nachricht: JSONRPCMessage): Promise<void> {
    return new Promise((fertig) => {
      if (this.aus.write(`${JSON.stringify(nachricht)}\n`)) fertig();
      else this.aus.once('drain', fertig);
    });
  }
}
