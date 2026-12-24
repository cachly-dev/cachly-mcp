/**
 * Werkzeug `agent_inbox`: Post an andere KI-Werkzeuge senden und eigene lesen.
 *
 * KI-Postfach Stufe 3, Welle A (.agent/cachly/BAUPLAN-postfach-stufe-3.md, E4).
 * Bis Stufe 2 schrieb ein Werkzeug Post per learn_from_attempts und musste die
 * Konvention kennen (Topic inbox:<an>:<datum>-<stichwort>, Tags for-/from-).
 * Jetzt baut der Server Topic und Tags selbst (POST /postfach) und filtert wie
 * bei jeder Lektion: Geheimnisse, Personendaten, eingeschleuste Anweisungen.
 *
 * Lesen: GET /postfach mit eigenem Leser (`m-`, je Server-Prozess und Konto)
 * und vollem Text (voll=1, bis 4.000 Zeichen). Danach quittiert das Werkzeug:
 * der naechste Aufruf zeigt nur Neues, `all` zeigt auch Gelesenes (7 Tage).
 * Der Prompt-Hook hat einen anderen Leser (die Sitzung) und zeigt neue Post
 * trotzdem; die Quittung hier zaehlt nur fuer "also shown in N other sessions".
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import {
  AGENT_KEY_ID_RE,
  betreffStichwort,
  erzeugeAgentSchluessel,
  ladeAgentSchluessel,
  signierePost,
  speichereAgentSchluessel,
  trimmeWieServer,
  type AgentSchluessel,
  type PostfachSignatur,
} from '../agent-identitaet.js';
import { entschaerfe, rahmeEin } from '../einblendung-rahmen.js';
import { schwaerze } from '../geheimnis-filter.js';
import { clientName, ermittleQuelle } from '../herkunft.js';
import {
  POSTFACH_HINWEIS, SIGNATUR_HINWEIS, absenderVon, lesePqBriefMetadaten, signaturMarke, zeitText, zustellbar, type PostfachNachricht,
} from '../postfach.js';
import {
  empfangeGeheimnisBlindInEnv,
  extrahierePqEnvelope,
  ladeOderErzeugePqVault,
  leseEnvWertAusText,
  PQ_ALGORITHM,
  pruefeSicherenEnvPfad,
  standardPqVaultPfad,
  versiegleGeheimnisPq,
  type PqPublicIdentity,
} from '../pq-vault.js';
import { istMehrmandant } from '../remote-zugang.js';
import { apiFehler } from '../rolle.js';

type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const POSTFACH_TOOL_NAMES = new Set(['agent_inbox']);

/** Hoechstens so viele Zeichen je Nachricht (wie der Server mit voll=1). */
export const POSTFACH_TEXT_MAX = 4000;
/** Hoechstens so viele Nachrichten je Lesen. */
const LESEN_LIMIT = 10;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const START = Date.now();

/**
 * Eigener Name aus dem MCP-Client: claude-code -> claude, cursor-vscode -> cursor.
 * Unbekannte Clients: ihr Name als Kennung (klein, a-z0-9-), '' ohne Client.
 */
export function absenderAusClient(client: string): string {
  const n = String(client ?? '').trim().toLowerCase();
  if (!n) return '';
  const bekannt: Array<[string, string]> = [
    ['opencode', 'opencode'], ['claude', 'claude'], ['cursor', 'cursor'], ['antigravity', 'antigravity'], ['grok', 'grok'], ['hermes', 'hermes'],
    ['windsurf', 'windsurf'], ['codex', 'codex'], ['gemini', 'gemini'], ['copilot', 'copilot'],
    ['visual studio code', 'copilot'], ['vscode', 'copilot'], ['zed', 'zed'],
  ];
  for (const [teil, name] of bekannt) if (n.includes(teil)) return name;
  return n.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
}

function eigenerName(as: unknown): string {
  if (typeof as === 'string' && as.trim()) return absenderAusClient(as);
  const ausSchalter = String(process.env.CACHLY_POSTFACH_NAME ?? '').trim().toLowerCase();
  if (ausSchalter && NAME_RE.test(ausSchalter)) return ausSchalter;
  return absenderAusClient(clientName());
}

/** Leser dieses Werkzeugs: je Server-Prozess und Konto, nur als Hashwert. */
export function werkzeugLeser(name: string, principal = ermittleQuelle().principal ?? ''): string {
  const roh = `${hostname()}|${process.pid}|${START}|${principal}|${name}`;
  return `m-${createHash('sha1').update(roh).digest('hex').slice(0, 16)}`;
}

