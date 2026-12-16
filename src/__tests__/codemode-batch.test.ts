import { describe, it, expect } from 'vitest';
import { callToolHandler } from '../index.js';
import { VERTEILER } from '../werkzeug-auswahl.js';

describe('cachly_tool Batch-Ausfuehrung (steps)', () => {
  it('fuehrt mehrere Schritte in einem Aufruf aus und sammelt Ergebnisse (ohne Netz)', async () => {
    const res = await callToolHandler({
      params: {
        name: VERTEILER,
        arguments: {
          steps: [
            { tool: 'causal_trace', describe: true },
            { tool: 'remember_context', arguments: {} },
          ],
        },
      },
    });
    expect(res.isError).toBeUndefined();
    const parsed = JSON.parse(res.content[0].text) as {
      total: number;
      succeeded: number;
      failed: number;
      results: { step: number; tool: string; ok: boolean; output: string }[];
    };
    expect(parsed.total).toBe(2);
    expect(parsed.succeeded).toBe(1);
    expect(parsed.failed).toBe(1);
    expect(parsed.results[0].tool).toBe('causal_trace');
    expect(parsed.results[0].ok).toBe(true);
    expect(parsed.results[0].output).toContain('inputSchema');
    expect(parsed.results[1].tool).toBe('remember_context');
    expect(parsed.results[1].ok).toBe(false);
  });

  it('lehnt leeres steps-Array oder verschachteltes cachly_tool ab', async () => {
    const empty = await callToolHandler({
      params: { name: VERTEILER, arguments: { steps: [] } },
    });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toContain('requires 1 to 10');

    const nested = await callToolHandler({
      params: {
        name: VERTEILER,
        arguments: { steps: [{ tool: VERTEILER, arguments: {} }] },
      },
    });
    expect(nested.isError).toBe(true);
    expect(nested.content[0].text).toContain('non-dispatcher');
  });

  it('lehnt mehr als 10 Schritte sauber ab', async () => {
    const steps = Array.from({ length: 11 }, () => ({ tool: 'list_remembered', arguments: {} }));
    const tooMany = await callToolHandler({
      params: { name: VERTEILER, arguments: { steps } },
    });
    expect(tooMany.isError).toBe(true);
    expect(tooMany.content[0].text).toContain('1 to 10');
  });
});
