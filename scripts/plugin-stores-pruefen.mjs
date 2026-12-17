/**
 * Prueft die drei Plugin-Manifeste (Claude Code, Cursor, Codex) gegen die
 * Regeln der Stores, ohne Netz.
 *
 * Warum es das gibt (17.12.2026): Neben `.claude-plugin/` liegen jetzt
 * `.cursor-plugin/plugin.json` und `.codex-plugin/plugin.json`. Beide werden mit
 * `sdk/mcp/` nach cachly-dev/cachly-mcp gespiegelt. Ein Store lehnt ein Manifest
 * ab, in dem ein Pfad ins Leere zeigt, ein Pflichtfeld fehlt oder ein Feld steht,
 * das er nicht kennt. Gemerkt wird es erst, wenn jemand installieren will.
 *
 * Woher die Regeln kommen (alle am 17.12.2026 gelesen):
 *   Cursor  https://github.com/cursor/plugins/blob/main/schemas/plugin.schema.json
 *           (additionalProperties: false, author nur {name, email}) und
 *           cursor/plugin-template, scripts/validate-template.mjs
 *           (Pfade ohne "..", Skills mit name + description im Kopf).
 *   Codex   https://developers.openai.com/codex/plugins/build
 *           (Pflicht: name, version, description, author.name, interface;
 *           displayName und shortDescription hoechstens 30 Zeichen; hoechstens
 *           3 defaultPrompt mit je hoechstens 128 Zeichen; Pfade mit "./").
 *
 * Was hier NICHT geprueft wird: ob ein Store das Plugin wirklich annimmt. Das
 * geht nur im Store selbst.
 *
 * Reine Funktionen ohne Seiteneffekt beim Import: der Wurzel-Waechter
 * scripts/plugin-manifeste-stimmen-ueberein.mjs und der Test
 * src/__tests__/plugin-stores.test.ts rufen sie auf.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Alle Felder, die das Cursor-Schema auf oberster Ebene kennt. */
export const CURSOR_ERLAUBT = [
  'name', 'displayName', 'description', 'version', 'minClientVersions', 'author',
  'publisher', 'homepage', 'repository', 'license', 'logo', 'keywords', 'category',
  'tags', 'commands', 'agents', 'skills', 'rules', 'hooks', 'variables', 'mcpServers',
];

/** Felder, die ein Codex-Manifest nach der Doku tragen darf. */
export const CODEX_ERLAUBT = [
  'name', 'version', 'description', 'author', 'homepage', 'repository', 'license',
  'keywords', 'skills', 'mcpServers', 'apps', 'hooks', 'interface', 'extensions', 'id',
];

export const CODEX_INTERFACE_PFLICHT = [
  'displayName', 'shortDescription', 'longDescription', 'developerName', 'category',
  'capabilities', 'composerIcon', 'logo',
];

const CURSOR_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const CODEX_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

const nichtLeer = (x) => typeof x === 'string' && x.trim().length > 0;
const istHttps = (x) => typeof x === 'string' && /^https:\/\/[^\s/]+\S*$/.test(x);

/**
 * Pfad aus einem Manifest: beginnt mit "./", kein "..", und es gibt ihn.
 * @returns {string|null} eine Fehlermeldung oder null
 */
export function pfadFehler(feld, wert, existiert) {
  if (!nichtLeer(wert)) return `${feld}: Pfad fehlt oder ist leer`;
  if (!wert.startsWith('./')) return `${feld}: Pfad "${wert}" muss mit "./" beginnen`;
  if (wert.split('/').includes('..')) return `${feld}: Pfad "${wert}" darf kein ".." enthalten`;
  if (!existiert(wert.slice(2))) return `${feld}: Pfad "${wert}" zeigt ins Leere`;
  return null;
}

function sammle(fehler, ...meldungen) {
  for (const m of meldungen) if (m) fehler.push(m);
}

/**
 * Cursor-Manifest gegen Schema und Vorlage.
 * @param {object} m das gelesene .cursor-plugin/plugin.json
 * @param {{paketVersion: string, paketLizenz: string, existiert: (rel: string) => boolean}} ctx
 * @returns {string[]} Fehler, leer wenn in Ordnung
 */