function fehlt(was: string): string {
  return `⚠️ **agent_inbox** – ${was}`;
}

interface SendenAntwort {
  ok?: boolean;
  topic?: string;
  proposed?: boolean;
  geschwaerzt?: unknown;
  tuersteher?: unknown;
  /** Der Filter hat den Text geaendert, die Signatur passte nicht mehr. */
  signatur_verworfen?: boolean;
}

/**
 * Signiert eine Sendung, wenn fuer dieses Brain und diesen Namen ein Schluessel
 * auf dem Rechner liegt (id_init). Ohne Schluessel bleibt die Sendung, wie sie
 * ist. Ein Fehler hier haelt keine Nachricht auf, er wird nur gemeldet.
 */
function signiert(
  instanz: string,
  sendung: { an: string; von: string; betreff: string; text: string; antwort_auf?: string; art?: string },
): { sendung: typeof sendung & { signatur?: PostfachSignatur }; hinweis: string } {
  if (istMehrmandant()) return { sendung, hinweis: '' }; // fremder Rechner: hier liegt kein Schluessel des Absenders
  try {
    const schluessel = ladeAgentSchluessel(instanz, sendung.von);
    if (!schluessel) return { sendung, hinweis: '' };
    const betreff = betreffStichwort(sendung.betreff);
    const signatur = signierePost({
      instanz, von: sendung.von, an: sendung.an, art: sendung.art ?? 'info', stichwort: betreff,
      antwortAuf: sendung.antwort_auf ?? '', text: sendung.text,
    }, schluessel);
    return { sendung: { ...sendung, betreff, signatur }, hinweis: `🔏 Signed with \`${schluessel.key_id}\`.` };
  } catch (e) {
    return { sendung, hinweis: `⚠️ Sent unsigned: ${(e as Error).message}` };
  }
}

function signaturHinweis(r: SendenAntwort, hinweis: string): string[] {
  if (r.signatur_verworfen) return ['⚠️ The signature was dropped because the text was redacted: the message shows as unsigned.'];
  return hinweis ? [hinweis] : [];
}

async function senden(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  const an = String(args.to ?? '').trim().toLowerCase();
  const text = trimmeWieServer(String(args.message ?? ''));
  const betreff = String(args.subject ?? '').trim();
  const antwortAuf = String(args.reply_to ?? '').trim();
  const artRoh = String(args.kind ?? '').trim().toLowerCase();
  if (artRoh && artRoh !== 'info' && artRoh !== 'handoff') {
    return fehlt('`kind` must be "info" or "handoff".');
  }
  if (!NAME_RE.test(an)) return fehlt('`to` is required: the recipient tool, e.g. claude, cursor, antigravity, grok.');
  if (!text) return fehlt('`message` is required. Put the request in the first 100 characters.');
  if ([...text].length > POSTFACH_TEXT_MAX) return fehlt(`\`message\` has ${[...text].length} characters, at most ${POSTFACH_TEXT_MAX}.`);

  const { sendung, hinweis } = signiert(instanz, {
    an,
    von: ich,
    betreff,
    text,
    ...(antwortAuf ? { antwort_auf: antwortAuf } : {}),
    ...(artRoh === 'handoff' ? { art: 'handoff' } : {}),
  });
  const r = await apiFetch<SendenAntwort>(`/api/v1/instances/${encodeURIComponent(instanz)}/postfach`, {
    method: 'POST',
    body: JSON.stringify(sendung),
  });
  const handoffHinweis = artRoh === 'handoff' ? ' (🤝 team handoff)' : '';
  const zeilen = [`📮 Message for **${an}** saved (from ${ich})${handoffHinweis}.`, `Topic: \`${r.topic ?? '?'}\``];
  if (r.proposed) {
    zeilen.push('⏳ Your role needs approval: an admin of this Brain must approve it before anyone sees it.');
  } else {
    zeilen.push(`${an} sees it in its next prompt (cachly hook) or with agent_inbox(action="read", as="${an}").`);
  }
  const geschwaerzt = Number(r.geschwaerzt ?? 0);
  if (Number.isFinite(geschwaerzt) && geschwaerzt > 0) zeilen.push(`🔒 ${geschwaerzt} secret(s) were redacted before saving.`);
  const verdacht = Array.isArray(r.tuersteher) ? r.tuersteher.length : r.tuersteher ? 1 : 0;
  if (verdacht > 0) zeilen.push('🚧 The gatekeeper flagged the text (instructions or a risky command). Flagged messages are not delivered.');
  zeilen.push(...signaturHinweis(r, hinweis));
  return zeilen.join('\n');
}

