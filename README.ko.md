<p align="center"><a href="https://cachly.dev"><img src="https://cachly.dev/brand/cachly-dev.png" alt="cachly.dev" width="380"></a></p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong> · <a href="README.zh-CN.md">简体中文</a></p>

# cachly: 한 번만 설명하면 모든 AI가 기억합니다 (MCP 서버)

> **한 번만 설명하세요. 모든 AI가 압니다.**
>
> cachly는 프로젝트의 규칙, 결정, 고친 버그를 저장하고, 모든 AI 도구가 그것을 읽습니다.
> 개인, 팀, 회사 전체가 쓸 수 있습니다. Claude와 ChatGPT는 사용자의 취향을 기억합니다.
> cachly는 프로젝트가 배운 것을 기억합니다.

**OmniMemEval: LoCoMo 90.71%, LongMemEval 89.60%, BEAM 100K 73.04%** (자체 실행, OmniMemEval 커밋 a886417, 2026-12-21 기준):
[LoCoMo](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/locomo.md#reproduced-results), [LongMemEval](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/longmemeval.md#reproduced-results), [BEAM](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/beam.md#reproduced-results).
이 벤치마크는 자체 답변 모델과 판정 모델을 쓰며, 모든 항목에 같은 조건이 적용됩니다.
기본 설정에서는 생성형 AI 모델이 레슨을 읽거나 다시 쓰지 않습니다.
EU 안의 작은 랭킹 모델이 점수만 매깁니다.

**한국어로 쓸 수 있습니다.** 한국어, 일본어, 중국어, 영어, 독일어로 쓴 레슨과 질문은 서로 찾아냅니다.
직접 검색할 때도, 프롬프트에 맞는 레슨을 자동으로 붙여 주는 훅에서도 마찬가지입니다. 자세한 내용은 아래 "다국어 검색"을 보세요.

[![npm version](https://img.shields.io/npm/v/@cachly-dev/mcp-server?color=violet&logo=npm)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![npm downloads](https://img.shields.io/npm/dw/@cachly-dev/mcp-server)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-yellow)](./LICENSE)
[![Hosted in the EU](https://img.shields.io/badge/hosted_in-the_EU-003399)](https://cachly.dev/docs/eu-hosted-mcp-memory-server)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-cachly-dev-cachly-mcp-ba49da9a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-cachly-dev-cachly-mcp-ba49da9a)


**지원 도구** Claude Code · Cursor · GitHub Copilot · OpenCode · Hermes Agent · Windsurf · Cline · Continue.dev · Zed ·
Codex CLI · Gemini CLI · Google Antigravity · Grok Build · JetBrains IDEs · Obsidian

## 30초 빠른 시작

**설치 없이:** <https://cachly.dev/roentgen>에 공개 GitHub 저장소를 붙여 넣으면, 팀이 여러 번 고친 문제를 볼 수 있습니다.

**Claude Code**는 두 줄이면 끝나고, 다음 세션부터 Brain(레슨 저장소)을 씁니다.

```
/plugin marketplace add cachly-dev/cachly-mcp
/plugin install cachly-brain@cachly
```

cachly가 처음 키가 필요해지면 브라우저가 한 번 열립니다. GitHub, Google 또는 이메일로 로그인하면
EU 서버에 Brain이 만들어집니다. 새 계정은 Free 요금제로 시작합니다.
`claude mcp list`로 확인하세요. `plugin:cachly-brain:cachly … ✔ Connected`가 보이면 성공입니다.

**Cursor, OpenCode, Hermes Agent, Windsurf, VS Code, Cline, Continue.dev, Zed, Codex CLI, Gemini CLI, Google Antigravity, Grok Build**는 명령 하나입니다.

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

`autopilot`은 설치된 에디터를 찾아 MCP 설정과 에디터별 규칙 파일을 쓰고,
커밋에서 배우는 git 훅을 넣고, git 기록으로 Brain을 채웁니다.
브라우저에서 기기 코드로 한 번 로그인한 뒤 에디터를 다시 시작하세요.

**이미 Claude, Cursor, Copilot 안에 있다면** AI에게 다음 지시를 붙여 넣으세요.

```
이 프로젝트에 cachly를 설정해 줘. 실행할 명령: npx -y @cachly-dev/mcp-server@latest autopilot
브라우저 로그인 안내를 따르고, 끝나면 에디터를 다시 시작해 줘.
```

**IDE에서:** [VS Code 확장](https://marketplace.visualstudio.com/items?itemName=cachly-dev.cachly-brain)은 처음 실행할 때 Brain을 만듭니다.
[JetBrains 플러그인](https://plugins.jetbrains.com/plugin/32059-cachly-brain)으로 IntelliJ IDEA, PyCharm, GoLand, WebStorm, Rider에서도 씁니다.

## Claude Code, Cursor, Codex 플러그인

이 저장소에는 npm 패키지와 같은 버전 번호를 가진 플러그인 정의 세 개가 있습니다.

- `.claude-plugin/`: Claude Code용 (세션 시작, 매 프롬프트, 턴 종료 훅 포함)
- `.cursor-plugin/`: Cursor용
- `.codex-plugin/`: Codex용

각 플러그인에는 cachly MCP 서버와 `skills/`의 Agent Skills 8개가 들어 있습니다.
스킬은 코드를 포함하지 않고 네트워크에도 접속하지 않습니다. 어떤 cachly 도구를 어떤 순서로 부를지 AI에게 알려 줄 뿐입니다.
다른 에디터의 자동 훅은 `autopilot`이 씁니다(위 참고).

## 다국어 검색: 한국어, 일본어, 중국어, 영어, 독일어

한국어는 단어 끝에 조사가 붙고, 일본어와 중국어는 단어 사이에 공백이 없습니다.
`배포를 하기 전에 마이그레이션에서 오류가 났다` 같은 프롬프트는 예전에는 단어 목록이 비어, 훅이 아무것도 보여 주지 않았습니다.
0.14.62부터는 다음과 같이 동작합니다.

- **한국어:** 공백으로 단어를 나누고, 단어 끝의 조사를 떼어 냅니다. `배포를`은 `배포`로, `마이그레이션에서`는 `마이그레이션`으로 처리합니다.
  조사를 뗀 나머지는 최소 두 음절이 남게 합니다.
- **일본어와 중국어:** 단어 경계는 Node에 내장된 ICU 사전(`Intl.Segmenter`)에서 가져옵니다. 추가 의존성은 없습니다.
  가타카나 전문 용어는 쪼개지지 않고(`マイグレーション`이 `マイ` `グレー` `ション`이 되지 않음), 로마자 표기가 4자 이상이면 로마자도 검색에 씁니다.
- **정규화:** 전각 영문자와 반각 가타카나는 NFKC로 통일합니다. CJK 문자가 들어 있는 텍스트에만 적용합니다.
- **언어를 넘나드는 검색:** 영어 기술 용어 45개를 한국어(40개), 일본어(35개), 중국어(40개) 대응어와 이어 주는 표가 있습니다.
  `deploy`는 `배포`, `デプロイ`, `部署`와 일치하고 반대 방향도 마찬가지입니다. 일반 번역이 아니라 용어 표입니다. 영어와 한국어가 섞인 팀 검색도 이 표로 이어집니다.
- **자동 레슨:** 턴이 끝날 때 `수정했습니다`, `修正しました`, `已修复` 같은 보고를 인식해 저장합니다.
  `아직`, `不明`, `无法` 같은 확신이 없음을 나타내는 표현이 있으면 저장하지 않습니다.
- **나머지는 그대로입니다:** CJK 문자가 없는 텍스트의 동작은 달라지지 않습니다. 3,103개 질문에서 순위, 근거 수, 표시 여부 판정이 0.14.61과 같았습니다.

## 이런 모습입니다

월요일, AI가 버그를 고치고 효과가 있었던 방법을 남깁니다 (출력은 줄임).

```
learn_from_attempts(topic="deploy:migration-order", outcome="success",
  what_worked="배포 전에 마이그레이션을 먼저 실행한다: 순서가 바뀌면 운영 환경에서 500 오류가 난다",
  file_paths=["deploy/release.sh"])

✅ Lesson stored: deploy:migration-order
```

3주 뒤, 새 세션, 다른 사람, 같은 증상입니다.

```
smart_recall(query="운영 배포 전에 마이그레이션")

💡 deploy:migration-order · 👤 anna
   배포 전에 마이그레이션을 먼저 실행한다: 순서가 바뀌면 운영 환경에서 500 오류가 난다
   ▸ deploy/release.sh
```

AI는 해결책에서 출발합니다. 훅이 있으면 입력하기도 전에 이미 처리됩니다. 맞는 레슨이 프롬프트 옆에 놓입니다.

## 개발자와 팀이 cachly를 쓰는 이유

- **AI가 배운 것을 잊지 않습니다.** 레슨은 세션, 에디터, 모델을 넘어 남습니다. Brain 하나를 Claude Code, Cursor, Copilot, Codex 등이 동시에 씁니다.
- **팀은 같은 것을 두 번 배우지 않습니다.** `invite teammate@example.com`으로 Brain을 공유합니다. 모든 레슨에는 배운 사람의 이름이 붙습니다.
- **컨텍스트를 아낍니다.** 에디터에는 일상적인 도구만 나열됩니다. 나머지는 `cachly_tool`로 한 번 호출하면 됩니다.
- **키는 레슨에 들어가지 않습니다.** 저장 전에 토큰, 비밀번호, API 키는 가려집니다. 숨겨 넣은 지시처럼 보이는 레슨은 따로 표시되며 AI에게는 전달되지 않습니다.
- **AI에게 보이지 않게 시크릿을 전달합니다.** 양자 내성 블라인드 Vault는 `.env`의 변수 하나(`NAME=값`)를 `X25519`와 `ML-KEM-768` 하이브리드로 암호화합니다(`HKDF-SHA-384`, `AES-256-GCM` 함께 사용).
  개인 키는 내 컴퓨터를 떠나지 않습니다. 복호화한 값은 바로 `.env.local`에 기록되고, AI는 변수 이름, 길이, 지문, 알고리즘만 봅니다.
  `agent_inbox`의 `pq_init`, `pq_send_env`, `pq_receive_env`로 씁니다.

## 데이터와 호스팅

- 레슨은 독일 뉘른베르크의 Hetzner에 있는 내 전용 인스턴스에 저장됩니다. 검색 결과 재순위와 임베딩은 프랑스에서 실행됩니다.
  API 트래픽은 미국 기업인 Cloudflare를 거칩니다. 모든 데이터 흐름은
  [내 컴퓨터를 떠나는 것](https://cachly.dev/docs/eu-hosted-mcp-memory-server)에 나와 있습니다. 데이터 흐름을 설명하는 글이며 인증이 아닙니다.
- 소스 코드는 `index_project`를 직접 호출할 때만 저장되고, 저장 위치는 내 인스턴스뿐입니다.
- `npx -y @cachly-dev/mcp-server@latest export`로 모든 레슨을 `lessons.md`(읽기용)와 `lessons.jsonl`(재사용용)로 내보냅니다.
- 서버는 Apache-2.0 오픈 소스입니다.

## 더 읽을 곳

| 링크 | 내용 |
|------|------|
| [README.md](./README.md) | 영어 전체 레퍼런스: 도구, 명령, 환경 변수 |
| [CHANGELOG.md](./CHANGELOG.md) | 버전별 변경 사항 |
| [cachly.dev/docs/mcp](https://cachly.dev/docs/mcp) | 설정, 도구, 개념 |
| [cachly.dev/pricing](https://cachly.dev/pricing) | 요금제와 현재 한도 |
| [GitHub Issues](https://github.com/cachly-dev/cachly-mcp/issues) | 버그와 요청 |

---

**한 번 해결하면, 그다음부터는 AI가 압니다.**

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```