export function pruefeCursor(m, ctx) {
  const f = [];
  for (const k of Object.keys(m)) {
    if (!CURSOR_ERLAUBT.includes(k)) f.push(`Cursor: Feld "${k}" kennt das Schema nicht (additionalProperties: false)`);
  }
  if (!nichtLeer(m.name) || !CURSOR_NAME.test(m.name)) f.push(`Cursor: name "${m.name}" ist nicht klein geschrieben mit Bindestrichen`);
  if (!nichtLeer(m.description)) f.push('Cursor: description fehlt');
  if (m.version !== ctx.paketVersion) f.push(`Cursor: version "${m.version}" weicht von package.json "${ctx.paketVersion}" ab`);
  else if (!SEMVER.test(m.version)) f.push(`Cursor: version "${m.version}" ist kein X.Y.Z`);
  if (m.license !== ctx.paketLizenz) f.push(`Cursor: license "${m.license}" weicht von package.json "${ctx.paketLizenz}" ab`);
  if (!istHttps(m.homepage)) f.push('Cursor: homepage ist keine https-Adresse');
  if (!istHttps(m.repository)) f.push('Cursor: repository ist keine https-Adresse');
  const a = m.author;
  if (!a || typeof a !== 'object' || !nichtLeer(a.name)) f.push('Cursor: author.name fehlt');
  else {
    for (const k of Object.keys(a)) {
      if (!['name', 'email'].includes(k)) f.push(`Cursor: author.${k} ist nicht erlaubt (nur name und email)`);
    }
  }
  if (m.publisher !== undefined && !nichtLeer(m.publisher)) f.push('Cursor: publisher ist leer');
  sammle(f,
    pfadFehler('Cursor logo', m.logo, ctx.existiert),
    pfadFehler('Cursor skills', m.skills, ctx.existiert),
    pfadFehler('Cursor mcpServers', m.mcpServers, ctx.existiert));
  return f;
}

/**
 * Codex-Manifest gegen die Entwickler-Doku.
 * @param {object} m das gelesene .codex-plugin/plugin.json
 * @returns {string[]} Fehler, leer wenn in Ordnung
 */
export function pruefeCodex(m, ctx) {
  const f = [];
  for (const k of Object.keys(m)) {
    if (!CODEX_ERLAUBT.includes(k)) f.push(`Codex: Feld "${k}" steht nicht in der Doku`);
  }
  if (!nichtLeer(m.name) || m.name.length > 64 || !CODEX_NAME.test(m.name)) {
    f.push(`Codex: name "${m.name}" muss aus Kleinbuchstaben, Ziffern und einzelnen Bindestrichen bestehen (hoechstens 64 Zeichen)`);
  }
  if (m.version !== ctx.paketVersion) f.push(`Codex: version "${m.version}" weicht von package.json "${ctx.paketVersion}" ab`);
  if (!nichtLeer(m.description)) f.push('Codex: description fehlt');
  if (!m.author || !nichtLeer(m.author.name)) f.push('Codex: author.name fehlt');
  if (m.license !== ctx.paketLizenz) f.push(`Codex: license "${m.license}" weicht von package.json "${ctx.paketLizenz}" ab`);
  if (!istHttps(m.homepage)) f.push('Codex: homepage ist keine https-Adresse');
  if (!istHttps(m.repository)) f.push('Codex: repository ist keine https-Adresse');
  if (Array.isArray(m.keywords) && m.keywords.length > 25) f.push(`Codex: ${m.keywords.length} keywords, erlaubt sind 25`);
  sammle(f,
    pfadFehler('Codex skills', m.skills, ctx.existiert),
    pfadFehler('Codex mcpServers', m.mcpServers, ctx.existiert));

  const i = m.interface;
  if (!i || typeof i !== 'object') {
    f.push('Codex: interface fehlt');
    return f;
  }
  for (const k of CODEX_INTERFACE_PFLICHT) {
    if (i[k] === undefined || i[k] === '' || (Array.isArray(i[k]) && i[k].length === 0)) f.push(`Codex: interface.${k} fehlt`);
  }
  if (nichtLeer(i.displayName) && i.displayName.length > 30) f.push('Codex: interface.displayName ist laenger als 30 Zeichen');
  if (nichtLeer(i.shortDescription) && i.shortDescription.length > 30) f.push('Codex: interface.shortDescription ist laenger als 30 Zeichen');
  for (const k of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) {
    if (!istHttps(i[k])) f.push(`Codex: interface.${k} ist keine https-Adresse`);
  }
  if (!Array.isArray(i.defaultPrompt) || i.defaultPrompt.length === 0 || i.defaultPrompt.length > 3) {
    f.push('Codex: interface.defaultPrompt braucht 1 bis 3 Eintraege');
  } else {
    for (const p of i.defaultPrompt) {
      if (!nichtLeer(p) || p.length > 128) f.push(`Codex: defaultPrompt "${String(p).slice(0, 30)}" ist leer oder laenger als 128 Zeichen`);
    }
  }
  sammle(f,
    pfadFehler('Codex interface.composerIcon', i.composerIcon, ctx.existiert),
    pfadFehler('Codex interface.logo', i.logo, ctx.existiert));
  return f;
}

