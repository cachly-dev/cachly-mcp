/**
 * Japanisch, Koreanisch und Chinesisch in der zweiten Stufe und im Tor der Einblendung.
 *
 * Vorher (bis 0.14.61): `inhaltsWoerter` und `torWoerter` schnitten bei `[^a-z0-9]` jedes
 * CJK-Zeichen weg. Ein rein japanischer Prompt ergab eine leere Wortliste, `selectRelevant`
 * brach bei `torWoerter(prompt).length === 0` ab, und der Hook blendete NICHTS ein.
 *
 * Geprueft wird nach Eigenschaften ("enthaelt 東京", "enthaelt nie 京都"), nicht nach exakten
 * Listen: die ICU-Version des Rechners (lokal 77.1, in der CI eine andere) darf einzelne
 * Schnitte anders setzen.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inhaltsWoerter } from '../rangfolge.js';
import { torWoerter, zaehleBelege, Einblendbestand } from '../einblendung-kern.js';
import { selectRelevant } from '../einblendung.js';
import { cjkWoerter, bruecken } from '../cjk-woerter.js';
import { hatCjk, heuhaufenText, koreanischerStamm, hatIcuZerlegung } from '../cjk-zerlegen.js';
import { stopObservation, stopLernanfrage, kurzkennung } from '../ambient-cli.js';
import { tokenize } from '../search.js';

const tokenizeFuerTest = (t: string, expand = true) => tokenize(t, { crossLingualExpand: expand });

// ── Die alte Fassung, wörtlich, als Maßstab für "0 Änderung auf DE/EN" ──────────────────────────
const alteInhaltsWoerter = (text: string): Set<string> => new Set(
  text.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3),
);

// Die alte `torWoerter`, wörtlich (vor 0.14.62). Die Stoppwörter und die Stammbildung sind die der echten Datei.
import { stammKuerzen, STOPPWOERTER } from '../einblendung-kern.js';
const alteTorWoerter = (text: string): string[] => [...new Set(
  String(text).toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3 && !STOPPWOERTER.has(w))
    .map(stammKuerzen)
    .filter((w) => !STOPPWOERTER.has(w)),
)];

const ohneCjk = [
  'Die Migration lief vor dem Deploy, sonst bricht der Rollout ab.',
  'Wir haben die Lösung für Größenprobleme und Überwachung gefunden (ß, ä, ö, ü).',
  'CORS preflight fails when the OPTIONS handler sits behind auth middleware',
  'fail2ban sperrt nach 5 Versuchen; stampede protection via timestamptz',
  'Ｄｏｃｋｅｒ ohne CJK-Schrift: nur Vollbreite, kein Kana, kein Han', // Vollbreit-Latein allein loest nichts aus
  'ﬁnal ² ™ bleibt wie es ist',
  '',
];

describe('Latein bleibt Zeichen für Zeichen wie vorher', () => {
  it.each(ohneCjk)('inhaltsWoerter: %s', (t) => {
    expect([...inhaltsWoerter(t)]).toEqual([...alteInhaltsWoerter(t)]);
  });

  it('der ganze eingefrorene Korpus (499 Lektionen, 100 Fragen) gibt dieselben Wortmengen', () => {
    const k = JSON.parse(readFileSync(resolve(__dirname, '..', 'bench', 'korpus', 'korpus.json'), 'utf8'));
    let geprueft = 0;
    for (const l of k.lektionen) {
      const t = [l.topic, l.what_worked, l.what_failed].filter(Boolean).join(' ');
      expect(hatCjk(t)).toBe(false);
      expect([...inhaltsWoerter(t)]).toEqual([...alteInhaltsWoerter(t)]);
      geprueft++;
    }
    for (const q of k.fragen) {
      expect([...inhaltsWoerter(q.query)]).toEqual([...alteInhaltsWoerter(q.query)]);
      geprueft++;
    }
    expect(geprueft).toBe(k.lektionen.length + k.fragen.length);
  });

  it('torWoerter: lateinische Fragen geben dieselbe Liste wie vorher (alte Fassung als Massstab)', () => {
    const frageTexte = [
      ...ohneCjk,
      'Wie benutze ich fail2ban gegen Brute-Force in nginx?',
      'run database migration before deploy to production',
      'danke',
    ];
    for (const f of frageTexte) expect(torWoerter(f)).toEqual(alteTorWoerter(f));
    const k = JSON.parse(readFileSync(resolve(__dirname, '..', 'bench', 'korpus', 'korpus.json'), 'utf8'));
    for (const q of k.fragen) expect(torWoerter(q.query)).toEqual(alteTorWoerter(q.query));
    expect(torWoerter('')).toEqual([]);
    expect(torWoerter('ok')).toEqual([]);
  });

  it('zaehleBelege ohne CJK ist ein reines includes', () => {
    expect(zaehleBelege(['deploy', 'migration', 'nginx'], 'run migration before deploy')).toBe(2);
    expect(zaehleBelege(['deploy'], 'nur deutsch ohne treffer')).toBe(0);
  });
});

describe('Schicht A: NFKC nur mit CJK-Schrift', () => {
  it('vollbreite Buchstaben und halbbreite Katakana werden Normalform', () => {
    const w = inhaltsWoerter('Ｄｏｃｋｅｒ\u3000３０１６６ のﾃﾞﾌﾟﾛｲ');
    expect(w.has('docker')).toBe(true);
    expect(w.has('30166')).toBe(true);
    expect(w.has('デプロイ')).toBe(true);
  });

  it('hatCjk erkennt Kana, Han, Hangul und halbbreite Katakana, aber kein Latein', () => {
    for (const t of ['デプロイ', '部署', '배포', 'ﾃﾞﾌﾟﾛｲ']) expect(hatCjk(t)).toBe(true);
    for (const t of ['deploy', 'Größe', 'Ｄｏｃｋｅｒ', '']) expect(hatCjk(t)).toBe(false);
  });

  it('heuhaufenText ohne CJK ist genau toLowerCase', () => {
    expect(heuhaufenText('Ünïcode ﬁ ² ™ ABC')).toBe('Ünïcode ﬁ ² ™ ABC'.toLowerCase());
    expect(heuhaufenText('ﾃﾞﾌﾟﾛｲ Ｄｏｃｋｅｒ')).toBe('デプロイ docker');
  });
});

describe('Schicht B: Wortgrenzen statt blinder Bigramme', () => {
  it('Japanisch: ein leerer Prompt ist behoben', () => {
    const p = '本番環境デプロイ前にマイグレーションを実行';
    const tor = torWoerter(p);
    expect(tor.length).toBeGreaterThanOrEqual(4);
    for (const w of ['本番', '環境', 'デプロイ', 'マイグレーション', '実行']) expect(tor).toContain(w);
    expect(inhaltsWoerter(p).size).toBeGreaterThan(tor.length - 1);
  });

  it('Katakana-Fachwort bleibt ganz (ICU zerlegt es in マイ/グレー/ション, "グレー" heisst grau)', () => {
    const tor = torWoerter('マイグレーションを実行');
    expect(tor).toContain('マイグレーション');
    expect(tor).not.toContain('グレー');
  });

  it('keine Geistertreffer ueber Wortgrenzen: 東京都庁 ergibt nie 京都', () => {
    const w = inhaltsWoerter('東京都庁の本番環境にデプロイ');
    expect(w.has('京都')).toBe(false);
    expect(w.has('東京')).toBe(true);
    expect(w.has('本番')).toBe(true);
  });

  it('Japanisch: Grammatik und Einzelzeichen fallen weg', () => {
    const w = inhaltsWoerter('本番環境にデプロイしました');
    for (const g of ['に', 'を', 'しました', 'の']) expect(w.has(g)).toBe(false);
    for (const einzel of w) expect(einzel.length).toBeGreaterThanOrEqual(2);
  });

  it('Chinesisch: Fachwoerter bleiben ganz, 数据库 wird aus 数据+库 verbunden', () => {
    const tor = torWoerter('生产环境部署前运行数据库迁移');
    for (const w of ['生产', '环境', '部署', '迁移']) expect(tor).toContain(w);
    expect(tor).toContain('数据库');
    expect(tor).not.toContain('库');
  });

  it('Bigramme gibt es nur INNERHALB eines Wortes ueber zwei Zeichen, nie im Tor', () => {
    const { woerter, zusatz } = cjkWoerter('本番環境デプロイ');
    expect(zusatz).toContain('デプ');
    expect(zusatz).not.toContain('番環'); // ueber die Wortgrenze 本番|環境
    expect(zusatz).not.toContain('境デ'); // ueber die Wortgrenze 環境|デプロイ
    for (const b of zusatz) expect(woerter).not.toContain(b);
  });

  it('Katakana liefert Romaji ab vier Zeichen fuer die Seltenheit', () => {
    expect(inhaltsWoerter('デプロイ').has('depuroi')).toBe(true);
  });
});

describe('Schicht C: koreanische Partikel', () => {
  it('der Stamm kommt ohne Partikel, die Vollform bleibt fuer die Seltenheit', () => {
    expect(koreanischerStamm('배포를')).toBe('배포');
    expect(koreanischerStamm('마이그레이션에서')).toBe('마이그레이션');
    expect(koreanischerStamm('서버가')).toBe('서버');
    expect(koreanischerStamm('배포')).toBe('배포');
    // Der Stamm bleibt mindestens zwei Silben lang.
    expect(koreanischerStamm('하이')).toBe('하이');
    expect(koreanischerStamm('이')).toBe('이');
    const w = inhaltsWoerter('배포를 마이그레이션에서');
    for (const x of ['배포', '배포를', '마이그레이션', '마이그레이션에서']) expect(w.has(x)).toBe(true);
  });

  it('Tor: Stamm statt Vollform, "배포를" und "배포가" zaehlen beide als "배포"', () => {
    expect(torWoerter('배포를 마이그레이션을 실행')).toEqual(expect.arrayContaining(['배포', '마이그레이션', '실행']));
    expect(torWoerter('배포를')).toEqual(['배포']);
  });

  it('Funktionswoerter fallen weg', () => {
    const tor = torWoerter('배포 전에 마이그레이션 실행');
    expect(tor).not.toContain('전에');
  });
});

describe('ohne Intl.Segmenter bricht nichts ab', () => {
  afterEach(async () => {
    vi.unstubAllGlobals();
    const z = await import('../cjk-zerlegen.js');
    z.zerlegerVergessen();
  });

  it('Rueckfall auf ganze Schriftlaeufe, kein Fehler', async () => {
    const z = await import('../cjk-zerlegen.js');
    const echt = (Intl as unknown as { Segmenter?: unknown }).Segmenter;
    (Intl as unknown as { Segmenter?: unknown }).Segmenter = undefined;
    try {
      z.zerlegerVergessen();
      expect(z.hatIcuZerlegung()).toBe(false);
      const w = cjkWoerter('本番環境にデプロイ');
      expect(w.woerter.length).toBeGreaterThan(0);
      expect(() => torWoerter('生产环境部署')).not.toThrow();
    } finally {
      (Intl as unknown as { Segmenter?: unknown }).Segmenter = echt;
      z.zerlegerVergessen();
    }
    expect(typeof echt === 'function' ? hatIcuZerlegung() : true).toBe(true);
  });
});

// ── Ende zu Ende: das Tor und die Ordnung der Einblendung ───────────────────────────────────

const L = (topic: string, what_worked: string, extra: Record<string, unknown> = {}) => ({
  topic, what_worked, outcome: 'success', severity: 'major', recall_count: 0, ...extra,
});

const rauschen = [
  L('nginx:timeout-504', 'Set proxy_read_timeout to 60s; a 504 from the upstream means the value is too low.'),
  L('redis:maxmemory-evict', 'Set maxmemory and the allkeys-lru eviction policy so the cache never grows without bound.'),
  L('git:force-push-verboten', 'Never force push to main; use revert commits so the history stays intact.'),
  L('cors:preflight-auth', 'CORS preflight fails when the OPTIONS handler sits behind auth middleware.'),
  L('postgres:index-concurrently', 'Create indexes with CONCURRENTLY on live tables so writes are not blocked.'),
  L('docker:layer-cache', 'Copy package manifests first and install dependencies before copying the sources to use the layer cache.'),
];

const ja = L('deploy:マイグレーション-先に実行', '本番環境へデプロイする前に、データベースのマイグレーションを必ず先に実行する。順番を間違えるとサービスが停止する。');
const zh = L('deploy:迁移顺序', '生产环境部署之前必须先运行数据库迁移,否则服务会中断。');
const ko = L('deploy:마이그레이션-순서', '프로덕션 환경에 배포하기 전에 데이터베이스 마이그레이션을 먼저 실행해야 한다. 순서를 바꾸면 서비스가 중단된다.');
const en = L('deploy:migrations-first', 'Run database migrations before rolling the pods in production, otherwise the deployment fails.');
const jaNginx = L('nginx:タイムアウト設定', 'nginx のタイムアウトは proxy_read_timeout を 60 秒に設定する。504 エラーが出たらこの値を確認する。');
const zhDocker = L('docker:镜像缓存', 'Docker 构建时先复制依赖清单再安装依赖,这样可以利用镜像层缓存。');
const koDocker = L('docker:캐시', '도커 이미지를 빌드할 때 의존성 파일을 먼저 복사하면 레이어 캐시를 활용할 수 있다.');

const alle = [...rauschen, ja, zh, ko, en, jaNginx, zhDocker, koDocker];
const erste = (a: { lessons: { topic?: string }[] }) => a.lessons[0]?.topic;

describe('Ende zu Ende: gleiche Sprache', () => {
  it('Japanisch: der Hook blendet die richtige Lektion ein (vorher: nichts)', () => {
    const a = selectRelevant('本番環境にデプロイする前にマイグレーションを実行したい', alle);
    expect(erste(a)).toBe(ja.topic);
  });

  it('Chinesisch', () => {
    const a = selectRelevant('生产环境部署前要先运行数据库迁移吗', alle);
    expect(erste(a)).toBe(zh.topic);
  });

  it('Koreanisch (mit Partikeln)', () => {
    const a = selectRelevant('배포 전에 마이그레이션을 실행해야 하나요', alle);
    expect(erste(a)).toBe(ko.topic);
  });

  it('Japanisch zu einer anderen Lektion: nginx-Zeitlimit', () => {
    const a = selectRelevant('nginx のタイムアウトが 504 エラーになる', alle);
    expect(erste(a)).toBe(jaNginx.topic);
  });

  it('vollbreite und halbbreite Schreibweise finden dieselbe Lektion', () => {
    const a = selectRelevant('Ｄｏｃｋｅｒ ビルドで依存関係のキャッシュ', [...rauschen, L('docker:ビルドキャッシュ', 'Docker のビルドでは依存関係を先にコピーするとキャッシュが効く。')]);
    expect(erste(a)).toBe('docker:ビルドキャッシュ');
  });
});

describe('Ende zu Ende: ueber die Sprachgrenze (EN <-> JA/KO/ZH)', () => {
  it('englische Frage findet die japanische Lektion', () => {
    const a = selectRelevant('run database migration before deploy to production', [...rauschen, ja]);
    expect(erste(a)).toBe(ja.topic);
  });

  it('englische Frage findet die koreanische und die chinesische Lektion', () => {
    expect(erste(selectRelevant('run database migration before deploy to production', [...rauschen, ko]))).toBe(ko.topic);
    expect(erste(selectRelevant('run database migration before deploy to production', [...rauschen, zh]))).toBe(zh.topic);
  });

  it('japanische Frage findet die englische Lektion', () => {
    const a = selectRelevant('本番にデプロイする前にデータベースのマイグレーションを実行する', [...rauschen, en]);
    expect(erste(a)).toBe(en.topic);
  });

  it('koreanische und chinesische Frage finden die englische Lektion', () => {
    expect(erste(selectRelevant('배포 전에 데이터베이스 마이그레이션을 실행', [...rauschen, en]))).toBe(en.topic);
    expect(erste(selectRelevant('部署之前运行数据库迁移', [...rauschen, en]))).toBe(en.topic);
  });

  it('EIN getipptes Wort mit mehreren Uebersetzungen oeffnet das Tor nicht (belege = 1)', () => {
    const heu = heuhaufenText('Run the deploy; the deployment is rolled out. デプロイ 部署 배포');
    // `デプロイ` hat englische Eintraege `deploy` und `deployment`, beide stehen im Text: trotzdem 1.
    expect(zaehleBelege(['デプロイ'], heu)).toBe(1);
    expect(zaehleBelege(['deploy'], heu)).toBe(1);
    // Mit Mindestbeleg 2 blendet ein einziges Wort nichts ein.
    expect(selectRelevant('デプロイ', [...rauschen, en]).lessons).toEqual([]);
  });

  it('die Bruecke gibt je Schrift nur die andere Schrift zurueck', () => {
    expect(bruecken('deploy')).toContain('デプロイ');
    expect(bruecken('deploy').every((s) => hatCjk(s))).toBe(true);
    expect(bruecken('デプロイ')).toContain('deploy');
    expect(bruecken('デプロイ').every((s) => !hatCjk(s) && s.length >= 4)).toBe(true);
  });
});

describe('Zurueckhaltung: Fremdfragen bleiben stumm', () => {
  it.each([
    '猫の餌は何がいいですか', // Katzenfutter
    '고양이 사료는 무엇이 좋은가요', // Katzenfutter
    '猫粮应该怎么选择', // Katzenfutter
    '今日の天気はどうですか', // Wetter
    'Wie lange muss ein Rinderbraten im Ofen bleiben',
  ])('%s blendet nichts ein', (frage) => {
    expect(selectRelevant(frage, alle).lessons).toEqual([]);
  });

  it('eine CJK-Frage gegen einen rein lateinischen Bestand ohne Bezug bleibt stumm', () => {
    expect(selectRelevant('猫の餌は何がいいですか', rauschen).lessons).toEqual([]);
  });
});

describe('Sortierung und Bestand', () => {
  it('Einblendbestand findet die Lektion am Wort, auch wenn der Prompt nur Kana und Han enthaelt', () => {
    const b = new Einblendbestand(alle);
    const r = b.sortiere('マイグレーションを先に実行する');
    expect(r[0].lektion.topic).toBe(ja.topic);
    expect(r[0].belege).toBeGreaterThanOrEqual(2);
  });
});

describe('search.ts: Anfrage je Wort nachschlagen (nur zusaetzliche Tokens)', () => {
  it('ein ganzer japanischer Satz ruft die englischen Eintraege von デプロイ und マイグレーション ab', () => {
    const t = tokenizeFuerTest('本番環境にデプロイする前にマイグレーションを実行');
    expect(t).toEqual(expect.arrayContaining(['deploy', 'migration']));
  });

  it('Koreanisch: 배포를 findet den Eintrag 배포 (deploy)', () => {
    expect(tokenizeFuerTest('배포를 먼저 실행')).toEqual(expect.arrayContaining(['deploy']));
  });

  it('Dokumente (ohne Querverweis) bekommen keine zusaetzlichen englischen Tokens', () => {
    const t = tokenizeFuerTest('本番環境にデプロイする前に', false);
    expect(t).not.toContain('deploy');
  });

  it('Bigramme der alten Zerlegung bleiben (Vertrag aus search.test.ts)', () => {
    expect(tokenizeFuerTest('デプロイ', false)).toEqual(expect.arrayContaining(['デプ', 'プロ', 'ロイ']));
  });
});

// ── ambient-cli: Loesungssignal, Zweifel, Mindestlaenge und Name ────────────────────────────

const stop = (m: string) => stopObservation({ hook_event_name: 'Stop', last_assistant_message: m });

describe('stopObservation: Japanisch, Koreanisch, Chinesisch', () => {
  const ja1 = 'キャッシュの有効期限が原因でした。設定を修正しました。テストはすべて通り、本番環境でも確認できました。';
  const ko1 = '캐시 만료 시간이 원인이었습니다. 설정을 수정했습니다. 모든 테스트가 통과했고 프로덕션에서도 확인했습니다.';
  const zh1 = '问题出在缓存过期时间上,已修复。所有测试均已通过,生产环境中也已确认,问题不再出现。';

  it.each([['ja', ja1], ['ko', ko1], ['zh', zh1]])('%s: ein echtes Loesungssignal wird erkannt', (_s, m) => {
    expect(stop(m)).not.toBeNull();
  });

  it('die Mindestlaenge zaehlt CJK dichter (ein ehrlicher Satz mit 40 Zeichen reicht)', () => {
    const kurz = '設定を修正しました。本番環境でも確認できました。キャッシュの期限切れが原因でした。';
    expect(kurz.length).toBeLessThan(80);
    expect(stop(kurz)).not.toBeNull();
    expect(stop('修正しました')).toBeNull();
  });

  it.each([
    '原因は不明です。設定を修正しましたが、本番環境ではまだ同じエラーが出ています。調査を続けます。',
    '원인은 아직 알 수 없습니다. 설정을 수정했습니다만 프로덕션에서는 여전히 같은 오류가 발생합니다.',
    '原因不明,已修复了一部分设置,但是生产环境中仍然出现相同的错误,目前无法确认是否解决。',
    '修正しましたが、解決できていません。本番環境では同じ問題が起きています。もう少し調べます。',
    '해결했습니다라고 말하고 싶지만 아직 해결되지 않았습니다. 프로덕션에서 같은 문제가 계속 발생합니다.',
  ])('Zweifel und Verneinung sperren die Nachricht: %s', (m) => {
    expect(stop(m)).toBeNull();
  });

  it('ein blosses "原因は" ohne Vergangenheitsverb ist KEIN Loesungssignal', () => {
    expect(stop('原因は不明です。ログを確認しています。本番環境のデータベースに接続できるか調べています。')).toBeNull();
    expect(stop('원인은 알 수 없습니다. 로그를 확인하고 있습니다. 프로덕션 데이터베이스에 접속이 되는지 조사 중입니다.')).toBeNull();
  });

  it('englisch und deutsch verhalten sich wie vorher', () => {
    expect(stop('Fixed the redis timeout by raising the pool size. Tests are green and the deploy went through without errors.')).not.toBeNull();
    expect(stop('Root cause unknown. Still red after three attempts, will keep looking into the deployment pipeline tonight.')).toBeNull();
    expect(stop('Der Fehler lag am Cache. Behoben, die Tests sind gruen und der Rollout laeuft ohne weitere Fehler durch.')).not.toBeNull();
  });
});

describe('stopLernanfrage: kein gemeinsamer Name mehr fuer alle CJK-Meldungen', () => {
  const obs = (action: string) => ({ action, outcome: 'success' as const, details: action, severity: 'minor' as const });

  it('rein CJK: je Meldung ein eigener, ASCII-sicherer Name (vorher alle "auto:stop")', () => {
    const a = stopLernanfrage(obs('キャッシュの有効期限を修正しました')).topic;
    const b = stopLernanfrage(obs('データベースの接続を修正しました')).topic;
    const c = stopLernanfrage(obs('캐시 만료 시간을 수정했습니다')).topic;
    const d = stopLernanfrage(obs('已修复缓存过期时间')).topic;
    expect(new Set([a, b, c, d]).size).toBe(4);
    for (const t of [a, b, c, d]) {
      expect(t).toMatch(/^auto:cjk[0-9a-f]{8}$/);
      expect(t).not.toBe('auto:stop');
      expect(t).not.toBe('auto:');
    }
  });

  it('gleiche Meldung, gleicher Name (stabil), auch halbbreit gegen vollbreit', () => {
    expect(stopLernanfrage(obs('キャッシュを修正しました')).topic).toBe(stopLernanfrage(obs('キャッシュを修正しました')).topic);
    expect(stopLernanfrage(obs('ﾃﾞﾌﾟﾛｲを修正しました')).topic).toBe(stopLernanfrage(obs('デプロイを修正しました')).topic);
  });

  it('gemischt: der lateinische Teil bleibt lesbar im Namen', () => {
    const t = stopLernanfrage(obs('Redis のタイムアウトを修正しました')).topic;
    expect(t).toMatch(/^auto:redis-cjk[0-9a-f]{8}$/);
  });

  it('ohne CJK ist der Name Zeichen fuer Zeichen wie vorher', () => {
    expect(stopLernanfrage(obs('Fixed the redis timeout by raising pool')).topic).toBe('auto:fixed-the-redis-timeout');
    expect(stopLernanfrage(obs('!!!')).topic).toBe('auto:stop');
    expect(stopLernanfrage(obs('deploy:fix redis pool')).topic).toBe('deploy:fix-redis-pool');
  });

  it('die Kurzkennung ist 8 Hexziffern und deterministisch', () => {
    expect(kurzkennung('abc')).toMatch(/^[0-9a-f]{8}$/);
    expect(kurzkennung('abc')).toBe(kurzkennung('abc'));
    // FNV-1a 32 Bit, bekannter Wert: "a" -> e40c292c
    expect(kurzkennung('a')).toBe('e40c292c');
    expect(kurzkennung('a')).not.toBe(kurzkennung('b'));
  });

  it('das Thema besteht nie nur aus der Kategorie (die API haengt sonst einen Namen an)', () => {
    for (const a of ['修正しました', '수정했습니다', '已修复']) {
      expect(stopLernanfrage(obs(a)).topic).not.toMatch(/^[a-z0-9_-]+:$/);
    }
  });

  it('ICU ist da (sonst prueft dieser Lauf den Rueckfall statt der Zerlegung)', () => {
    expect(hatIcuZerlegung()).toBe(true);
  });
});
