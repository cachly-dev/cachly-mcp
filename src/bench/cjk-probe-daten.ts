/**
 * Handgeschriebene Probe fuer Japanisch, Koreanisch und Chinesisch.
 *
 * Das ist KEIN Benchmark. Der eingefrorene Korpus (korpus.json, 499 Lektionen, 100 Fragen)
 * enthaelt kein einziges CJK-Zeichen und kann einen CJK-Gewinn darum nicht zeigen. Diese Probe
 * zeigt nur, ob der Hook fuer CJK ueberhaupt etwas einblendet und die richtige Lektion nennt:
 * 8 Lektionen je Sprache, je Lektion eine selbst formulierte Frage in der Sprache der Lektion
 * und eine englische, dazu 12 Fremdfragen. Die Fragen sind keine Satzkopien der Lektionen.
 */

export interface ProbeLektion { gruppe: string; sprache: 'ja' | 'ko' | 'zh' | 'en'; topic: string; what_worked: string; }
export interface ProbeFrage { gruppe: string; sprache: 'ja' | 'ko' | 'zh' | 'en'; frage: string; }

export const LEKTIONEN: ProbeLektion[] = [
  // 1 Migration vor dem Ausrollen
  { gruppe: 'migration', sprache: 'en', topic: 'deploy:migrations-before-rollout', what_worked: 'Run database migrations before rolling the pods in production, otherwise the new code hits the old schema and the deployment fails.' },
  { gruppe: 'migration', sprache: 'ja', topic: 'deploy:マイグレーション先行', what_worked: '本番環境へデプロイする前に、データベースのマイグレーションを必ず先に実行する。順番を間違えると新しいコードが古いスキーマに当たり、サービスが停止する。' },
  { gruppe: 'migration', sprache: 'ko', topic: 'deploy:마이그레이션-먼저', what_worked: '프로덕션 환경에 배포하기 전에 데이터베이스 마이그레이션을 반드시 먼저 실행한다. 순서를 바꾸면 새 코드가 이전 스키마와 충돌해서 서비스가 중단된다.' },
  { gruppe: 'migration', sprache: 'zh', topic: 'deploy:先迁移再发布', what_worked: '在生产环境部署之前,必须先运行数据库迁移。顺序反了,新代码就会遇到旧的表结构,服务随之中断。' },
  // 2 nginx 504
  { gruppe: 'nginx', sprache: 'en', topic: 'nginx:504-timeout', what_worked: 'When nginx returns a 504 error, raise proxy_read_timeout to 60 seconds. A slow upstream response needs more than the default value.' },
  { gruppe: 'nginx', sprache: 'ja', topic: 'nginx:504タイムアウト', what_worked: 'nginx で 504 エラーが出る場合は、proxy_read_timeout を 60 秒に延ばす。アップストリームの応答が遅いとデフォルトの値では足りない。' },
  { gruppe: 'nginx', sprache: 'ko', topic: 'nginx:504-타임아웃', what_worked: 'nginx에서 504 오류가 나면 proxy_read_timeout 값을 60초로 늘린다. 업스트림 응답이 느리면 기본값으로는 부족하다.' },
  { gruppe: 'nginx', sprache: 'zh', topic: 'nginx:504超时', what_worked: 'nginx 出现 504 错误时,把 proxy_read_timeout 调到 60 秒。上游响应较慢时,默认值不够用。' },
  // 3 Redis Speicher
  { gruppe: 'redis', sprache: 'en', topic: 'redis:memory-limit', what_worked: 'When redis memory keeps growing, set maxmemory and use the allkeys-lru eviction policy so the cache stays bounded.' },
  { gruppe: 'redis', sprache: 'ja', topic: 'redis:メモリ上限と削除ポリシー', what_worked: 'Redis のメモリが増え続ける場合は maxmemory を設定し、削除ポリシーを allkeys-lru にする。これでキャッシュが際限なく大きくなるのを防げる。' },
  { gruppe: 'redis', sprache: 'ko', topic: 'redis:메모리-상한', what_worked: 'Redis 메모리가 계속 늘어나면 maxmemory를 설정하고 삭제 정책을 allkeys-lru로 지정한다. 그러면 캐시가 무한정 커지지 않는다.' },
  { gruppe: 'redis', sprache: 'zh', topic: 'redis:内存上限', what_worked: 'Redis 内存不断增长时,设置 maxmemory,并把淘汰策略设为 allkeys-lru,这样缓存就不会无限增大。' },
  // 4 Git erzwungenes Pushen
  { gruppe: 'git', sprache: 'en', topic: 'git:no-force-push', what_worked: 'Never force push to the main branch. Undo changes with a revert commit so the history stays intact.' },
  { gruppe: 'git', sprache: 'ja', topic: 'git:強制プッシュ禁止', what_worked: 'main ブランチへの強制プッシュは禁止。履歴を壊さないよう、取り消しは revert コミットで行う。' },
  { gruppe: 'git', sprache: 'ko', topic: 'git:강제-푸시-금지', what_worked: 'main 브랜치에는 강제 푸시를 하지 않는다. 히스토리를 보존하려면 되돌리기는 revert 커밋으로 한다.' },
  { gruppe: 'git', sprache: 'zh', topic: 'git:禁止强制推送', what_worked: '禁止对 main 分支强制推送。为了保留提交历史,撤销修改请使用 revert 提交。' },
  // 5 Docker Schichten-Cache
  { gruppe: 'docker', sprache: 'en', topic: 'docker:layer-cache', what_worked: 'In a docker build copy only the dependency manifests first and install, then copy the sources. This way the layer cache works and builds get faster.' },
  { gruppe: 'docker', sprache: 'ja', topic: 'docker:レイヤーキャッシュ', what_worked: 'Docker のビルドでは、先に依存関係のファイルだけをコピーしてインストールし、その後にソースをコピーする。こうするとレイヤーキャッシュが効いてビルドが速くなる。' },
  { gruppe: 'docker', sprache: 'ko', topic: 'docker:레이어-캐시', what_worked: '도커 빌드에서는 의존성 파일만 먼저 복사해서 설치하고 그다음에 소스를 복사한다. 그러면 레이어 캐시가 적용되어 빌드가 빨라진다.' },
  { gruppe: 'docker', sprache: 'zh', topic: 'docker:镜像层缓存', what_worked: 'Docker 构建时,先只复制依赖清单并安装依赖,再复制源代码。这样可以利用镜像层缓存,加快构建速度。' },
  // 6 CORS Vorabfrage
  { gruppe: 'cors', sprache: 'en', topic: 'cors:preflight-auth', what_worked: 'If the auth middleware runs before the OPTIONS request, the CORS preflight fails with 401. Handle OPTIONS before authentication.' },
  { gruppe: 'cors', sprache: 'ja', topic: 'cors:プリフライトと認証', what_worked: '認証ミドルウェアが OPTIONS リクエストより前に動くと、CORS のプリフライトが 401 で失敗する。OPTIONS を認証の前に処理する。' },
  { gruppe: 'cors', sprache: 'ko', topic: 'cors:프리플라이트-인증', what_worked: '인증 미들웨어가 OPTIONS 요청보다 먼저 실행되면 CORS 프리플라이트가 401로 실패한다. OPTIONS를 인증보다 앞에서 처리한다.' },
  { gruppe: 'cors', sprache: 'zh', topic: 'cors:预检请求与认证', what_worked: '认证中间件先于 OPTIONS 请求执行时,CORS 预检会返回 401 而失败。应在认证之前处理 OPTIONS 请求。' },
  // 7 Postgres Index ohne Sperre
  { gruppe: 'index', sprache: 'en', topic: 'postgres:index-concurrently', what_worked: 'Use CREATE INDEX CONCURRENTLY on a live table. A normal index build locks the writes.' },
  { gruppe: 'index', sprache: 'ja', topic: 'postgres:インデックス同時作成', what_worked: '稼働中のテーブルにインデックスを作るときは CREATE INDEX CONCURRENTLY を使う。通常の作成では書き込みがロックされてしまう。' },
  { gruppe: 'index', sprache: 'ko', topic: 'postgres:인덱스-동시-생성', what_worked: '운영 중인 테이블에 인덱스를 만들 때는 CREATE INDEX CONCURRENTLY를 사용한다. 일반 생성은 쓰기를 잠가 버린다.' },
  { gruppe: 'index', sprache: 'zh', topic: 'postgres:并发创建索引', what_worked: '在线上表中创建索引时使用 CREATE INDEX CONCURRENTLY,普通方式创建会锁住写入操作。' },
  // 8 Zertifikat erneuern
  { gruppe: 'zertifikat', sprache: 'en', topic: 'ssl:certificate-renewal', what_worked: "A Let's Encrypt certificate expires after 90 days. Check that the certbot renewal timer is running and reload nginx after the renewal." },
  { gruppe: 'zertifikat', sprache: 'ja', topic: 'ssl:証明書の更新', what_worked: "Let's Encrypt の証明書は 90 日で期限が切れる。certbot の自動更新タイマーが動いているか確認し、更新後に nginx をリロードする。" },
  { gruppe: 'zertifikat', sprache: 'ko', topic: 'ssl:인증서-갱신', what_worked: "Let's Encrypt 인증서는 90일 후에 만료된다. certbot 자동 갱신 타이머가 동작하는지 확인하고, 갱신 후에 nginx를 리로드한다." },
  { gruppe: 'zertifikat', sprache: 'zh', topic: 'ssl:证书续期', what_worked: "Let's Encrypt 证书 90 天后过期。要确认 certbot 的自动续期定时器在运行,续期之后重新加载 nginx。" },
];

