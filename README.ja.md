<p align="center"><a href="https://cachly.dev"><img src="https://cachly.dev/brand/cachly-dev.png" alt="cachly.dev" width="380"></a></p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a> · <a href="README.zh-CN.md">简体中文</a></p>

# cachly: 一度説明すれば、すべてのAIが覚える（MCPサーバー）

> **一度説明すれば、どのAIも知っています。**
>
> cachly はプロジェクトのルール、決定事項、直したバグを保存し、あらゆるAIツールがそれを読みます。
> 個人でも、チームでも、会社全体でも使えます。ClaudeやChatGPTが覚えるのはあなたの好みです。
> cachly が覚えるのは、プロジェクトが学んだことです。

**OmniMemEval: LoCoMo 90.71%、LongMemEval 89.60%、BEAM 100K 73.04%**（自己実行、OmniMemEval コミット a886417、2026-12-21 時点）：
[LoCoMo](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/locomo.md#reproduced-results)、[LongMemEval](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/longmemeval.md#reproduced-results)、[BEAM](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/beam.md#reproduced-results)。
このベンチマークは独自の回答モデルと判定モデルを使い、どのエントリーでも同じ条件です。
標準設定では、生成AIモデルがあなたのレッスンを読んだり書き換えたりすることはありません。
EU 内の小さなランキングモデルが、点数を付けるだけです。

**日本語で使えます。** 日本語、韓国語、中国語、英語、ドイツ語のレッスンと質問は、互いに見つかります。
明示的な検索でも、プロンプトに合うレッスンを自動で添えるフックでも同じです。詳しくは下の「多言語検索」をご覧ください。

[![npm version](https://img.shields.io/npm/v/@cachly-dev/mcp-server?color=violet&logo=npm)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![npm downloads](https://img.shields.io/npm/dw/@cachly-dev/mcp-server)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-yellow)](./LICENSE)
[![Hosted in the EU](https://img.shields.io/badge/hosted_in-the_EU-003399)](https://cachly.dev/docs/eu-hosted-mcp-memory-server)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-cachly-dev-cachly-mcp-ba49da9a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-cachly-dev-cachly-mcp-ba49da9a)


**対応ツール** Claude Code · Cursor · GitHub Copilot · OpenCode · Hermes Agent · Windsurf · Cline · Continue.dev · Zed ·
Codex CLI · Gemini CLI · Google Antigravity · Grok Build · JetBrains IDEs · Obsidian

## 30秒クイックスタート

**インストール不要:** <https://cachly.dev/roentgen> に公開 GitHub リポジトリを貼ると、チームが何度も直した不具合が見えます。

**Claude Code** は2行で完了し、次のセッションから Brain（レッスンの保管場所）が使えます。

```
/plugin marketplace add cachly-dev/cachly-mcp
/plugin install cachly-brain@cachly
```

cachly が初めてキーを必要としたとき、ブラウザが一度だけ開きます。GitHub、Google、メールのいずれかでサインインすると、
EU のサーバー上に Brain ができます。新しいアカウントは Free プランから始まります。
`claude mcp list` で確認できます。`plugin:cachly-brain:cachly … ✔ Connected` と表示されれば成功です。

**Cursor、OpenCode、Hermes Agent、Windsurf、VS Code、Cline、Continue.dev、Zed、Codex CLI、Gemini CLI、Google Antigravity、Grok Build** は、コマンド1つです。

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

`autopilot` はエディタを見つけ、MCP の設定と各エディタ用のルールファイルを書き、
コミットから学ぶ git フックを入れ、git の履歴から Brain を埋めます。
ブラウザでデバイスコードを使って一度サインインし、そのあとエディタを再起動してください。

**すでに Claude、Cursor、Copilot を使っている場合** は、AIに次の指示を貼ってください。

```
このプロジェクトに cachly をセットアップして。実行するコマンド: npx -y @cachly-dev/mcp-server@latest autopilot
ブラウザに表示されるサインインの手順に従い、そのあとエディタを再起動して。
```

**IDE から:** [VS Code 拡張機能](https://marketplace.visualstudio.com/items?itemName=cachly-dev.cachly-brain)は初回起動で Brain を作ります。
[JetBrains プラグイン](https://plugins.jetbrains.com/plugin/32059-cachly-brain)で、IntelliJ IDEA、PyCharm、GoLand、WebStorm、Rider でも使えます。

## Claude Code、Cursor、Codex 用プラグイン

このリポジトリには、npm パッケージと同じバージョン番号の3つのプラグイン定義があります。

- `.claude-plugin/`: Claude Code 用（セッション開始、各プロンプト、ターン終了のフック付き）
- `.cursor-plugin/`: Cursor 用
- `.codex-plugin/`: Codex 用

どのプラグインにも、cachly の MCP サーバーと、`skills/` にある8つの Agent Skills が入っています。
スキルにコードはなく、ネットワークにも接続しません。どの cachly ツールをどの順番で呼ぶかをAIに伝えるだけです。
ほかのエディタの自動フックは `autopilot` が書きます（上記参照）。

## 多言語検索: 日本語・韓国語・中国語・英語・ドイツ語

日本語、韓国語、中国語は、単語の間に空白がないか、語の末尾に助詞などの文法要素が付きます。
`本番環境デプロイ前にマイグレーションを実行` のようなプロンプトは、以前は単語リストが空になり、フックは何も表示しませんでした。
0.14.62 からは次のとおりです。

- **日本語と中国語:** 単語の区切りは Node に組み込まれた ICU 辞書（`Intl.Segmenter`）で判定します。追加の依存パッケージはありません。
  カタカナ語は分割されず（`マイグレーション` が `マイ` `グレー` `ション` にならない）、ローマ字表記が4文字以上になる語は、ローマ字（`maigureshon`）も検索に使います。
- **韓国語:** 空白で区切り、語末の助詞（`조사`）を切り落とします（`배포를` は `배포` として数えます）。
- **正規化:** 全角英数字と半角カタカナは NFKC で統一します。対象は CJK の文字を含むテキストだけです。
- **言語をまたぐ検索:** 英語の技術用語45語を、日本語（35語）、韓国語（40語）、中国語（40語）の対応語に結びつける表を持っています。
  `deploy` は `デプロイ`、`部署`、`배포` に一致し、逆方向も同じです。これは用語表であり、一般的な翻訳ではありません。
- **自動レッスン:** ターンの終わりに `修正しました`、`수정했습니다`、`已修复` のような報告を見つけて保存します。
  `解決できていません` や `不明` のような疑いの言葉があれば保存しません。
- **それ以外は変わりません:** CJK の文字を含まないテキストの動作は同じです。3,103問で、順位、根拠の数、表示するかどうかの判定は 0.14.61 と同一でした。

## 動作イメージ

月曜日、AIがバグを直し、効いた方法を残します（出力は短縮）。

```
learn_from_attempts(topic="deploy:migration-order", outcome="success",
  what_worked="デプロイ前に必ずマイグレーションを実行する: 順序を逆にすると本番で500エラーになる",
  file_paths=["deploy/release.sh"])

✅ Lesson stored: deploy:migration-order
```

3週間後、新しいセッション、別の人、同じ症状です。

```
smart_recall(query="本番デプロイ前にマイグレーション")

💡 deploy:migration-order · 👤 anna
   デプロイ前に必ずマイグレーションを実行する: 順序を逆にすると本番で500エラーになる
   ▸ deploy/release.sh
```

AIは解決策から始められます。フックがあれば、これは入力する前に済んでいます。合うレッスンがプロンプトに添えられます。

## 開発者とチームに選ばれる理由

- **AIが学んだことを忘れません。** レッスンはセッション、エディタ、モデルを超えて残ります。1つの Brain を Claude Code、Cursor、Copilot、Codex などで同時に使えます。
- **チームは同じことを二度学びません。** `invite teammate@example.com` で Brain を共有できます。どのレッスンにも、学んだ人の名前が付きます。
- **コンテキストを圧迫しません。** エディタに並ぶのは日常のツールだけです。残りは `cachly_tool` から1回の呼び出しで使えます。
- **キーはレッスンに入りません。** 保存の前に、トークン、パスワード、API キーは黒塗りされます。命令を紛れ込ませたように見えるレッスンは、印を付けてAIには見せません。
- **AIに見せずにシークレットを渡せます。** ポスト量子ブラインド Vault は、`.env` の変数1つ（`NAME=値`）を `X25519` と `ML-KEM-768` のハイブリッドで暗号化します（`HKDF-SHA-384` と `AES-256-GCM` を併用）。
  秘密鍵はあなたのマシンから出ません。受け取った平文は直接 `.env.local` に書かれ、AIが見るのは変数名、長さ、フィンガープリント、方式だけです。
  `agent_inbox` の `pq_init`、`pq_send_env`、`pq_receive_env` で使います。

## データとホスティング

- レッスンは、ニュルンベルク（ドイツ）の Hetzner にあるあなた専用のインスタンスに保存されます。検索結果の再ランキングとエンベディングはフランスで動きます。
  API の通信は米国企業の Cloudflare を経由します。すべてのデータの流れは
  [マシンの外に出るもの](https://cachly.dev/docs/eu-hosted-mcp-memory-server)に載っています。これはデータの流れの説明であり、認証ではありません。
- ソースコードが保存されるのは、`index_project` を自分で呼んだときだけで、保存先はあなた自身のインスタンスです。
- `npx -y @cachly-dev/mcp-server@latest export` で、すべてのレッスンを `lessons.md`（読む用）と `lessons.jsonl`（再利用用）に書き出せます。
- サーバーは Apache-2.0 のオープンソースです。

## 次に読むもの

| リンク | 内容 |
|--------|------|
| [README.md](./README.md) | 英語の完全なリファレンス: ツール、コマンド、環境変数 |
| [CHANGELOG.md](./CHANGELOG.md) | 各バージョンの変更点 |
| [cachly.dev/docs/mcp](https://cachly.dev/docs/mcp) | セットアップ、ツール、考え方 |
| [cachly.dev/pricing](https://cachly.dev/pricing) | プランと現在の上限 |
| [GitHub Issues](https://github.com/cachly-dev/cachly-mcp/issues) | 不具合と要望 |

---

**一度解決すれば、あとはAIが知っています。**

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```
