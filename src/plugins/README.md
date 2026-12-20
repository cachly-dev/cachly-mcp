# Pluggable Module (opt-in)

Aus ist der Normalzustand. Einschalten: `CACHLY_PLUGINS=guardrails,consolidation`.
Eine spaetere Lizenzpruefung haengt sich ueber `freigabe` (siehe `registry.ts`) ein.

| Modul | Einstieg | Aus = |
|---|---|---|
| `guardrails` | `erzeugeGuardrails(lektionen, opts)` -> `GuardrailPlugin.evaluate(aktion)` | feste, eingefrorene Attrappe; Lektionen werden nicht gelesen |
| `consolidation` | `konsolidiere(redis, { modus: 'dry-run' \| 'apply' \| 'undo' })` | sofortiger Rueckgabewert, Redis wird nicht angefasst |

Nicht Teil dieser Module (bewusst, eigener Schritt): Verdrahtung in Hooks/CLI/`index.ts`.