/** Fragen in der Sprache der Lektion (Ziel: genau die Lektion derselben Sprache und Gruppe). */
export const FRAGEN: ProbeFrage[] = [
  { gruppe: 'migration', sprache: 'ja', frage: 'デプロイの前にマイグレーションを実行する必要はありますか' },
  { gruppe: 'migration', sprache: 'ko', frage: '배포하기 전에 마이그레이션을 먼저 실행해야 하나요' },
  { gruppe: 'migration', sprache: 'zh', frage: '发布到生产环境之前需要先运行数据库迁移吗' },
  { gruppe: 'nginx', sprache: 'ja', frage: 'nginxで504エラーが出るのですが、タイムアウトはどこで設定しますか' },
  { gruppe: 'nginx', sprache: 'ko', frage: 'nginx에서 504 오류가 나는데 타임아웃은 어디서 설정하나요' },
  { gruppe: 'nginx', sprache: 'zh', frage: 'nginx 报 504 错误,超时时间在哪里设置' },
  { gruppe: 'redis', sprache: 'ja', frage: 'Redisのメモリが増え続けて困っています' },
  { gruppe: 'redis', sprache: 'ko', frage: 'Redis 메모리 사용량이 계속 늘어나요' },
  { gruppe: 'redis', sprache: 'zh', frage: 'Redis 内存一直在增长怎么办' },
  { gruppe: 'git', sprache: 'ja', frage: 'mainに強制プッシュしてもいいですか' },
  { gruppe: 'git', sprache: 'ko', frage: 'main 브랜치에 강제 푸시해도 되나요' },
  { gruppe: 'git', sprache: 'zh', frage: '可以对 main 分支强制推送吗' },
  { gruppe: 'docker', sprache: 'ja', frage: 'Dockerのビルドが遅いのでキャッシュを効かせたい' },
  { gruppe: 'docker', sprache: 'ko', frage: '도커 빌드가 너무 느려서 캐시를 활용하고 싶어요' },
  { gruppe: 'docker', sprache: 'zh', frage: 'Docker 构建太慢了,怎么利用缓存' },
  { gruppe: 'cors', sprache: 'ja', frage: 'ブラウザで CORS のプリフライトが 401 になります' },
  { gruppe: 'cors', sprache: 'ko', frage: '브라우저에서 CORS 프리플라이트 요청이 401로 실패해요' },
  { gruppe: 'cors', sprache: 'zh', frage: '浏览器里 CORS 预检请求返回 401' },
  { gruppe: 'index', sprache: 'ja', frage: '本番のテーブルにインデックスを追加したい。書き込みを止めずにできますか' },
  { gruppe: 'index', sprache: 'ko', frage: '운영 중인 테이블에 쓰기를 막지 않고 인덱스를 추가하려면 어떻게 하나요' },
  { gruppe: 'index', sprache: 'zh', frage: '怎样在不阻塞写入的情况下给线上表添加索引' },
  { gruppe: 'zertifikat', sprache: 'ja', frage: 'SSL証明書の期限が切れそうです。自動更新はどうなっていますか' },
  { gruppe: 'zertifikat', sprache: 'ko', frage: 'SSL 인증서가 곧 만료되는데 자동 갱신은 어떻게 되나요' },
  { gruppe: 'zertifikat', sprache: 'zh', frage: 'SSL 证书快过期了,自动续期是怎么做的' },
];