async function lesen(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  const alle = args.all === true || args.all === 'true';
  const leser = werkzeugLeser(ich);
  const basis = `/api/v1/instances/${encodeURIComponent(instanz)}/postfach`;
  const r = await apiFetch<{ nachrichten?: PostfachNachricht[] }>(
    `${basis}?an=${ich}&leser=${leser}&voll=1&limit=${LESEN_LIMIT}${alle ? '&alle=1' : ''}`,
  );
  const post = (Array.isArray(r?.nachrichten) ? r.nachrichten : []).filter((n) => zustellbar(n, `inbox:${ich}:`));
  if (post.length === 0) {
    return alle
      ? `📭 No messages for ${ich} in the last 7 days.`
      : `📭 No unread messages for ${ich}. Older ones: agent_inbox(action="read", all=true).`;
  }

  const zeilen = [`📬 ${post.length} message${post.length === 1 ? '' : 's'} for ${ich} (inbox:${ich}), newest first:`];
  for (const n of post) {
    const pqMeta = lesePqBriefMetadaten(n);
    const handoff = pqMeta
      ? ' · 🔐 pq-secret'
      : (n.tags ?? []).includes('kind-handoff')
        ? ' · 🤝 team handoff'
        : '';
    const gelesen = n.schon_gelesen ? ' · already read' : '';
    zeilen.push('', `### ${signaturMarke(n)}from ${absenderVon(n)} · ${zeitText(n.erstellt)} · ${n.topic}${handoff}${gelesen}`);
    if (pqMeta) {
      zeilen.push(
        `🔐 **Post-Quantum Sealed Secret:** \`${pqMeta.env}\` (recipient \`${pqMeta.fp}\` · \`${pqMeta.alg}\`)`,
        `Write blindly to \`.env.local\` (0 plaintext bytes in AI context): \`agent_inbox(action="pq_receive_env", subject="${n.topic}", env_file=".env.local")\``,
      );
    } else {
      // Eine Kopfzeile im Text darf nicht wie eine weitere (gepruefte) Nachricht aussehen.
      const text = schwaerze(String(n.what_worked ?? '')).text.trim().replace(/^(\s*)(#{1,6}\s)/gm, '$1\\$2');
      zeilen.push(text || '(empty)');
    }
  }
  if (post.some((n) => n.signatur?.status === 'verified')) zeilen.push('', SIGNATUR_HINWEIS);
  zeilen.push('', `Reply: agent_inbox(action="send", to="<sender>", reply_to="<topic>", message="...")`);

  const neu = post.filter((n) => !n.schon_gelesen && typeof n.id === 'string' && n.id).map((n) => n.id as string);
  if (neu.length > 0) {
    try {
      await apiFetch(`${basis}/quittung`, { method: 'POST', body: JSON.stringify({ an: ich, leser, ids: neu }) });
    } catch {
      // Lieber doppelt als verloren: ohne Quittung zeigt der naechste Aufruf sie noch einmal.
    }
  }
  return rahmeEin(zeilen.join('\n'), POSTFACH_HINWEIS);
}

const PQ_HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const PQ_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

function vaultPfadAusUmgebung(): string {
  const ueberschrieben = String(process.env.CACHLY_PQ_VAULT_PATH ?? '').trim();
  return ueberschrieben || standardPqVaultPfad();
}

async function pqInitUndRegistrieren(instanz: string, ich: string, apiFetch: ApiFetch): Promise<string> {
  if (!PQ_HANDLE_RE.test(ich)) {
    return fehlt('`as` must be a valid handle (2..32 lowercase letters, digits, "-") to register a PQ public key.');
  }
  const paar = ladeOderErzeugePqVault(vaultPfadAusUmgebung());
  await apiFetch(`/api/v1/instances/${encodeURIComponent(instanz)}/pq-keys/${encodeURIComponent(ich)}`, {
    method: 'PUT',
    body: JSON.stringify({
      fingerprint: paar.fingerprint,
      x25519_pub: paar.x25519_pub,
      mlkem768_ek: paar.mlkem768_ek,
    }),
  });
  return [
    `🔐 Post-Quantum Vault ready & public key registered for **@${ich}**.`,
    `Fingerprint: \`${paar.fingerprint}\` · Algorithm: \`${PQ_ALGORITHM}\``,
    'Your private ML-KEM-768 + X25519 key stays local in `~/.cachly/pq-vault.json` (mode 0600).',
  ].join('\n');
}

async function pqSchluesselListe(instanz: string, apiFetch: ApiFetch): Promise<string> {
  const r = await apiFetch<{ keys?: Array<{ handle: string; fingerprint: string; updated_at?: string }> }>(
    `/api/v1/instances/${encodeURIComponent(instanz)}/pq-keys`,
  );
  const liste = Array.isArray(r?.keys) ? r.keys : [];
  if (liste.length === 0) {
    return '🔑 No Post-Quantum public keys registered on this Brain yet. Each teammate runs `agent_inbox(action="pq_init", as="<handle>")` once.';
  }
  const zeilen = [`🔑 **${liste.length} Post-Quantum recipient key${liste.length === 1 ? '' : 's'}** on this Brain:`];
  for (const k of liste) {
    zeilen.push(`- **@${k.handle}** · \`${k.fingerprint}\`${k.updated_at ? ` · updated ${zeitText(k.updated_at)}` : ''}`);
  }
  return zeilen.join('\n');
}

async function pqSendeAusEnv(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  const an = String(args.to ?? '').trim().toLowerCase();
  const envName = String(args.env_name ?? '').trim();
  if (!PQ_HANDLE_RE.test(an)) return fehlt('`to` is required for `pq_send_env`: recipient handle (e.g. marc).');
  if (!PQ_ENV_NAME_RE.test(envName)) return fehlt('`env_name` is required for `pq_send_env` (e.g. STRIPE_WEBHOOK_SECRET, max 64 chars).');

  let quellPfad: string;
  try {
    quellPfad = pruefeSicherenEnvPfad(String(args.env_file ?? '.env.local'));
  } catch (e) {
    return fehlt((e as Error).message);
  }
  if (!existsSync(quellPfad)) {
    return fehlt(`Source file \`${quellPfad}\` does not exist.`);
  }
  const klartext = leseEnvWertAusText(readFileSync(quellPfad, 'utf8'), envName);
  if (klartext === null || klartext === '') {
    return fehlt(`Variable \`${envName}\` not found or empty in \`${quellPfad}\`.`);
  }

  const empfaenger = await apiFetch<PqPublicIdentity>(
    `/api/v1/instances/${encodeURIComponent(instanz)}/pq-keys/${encodeURIComponent(an)}`,
  );
  const umschlag = versiegleGeheimnisPq(klartext, empfaenger, envName);
  const { sendung, hinweis } = signiert(instanz, {
    an,
    von: ich,
    betreff: `pq-secret-${envName.toLowerCase()}`,
    art: 'pq-secret',
    text: JSON.stringify(umschlag),
  });
  const r = await apiFetch<SendenAntwort>(`/api/v1/instances/${encodeURIComponent(instanz)}/postfach`, {
    method: 'POST',
    body: JSON.stringify(sendung),
  });
  return [
    `🔐 Sealed & delivered \`${envName}\` (${Buffer.byteLength(klartext, 'utf8')} bytes) to **@${an}** (\`${umschlag.fp}\`, \`${PQ_ALGORITHM}\`).`,
    `Topic: \`${r.topic ?? '?'}\` · **0 plaintext bytes** exposed to AI context or server.`,
    ...signaturHinweis(r, hinweis),
  ].join('\n');
}

async function pqEmpfangeInEnv(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  let zielPfad: string;
  try {
    zielPfad = pruefeSicherenEnvPfad(String(args.env_file ?? '.env.local'));
  } catch (e) {
    return fehlt((e as Error).message);
  }

  const paar = ladeOderErzeugePqVault(vaultPfadAusUmgebung());
  const wunschTopic = String(args.subject ?? args.reply_to ?? '').trim();
  const leser = werkzeugLeser(ich);
  const basis = `/api/v1/instances/${encodeURIComponent(instanz)}/postfach`;
  const r = await apiFetch<{ nachrichten?: PostfachNachricht[] }>(
    `${basis}?an=${ich}&leser=${leser}&voll=1&limit=${LESEN_LIMIT}&alle=1`,
  );
  const post = (Array.isArray(r?.nachrichten) ? r.nachrichten : []).filter((n) => zustellbar(n, `inbox:${ich}:`));

  const treffer = wunschTopic
    ? post.find((n) => n.topic === wunschTopic)
    : post.find((n) => {
        const meta = lesePqBriefMetadaten(n);
        return meta !== null && meta.fp === paar.fingerprint;
      });

  if (!treffer) {
    return wunschTopic
      ? fehlt(`No PQ secret message with topic \`${wunschTopic}\` found in \`inbox:${ich}\`.`)
      : fehlt(`No PQ secret addressed to your local vault (\`${paar.fingerprint}\`) found in \`inbox:${ich}\`.`);
  }

  const absender = entschaerfe(`${signaturMarke(treffer)}from ${absenderVon(treffer)}`);
  let quittung;
  try {
    const envelope = extrahierePqEnvelope(String(treffer.what_worked ?? ''));
    quittung = empfangeGeheimnisBlindInEnv(envelope, paar, zielPfad, { fremderAbsender: true, ersetzen: args.overwrite === true });
  } catch (e) {
    return fehlt(`Could not accept the PQ envelope ${absender}: ${(e as Error).message}`);
  }

  if (!treffer.schon_gelesen && typeof treffer.id === 'string' && treffer.id) {
    try {
      await apiFetch(`${basis}/quittung`, { method: 'POST', body: JSON.stringify({ an: ich, leser, ids: [treffer.id] }) });
    } catch {
      // Quittung ist best-effort
    }
  }

  return [
    `✅ Secret \`${quittung.env_name}\` ${absender} verified & written blindly to \`${quittung.target_file}\` (${quittung.value_bytes} bytes, \`${quittung.algorithm}\`).`,
    '🔒 **0 plaintext bytes** exposed to AI context.',
  ].join('\n');
}

interface AgentKeyZeile {
  handle: string;
  key_id: string;
  status: string;
  created_at?: string;
}

function agentKeyWeg(instanz: string, name: string): string {
  return `/api/v1/instances/${encodeURIComponent(instanz)}/agent-keys/${encodeURIComponent(name)}`;
}

async function registriere(instanz: string, ich: string, k: AgentSchluessel, ersetzt: string, apiFetch: ApiFetch): Promise<void> {
  await apiFetch(agentKeyWeg(instanz, ich), {
    method: 'PUT',
    body: JSON.stringify({ key_id: k.key_id, ed25519_pub: k.ed25519_pub, ...(ersetzt ? { replaces: ersetzt } : {}) }),
  });
}

const BEWEIST = 'Your messages are signed from now on. A signature proves the key, not that the content is true.';

async function idInit(instanz: string, ich: string, apiFetch: ApiFetch): Promise<string> {
  const vorhanden = ladeAgentSchluessel(instanz, ich);
  if (vorhanden) {
    try {
      await registriere(instanz, ich, vorhanden, '', apiFetch);
      return [`🔏 **@${ich}** already has the active key \`${vorhanden.key_id}\`.`, BEWEIST].join('\n');
    } catch (e) {
      // Woanders abgeloest oder widerrufen: mit einem neuen Schluessel weiter.
      if (apiFehler(e).code !== 'key_no_longer_active') throw e;
    }
  }
  const neu = erzeugeAgentSchluessel();
  await registriere(instanz, ich, neu, '', apiFetch);
  speichereAgentSchluessel(instanz, ich, neu);
  return [
    `🔏 Signing key registered for **@${ich}**: \`${neu.key_id}\` (Ed25519).`,
    BEWEIST,
    'The private key stays local in `~/.cachly/agent-identity.json` (mode 0600).',
  ].join('\n');
}

async function idWechsel(instanz: string, ich: string, apiFetch: ApiFetch): Promise<string> {
  const alt = ladeAgentSchluessel(instanz, ich);
  if (!alt) return fehlt(`no local signing key for @${ich}. Run agent_inbox(action="id_init", as="${ich}") first.`);
  const neu = erzeugeAgentSchluessel();
  await registriere(instanz, ich, neu, alt.key_id, apiFetch);
  // Erst nach der Zusage des Servers: sonst waere der alte Schluessel weg und der neue unbekannt.
  speichereAgentSchluessel(instanz, ich, neu);
  return [
    `🔏 Key of **@${ich}** rotated: \`${alt.key_id}\` → \`${neu.key_id}\`.`,
    'Messages sent before the rotation stay verified. If the old key may be in other hands, also revoke it: ' +
      `agent_inbox(action="id_revoke", as="${ich}", subject="${alt.key_id}").`,
  ].join('\n');
}

async function idWiderruf(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  const wunsch = String(args.subject ?? '').trim().toLowerCase();
  if (wunsch && !AGENT_KEY_ID_RE.test(wunsch)) return fehlt('`subject` must be a key id (`ed_` + 16 hex), see action="id_keys".');
  let lokal: AgentSchluessel | null = null;
  try {
    lokal = istMehrmandant() ? null : ladeAgentSchluessel(instanz, ich);
  } catch (e) {
    if (!wunsch) throw e; // mit Kennung geht der Widerruf auch ohne lesbare Datei
  }
  const keyId = wunsch || lokal?.key_id;
  if (!keyId) return fehlt('no local signing key: pass the key id as `subject`, see action="id_keys".');
  await apiFetch(`${agentKeyWeg(instanz, ich)}/revoke`, { method: 'POST', body: JSON.stringify({ key_id: keyId }) });
  const war = lokal?.key_id === keyId;
  if (war) speichereAgentSchluessel(instanz, ich, null);
  return [
    `🚫 Key \`${keyId}\` of **@${ich}** revoked. All messages signed with it now show as invalid, also older ones.`,
    ...(war ? [`You send unsigned until you run agent_inbox(action="id_init", as="${ich}").`] : []),
  ].join('\n');
}

async function idListe(instanz: string, apiFetch: ApiFetch): Promise<string> {
  const r = await apiFetch<{ keys?: AgentKeyZeile[] }>(`/api/v1/instances/${encodeURIComponent(instanz)}/agent-keys`);
  const liste = Array.isArray(r?.keys) ? r.keys : [];
  if (liste.length === 0) return '🔏 No signing keys on this Brain yet. Create one: agent_inbox(action="id_init", as="<handle>").';
  return [
    `🔏 **${liste.length} signing key${liste.length === 1 ? '' : 's'}** on this Brain:`,
    ...liste.map((k) => `- **@${k.handle}** · \`${k.key_id}\` · ${k.status}${k.created_at ? ` · since ${zeitText(k.created_at)}` : ''}`),
  ].join('\n');
}

export async function handlePostfachTool(
  name: string,
  args: Record<string, unknown>,
  _getConnection: unknown,
  apiFetch: ApiFetch,
): Promise<string | null> {
  if (!POSTFACH_TOOL_NAMES.has(name)) return null;
  const instanz = String(args.instance_id ?? '').trim();
  if (!instanz) return fehlt('no Brain configured. Run `npx -y @cachly-dev/mcp-server setup` or pass instance_id.');
  const aktion = String(args.action ?? '').trim().toLowerCase();
  if (aktion.startsWith('pq_')) {
    if (istMehrmandant()) {
      return fehlt('Post-Quantum local vault actions require local stdio MCP (private keys and .env files never touch remote servers).');
    }
    if (aktion === 'pq_keys') return pqSchluesselListe(instanz, apiFetch);
    const ichPq = eigenerName(args.as);
    if (!NAME_RE.test(ichPq)) return fehlt('`as` is required here: your own handle, e.g. marc, heinrich.');
    if (aktion === 'pq_init') return pqInitUndRegistrieren(instanz, ichPq, apiFetch);
    if (aktion === 'pq_send_env') return pqSendeAusEnv(instanz, args, ichPq, apiFetch);
    if (aktion === 'pq_receive_env') return pqEmpfangeInEnv(instanz, args, ichPq, apiFetch);
  }
  if (aktion === 'id_keys') return idListe(instanz, apiFetch);
  const ich = eigenerName(args.as);
  if (!NAME_RE.test(ich)) return fehlt('`as` is required here: your own tool name, e.g. claude, cursor, antigravity.');
  if (aktion === 'id_revoke') return idWiderruf(instanz, args, ich, apiFetch);
  if (aktion === 'id_init' || aktion === 'id_rotate') {
    if (istMehrmandant()) return fehlt('Creating a signing key requires local stdio MCP: the private key never touches a remote server.');
    return aktion === 'id_init' ? idInit(instanz, ich, apiFetch) : idWechsel(instanz, ich, apiFetch);
  }
  if (aktion === 'send') return senden(instanz, args, ich, apiFetch);
  if (aktion === 'read') return lesen(instanz, args, ich, apiFetch);
  return fehlt('`action` must be "send", "read", "pq_init", "pq_keys", "pq_send_env", "pq_receive_env", "id_init", "id_rotate", "id_revoke" or "id_keys".');
}
