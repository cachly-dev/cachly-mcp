<p align="center"><a href="https://cachly.dev"><img src="https://cachly.dev/brand/cachly-dev.png" alt="cachly.dev" width="380"></a></p>

<p align="center"><a href="README.md">English</a> · <strong>Deutsch</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.zh-CN.md">简体中文</a></p>

# cachly: einmal erklären, jede KI weiß es (MCP-Server)

> **Einmal erklären. Jede KI weiß es.**
>
> cachly behält die Regeln, Entscheidungen und behobenen Fehler deines Projekts, und jedes
> KI-Werkzeug liest sie. Es funktioniert für eine Person, für ein Team und für ein ganzes
> Unternehmen. Claude und ChatGPT merken sich deine Vorlieben. cachly behält, was dein Projekt gelernt hat.

**LoCoMo 90,71 %, LongMemEval 89,60 %, BEAM 100K 73,04 % auf OmniMemEval** (selbst gemessen; Stand OmniMemEval-Commit a886417, 2026-12-21):
[LoCoMo](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/locomo.md#reproduced-results), [LongMemEval](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/longmemeval.md#reproduced-results), [BEAM](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/beam.md#reproduced-results).
Der Test nutzt ein eigenes Antwortmodell und ein eigenes Prüfmodell, für jeden Eintrag dasselbe.
Standardmäßig liest kein generatives KI-Modell deine Lektionen, und keines schreibt sie um.
Ein kleines Ranking-Modell in der EU bewertet sie nur.

**Spricht deine Sprache.** Lektionen und Fragen auf Deutsch, Englisch, Japanisch, Koreanisch und Chinesisch finden einander, in der ausdrücklichen Suche und im automatischen Hook, der zu deinem Prompt die passende Lektion legt. Mehr dazu unten im Abschnitt zur mehrsprachigen Suche.

[![npm version](https://img.shields.io/npm/v/@cachly-dev/mcp-server?color=violet&logo=npm)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![npm downloads](https://img.shields.io/npm/dw/@cachly-dev/mcp-server)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-yellow)](./LICENSE)
[![Hosted in the EU](https://img.shields.io/badge/hosted_in-the_EU-003399)](https://cachly.dev/docs/eu-hosted-mcp-memory-server)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-cachly-dev-cachly-mcp-ba49da9a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-cachly-dev-cachly-mcp-ba49da9a)


**Funktioniert mit** Claude Code · Cursor · GitHub Copilot · OpenCode · Hermes Agent · Windsurf · Cline · Continue.dev · Zed ·
Codex CLI · Gemini CLI · Google Antigravity · Grok Build · JetBrains IDEs · Obsidian

## Kurzstart in 30 Sekunden

**Ohne Installation:** <https://cachly.dev/roentgen>. Füge ein öffentliches GitHub-Repo ein und sieh, welche Fehler dein Team mehrfach behoben hat.

**Claude Code**, zwei Zeilen, und die nächste Sitzung hat ein Brain (der Speicher deiner Lektionen):

```
/plugin marketplace add cachly-dev/cachly-mcp
/plugin install cachly-brain@cachly
```

Braucht cachly zum ersten Mal einen Schlüssel, öffnet es einmal den Browser: Melde dich mit GitHub,
Google oder E-Mail an, und dein Brain läuft auf EU-Servern. Ein neues Konto startet im Free-Tarif.
Prüfen mit `claude mcp list`: Es muss `plugin:cachly-brain:cachly … ✔ Connected` erscheinen.

**Cursor, OpenCode, Hermes Agent, Windsurf, VS Code, Cline, Continue.dev, Zed, Codex CLI, Gemini CLI, Google Antigravity, Grok Build**, ein Befehl:

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

`autopilot` findet deine Editoren, schreibt die MCP-Konfiguration und die Regeldatei für jeden,
richtet einen Git-Hook ein, der aus deinen Commits lernt, und füllt dein Brain aus dem Git-Verlauf.
Du meldest dich einmal im Browser mit einem Gerätecode an. Starte danach den Editor neu.

**Schon in Claude, Cursor oder Copilot?** Gib deiner KI diesen Auftrag:

```
Richte cachly für dieses Projekt ein. Führe aus: npx -y @cachly-dev/mcp-server@latest autopilot
Folge der Anmeldung im Browser und starte danach den Editor neu.
```

**In der IDE:** Die [VS-Code-Erweiterung](https://marketplace.visualstudio.com/items?itemName=cachly-dev.cachly-brain)
legt beim ersten Start dein Brain an. Das [JetBrains-Plugin](https://plugins.jetbrains.com/plugin/32059-cachly-brain)
bringt es in IntelliJ IDEA, PyCharm, GoLand, WebStorm und Rider.

## Plugins für Claude Code, Cursor und Codex

Dieses Repository enthält drei Plugin-Manifeste mit derselben Versionsnummer wie das npm-Paket:

- `.claude-plugin/` für Claude Code (mit den Hooks für Sitzungsstart, jeden Prompt und das Ende eines Zuges)
- `.cursor-plugin/` für Cursor
- `.codex-plugin/` für Codex

Jedes Plugin bringt den cachly-MCP-Server und acht Agent Skills aus `skills/` mit. Die Skills enthalten keinen Code
und rufen nichts im Netz auf. Sie sagen der KI nur, welche cachly-Werkzeuge sie in welcher Reihenfolge aufruft.
Die automatischen Hooks für die anderen Editoren schreibt `autopilot` (siehe oben).

## Mehrsprachige Suche: Deutsch, Englisch, Japanisch, Koreanisch, Chinesisch

Japanisch, Koreanisch und Chinesisch haben keine Leerzeichen zwischen Wörtern oder hängen die Grammatik ans Wort.
Ein Prompt wie `本番環境デプロイ前にマイグレーションを実行` ergab früher eine leere Wortliste, und der Hook zeigte nichts.
Seit 0.14.62 gilt:

- **Japanisch und Chinesisch:** Wortgrenzen kommen aus dem ICU-Wörterbuch, das in Node steckt (`Intl.Segmenter`, keine zusätzliche Abhängigkeit).
  Katakana-Fachwörter bleiben ganz (`マイグレーション`, nicht `マイ` `グレー` `ション`) und werden zusätzlich als Romaji geführt, wenn das Romaji mindestens vier Zeichen lang ist.
- **Koreanisch:** Wörter werden an Leerzeichen getrennt, die Partikel am Wortende fallen weg (`배포를` zählt als `배포`).
- **Normalform:** Vollbreite Buchstaben und halbbreite Katakana werden per NFKC vereinheitlicht, nur in Texten mit CJK-Schrift.
- **Sprachübergreifend:** Eine Tabelle ordnet 45 englischen Fachbegriffen Wörter auf Japanisch (35), Koreanisch (40) und Chinesisch (40) zu.
  `deploy` trifft `デプロイ`, `部署` und `배포`, und umgekehrt. Das ist eine Begriffstabelle, keine allgemeine Übersetzung.
- **Automatische Lektionen:** Am Ende eines Zuges erkennt cachly Meldungen wie `修正しました`, `수정했습니다` und `已修复`,
  und Zweifelswörter (`不明`, `아직`, `无法`) verhindern das Speichern.
- **Alles andere bleibt gleich:** Für Text ohne CJK-Zeichen ändert sich nichts. Auf 3.103 Fragen sind Reihenfolge,
  Belegzahl und die Entscheidung, ob etwas eingeblendet wird, identisch zu 0.14.61.

## So sieht es aus

Montag: Deine KI behebt einen Fehler und behält, was geholfen hat (Ausgabe gekürzt):

```
learn_from_attempts(topic="deploy:migration-order", outcome="success",
  what_worked="MIGRATION VOR DEM DEPLOY AUSFÜHREN: sonst 500er auf Produktion",
  file_paths=["deploy/release.sh"])

✅ Lesson stored: deploy:migration-order
```

Drei Wochen später, neue Sitzung, andere Person:

```
smart_recall(query="vor dem Deploy auf Produktion: was zuerst?")

💡 deploy:migration-order · 👤 anna
   MIGRATION VOR DEM DEPLOY AUSFÜHREN: sonst 500er auf Produktion
   ▸ deploy/release.sh
```

Deine KI startet mit der Lösung. Mit den Hooks passiert das, bevor du tippst: Die passenden Lektionen liegen neben deinem Prompt.

## Warum Entwickler und Teams cachly nutzen

- **Deine KI behält, was sie gelernt hat.** Lektionen überleben die Sitzung, den Editor und das Modell. Ein Brain bedient Claude Code, Cursor, Copilot, Codex und die anderen gleichzeitig.
- **Dein Team lernt jedes Ding einmal.** `invite kollegin@example.com` teilt dein Brain. Jede Lektion trägt den Namen dessen, der sie gelernt hat.
- **Schlanker Kontext.** Dein Editor listet nur die täglichen Werkzeuge. Alle übrigen sind über `cachly_tool` einen Aufruf entfernt.
- **Schlüssel bleiben aus den Lektionen draußen.** Vor dem Speichern werden Tokens, Passwörter und API-Schlüssel geschwärzt. Eine Lektion, die wie eine eingeschmuggelte Anweisung aussieht, wird markiert und deiner KI nicht gezeigt.
- **Geheimnisse teilen, ohne dass die KI sie sieht.** Der Post-Quantum-Blind-Vault verschlüsselt eine Variable aus deiner `.env` (`NAME=Wert`) hybrid mit `X25519` und `ML-KEM-768` (dazu `HKDF-SHA-384` und `AES-256-GCM`).
  Der private Schlüssel verlässt deinen Rechner nie. Beim Empfang landet der Klartext direkt in `.env.local`. Deine KI sieht nur Variablenname, Länge, Fingerabdruck und Verfahren.
  Aufruf über `agent_inbox` mit `pq_init`, `pq_send_env` und `pq_receive_env`.

## Daten und Hosting

- Deine Lektionen liegen auf einer eigenen Instanz bei Hetzner in Nürnberg. Die Bewertung der Suchtreffer und die Einbettungen laufen in Frankreich.
  Der API-Verkehr läuft über Cloudflare, ein US-Unternehmen. Jeden Datenfluss listet die Seite
  [Was deinen Rechner verlässt](https://cachly.dev/docs/eu-hosted-mcp-memory-server). Sie beschreibt Datenflüsse und ist keine Zertifizierung.
- Quellcode wird nur gespeichert, wenn du `index_project` selbst aufrufst, und dann nur auf deiner eigenen Instanz.
- `npx -y @cachly-dev/mcp-server@latest export` schreibt jede Lektion nach `lessons.md` (zum Lesen) und `lessons.jsonl` (zum Weiterverwenden).
- Der Server ist Open Source unter Apache-2.0.

## Nächste Schritte

| Wohin | Was du dort findest |
|-------|---------------------|
| [README.md](./README.md) | Vollständige Referenz auf Englisch: Werkzeuge, Befehle, Umgebungsvariablen |
| [CHANGELOG.md](./CHANGELOG.md) | Was sich in jeder Version geändert hat |
| [cachly.dev/docs/mcp](https://cachly.dev/docs/mcp) | Einrichtung, Werkzeuge und Konzepte |
| [cachly.dev/pricing](https://cachly.dev/pricing) | Tarife und aktuelle Grenzen |
| [GitHub Issues](https://github.com/cachly-dev/cachly-mcp/issues) | Fehler und Wünsche |

---

**Einmal lösen. Von da an weiß es deine KI.**

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```