/** Englische Fragen (Ziel: die Lektion der Gruppe in IRGENDEINER CJK-Sprache). */
export const FRAGEN_EN: ProbeFrage[] = [
  { gruppe: 'migration', sprache: 'en', frage: 'do I have to run the database migrations before deploying to production' },
  { gruppe: 'nginx', sprache: 'en', frage: 'nginx returns a 504 error, where do I set the timeout' },
  { gruppe: 'redis', sprache: 'en', frage: 'redis memory keeps growing without limit' },
  { gruppe: 'git', sprache: 'en', frage: 'is it okay to force push to the main branch' },
  { gruppe: 'docker', sprache: 'en', frage: 'docker build is slow, how do I use the layer cache' },
  { gruppe: 'cors', sprache: 'en', frage: 'CORS preflight request fails with 401 behind the auth middleware' },
  { gruppe: 'index', sprache: 'en', frage: 'add an index to a live table without blocking writes' },
  { gruppe: 'zertifikat', sprache: 'en', frage: 'the ssl certificate is about to expire, how does the automatic renewal work' },
];

/** Fragen, zu denen es keine Lektion gibt. Der Hook soll nichts einblenden. */
export const FREMD: string[] = [
  '猫の餌は何を選べばいいですか', '今日の東京の天気を教えてください', 'おいしいカレーの作り方', 'ピアノの練習方法',
  '고양이 사료는 어떤 것이 좋나요', '오늘 서울 날씨가 어때요', '김치찌개 맛있게 끓이는 방법', '피아노 연습 방법',
  '猫粮应该怎么选择', '今天北京的天气怎么样', '红烧肉怎么做才好吃', '钢琴怎么练习',
];