/**
 * Die gemeinsame mcp.json: genau ein Eintrag "cachly", gestartet mit npx.
 * Kein CACHLY_QUELLE: src/neue-fassung.ts schaltet das Verhalten des
 * Claude-Plugins an genau dem Wert "claude-code-plugin" um.
 */
export function pruefeMcpDatei(obj) {
  const f = [];
  const server = obj?.mcpServers?.cachly;
  if (!server) return ['mcp.json: mcpServers.cachly fehlt'];
  if (Object.keys(obj.mcpServers).length !== 1) f.push('mcp.json: erwartet genau einen Server (cachly)');
  if (server.command !== 'npx') f.push(`mcp.json: command "${server.command}" statt npx`);
  if (JSON.stringify(server.args) !== JSON.stringify(['-y', '@cachly-dev/mcp-server@latest'])) {
    f.push('mcp.json: args muessen ["-y", "@cachly-dev/mcp-server@latest"] sein');
  }
  if (server.env && 'CACHLY_QUELLE' in server.env) f.push('mcp.json: CACHLY_QUELLE darf hier nicht stehen');
  const text = JSON.stringify(obj);
  if (text.includes('CLAUDE_PLUGIN_ROOT') || text.includes('user_config')) {
    f.push('mcp.json: Claude-Platzhalter (CLAUDE_PLUGIN_ROOT, user_config) gehoeren nicht in Cursor und Codex');
  }
  return f;
}

/** Jeder Skill im Ordner skills/ hat SKILL.md mit name und description im Kopf. */
export function pruefeSkills(wurzel) {
  const f = [];
  const dir = join(wurzel, 'skills');
  if (!existsSync(dir)) return ['skills/ fehlt'];
  const ordner = readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory() && existsSync(join(dir, n, 'SKILL.md')));
  if (ordner.length === 0) f.push('skills/: kein Skill mit SKILL.md gefunden');
  for (const n of ordner) {
    const text = readFileSync(join(dir, n, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const kopf = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
    if (!kopf) { f.push(`skills/${n}/SKILL.md: kein Kopf zwischen ---`); continue; }
    if (!/^name:\s*\S/m.test(kopf)) f.push(`skills/${n}/SKILL.md: name fehlt im Kopf`);
    if (!/^description:\s*\S/m.test(kopf)) f.push(`skills/${n}/SKILL.md: description fehlt im Kopf`);
  }
  return f;
}

/**
 * Alles zusammen fuer einen Ordner (in der Regel sdk/mcp).
 * @param {string} wurzel absoluter Pfad zu sdk/mcp
 * @returns {{fehler: string[], version: string}}
 */
export function pruefeAlles(wurzel) {
  const lies = (rel) => JSON.parse(readFileSync(join(wurzel, rel), 'utf8'));
  const existiert = (rel) => existsSync(join(wurzel, rel));
  const paket = lies('package.json');
  const ctx = { paketVersion: paket.version, paketLizenz: paket.license, existiert };
  const fehler = [];

  const cursor = lies('.cursor-plugin/plugin.json');
  const codex = lies('.codex-plugin/plugin.json');
  const claude = lies('.claude-plugin/plugin.json');
  fehler.push(...pruefeCursor(cursor, ctx), ...pruefeCodex(codex, ctx));
  fehler.push(...pruefeMcpDatei(lies('mcp.json')));
  fehler.push(...pruefeSkills(wurzel));

  // Dieselbe Kennung in allen drei Stores: ein Nutzer, der "cachly-brain" in
  // Claude Code kennt, findet dasselbe Wort in Cursor und Codex.
  if (cursor.name !== claude.name || codex.name !== claude.name) {
    fehler.push(`Namen weichen ab: claude "${claude.name}", cursor "${cursor.name}", codex "${codex.name}"`);
  }
  if (claude.version !== paket.version) fehler.push(`Claude: version "${claude.version}" weicht von package.json "${paket.version}" ab`);
  return { fehler, version: paket.version };
}
