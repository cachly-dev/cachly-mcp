<p align="center"><a href="https://cachly.dev"><img src="https://cachly.dev/brand/cachly-dev.png" alt="cachly.dev" width="380"></a></p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <strong>简体中文</strong></p>

# cachly：只需解释一次，所有 AI 都知道（MCP 服务器）

> **只需解释一次，所有 AI 都知道。**
>
> cachly 保存你项目的规则、决策和已修复的 bug，每一个 AI 工具都会读取它们。
> 个人、团队、整个公司都能用。Claude 和 ChatGPT 记住的是你的偏好，
> cachly 记住的是你的项目学到了什么。

**OmniMemEval：LoCoMo 90.71%，LongMemEval 89.60%，BEAM 100K 73.04%**（自行运行，OmniMemEval 提交 a886417，截至 2026-12-21）：
[LoCoMo](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/locomo.md#reproduced-results)、[LongMemEval](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/longmemeval.md#reproduced-results)、[BEAM](https://github.com/MemTensor/OmniMemEval/blob/main/docs/user_memory/benchmark_results/beam.md#reproduced-results)。
该基准使用自己的回答模型和评判模型，对每个条目都一样。
默认情况下，没有任何生成式 AI 模型会读取或改写你的经验条目，
只有欧盟境内的一个小型排序模型为它们打分。

**支持中文。** 用中文、英文、日文、韩文、德文写的经验和提问可以互相找到，
无论是主动检索，还是自动把匹配经验附加到提示词中的钩子（hook）。详见下面的“多语言检索”。

[![npm version](https://img.shields.io/npm/v/@cachly-dev/mcp-server?color=violet&logo=npm)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![npm downloads](https://img.shields.io/npm/dw/@cachly-dev/mcp-server)](https://www.npmjs.com/package/@cachly-dev/mcp-server)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-yellow)](./LICENSE)
[![Hosted in the EU](https://img.shields.io/badge/hosted_in-the_EU-003399)](https://cachly.dev/docs/eu-hosted-mcp-memory-server)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-cachly-dev-cachly-mcp-ba49da9a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-cachly-dev-cachly-mcp-ba49da9a)


**支持的工具：** Claude Code · Cursor · GitHub Copilot · OpenCode · Hermes Agent · Windsurf · Cline · Continue.dev · Zed ·
Codex CLI · Gemini CLI · Google Antigravity · Grok Build · JetBrains IDEs · Obsidian

## 30 秒快速开始

**无需安装：** 把公开的 GitHub 仓库地址贴到 <https://cachly.dev/roentgen>，就能看到你的团队反复修过的问题。

**Claude Code** 只要两行，下一次会话就有了 Brain（经验库）：

```
/plugin marketplace add cachly-dev/cachly-mcp
/plugin install cachly-brain@cachly
```

cachly 第一次需要密钥时，会打开一次浏览器：用 GitHub、Google 或邮箱登录，
你的 Brain 就建在欧盟的服务器上。新账号从 Free 套餐开始。
用 `claude mcp list` 检查：应当看到 `plugin:cachly-brain:cachly … ✔ Connected`。

**Cursor、OpenCode、Hermes Agent、Windsurf、VS Code、Cline、Continue.dev、Zed、Codex CLI、Gemini CLI、Google Antigravity、Grok Build** 只需一条命令：

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```

`autopilot` 会找到你的编辑器，写入 MCP 配置和每个编辑器的规则文件，
装上一个从提交中学习的 git 钩子，并用 git 历史填充你的 Brain。
你在浏览器里用设备码登录一次，然后重启编辑器。

**已经在 Claude、Cursor 或 Copilot 里了？** 把下面这段话发给你的 AI：

```
请为这个项目设置 cachly。运行：npx -y @cachly-dev/mcp-server@latest autopilot
按浏览器里的登录提示操作，完成后重启编辑器。
```

**在 IDE 里：** [VS Code 扩展](https://marketplace.visualstudio.com/items?itemName=cachly-dev.cachly-brain)首次启动时会创建你的 Brain。
[JetBrains 插件](https://plugins.jetbrains.com/plugin/32059-cachly-brain)可在 IntelliJ IDEA、PyCharm、GoLand、WebStorm 和 Rider 中使用。

## Claude Code、Cursor、Codex 插件

本仓库包含三份插件清单，版本号与 npm 包一致：

- `.claude-plugin/`：给 Claude Code（带有会话开始、提交提示词、回合结束三个钩子）
- `.cursor-plugin/`：给 Cursor
- `.codex-plugin/`：给 Codex

每个插件都带有 cachly MCP 服务器和 `skills/` 里的 8 个 Agent Skills。
技能不含代码，也不会自己联网，只是告诉 AI 按什么顺序调用哪些 cachly 工具。
其他编辑器的自动钩子由 `autopilot` 写入（见上文）。

## 多语言检索：中文、英文、日文、韩文、德文

中文和日文的词与词之间没有空格，韩文的名词后面会黏着助词。
像 `部署前先运行数据库迁移` 这样的提示词，过去得到的词表是空的，钩子什么也不显示。
从 0.14.62 起：

- **中文和日文：** 词边界来自 Node 内置的 ICU 词典（`Intl.Segmenter`），没有新增依赖。
  相邻的汉字片段如果合起来是术语表里的词，会重新合并（`数据` `库` 合成 `数据库`）。
  日文片假名术语保持完整（`マイグレーション` 不会被拆成 `マイ` `グレー` `ション`），罗马字达到 4 个字符时，还会同时按罗马字检索。
- **韩文：** 按空格分词，并去掉词后的助词（`조사`）：`배포를` 按 `배포` 计算。
- **规范化：** 全角字母和半角片假名用 NFKC 统一，只对含有 CJK 文字的文本生效。
- **跨语言检索：** 一张对照表把 45 个英文技术术语与中文（40 个）、日文（35 个）、韩文（40 个）的对应词连起来。
  `deploy` 能匹配 `部署`、`デプロイ` 和 `배포`，反过来也一样；`migration` 对应 `迁移`、`マイグレーション` 和 `마이그레이션`。这是术语表，不是通用翻译。
- **自动记录经验：** 回合结束时，cachly 能识别 `已修复`、`修正しました`、`수정했습니다` 这类报告并保存；
  出现 `无法`、`不明`、`아직` 这类存疑的词则不保存。
- **其余不变：** 不含 CJK 文字的文本，行为完全相同。在 3,103 个问题上，排序、依据数量和是否显示的判定与 0.14.61 一致。

## 效果是什么样

周一，你的 AI 修好一个 bug，并记下有效的做法（输出已缩短）：

```
learn_from_attempts(topic="deploy:migration-order", outcome="success",
  what_worked="部署前必须先运行数据库迁移：顺序反了，生产环境会报 500 错误",
  file_paths=["deploy/release.sh"])

✅ Lesson stored: deploy:migration-order
```

三周后，新会话，另一个人，同样的症状：

```
smart_recall(query="部署前先运行数据库迁移")

💡 deploy:migration-order · 👤 anna
   部署前必须先运行数据库迁移：顺序反了，生产环境会报 500 错误
   ▸ deploy/release.sh
```

你的 AI 从答案开始工作。有了钩子，这发生在你输入之前：匹配的经验会被附加到提示词中。

## 开发者和团队为什么用它

- **你的 AI 不会忘记学到的东西。** 经验会比会话、编辑器和模型活得更久。一个 Brain 同时服务 Claude Code、Cursor、Copilot、Codex 等。
- **团队每件事只学一次。** `invite teammate@example.com` 即可共享你的 Brain。每条经验都带有学到它的人的名字。
- **占用的上下文很小。** 编辑器里只列出日常工具，其余工具通过 `cachly_tool` 调用一次即可。
- **密钥不会进入经验。** 保存之前，令牌、密码和 API 密钥会被脱敏。疑似提示词注入的经验会被标记，不会展示给你的 AI。
- **共享机密，AI 却看不到。** 后量子盲保险库（Blind Vault）用 `X25519` 加 `ML-KEM-768` 混合协商密钥，经 `HKDF-SHA-384` 派生后，用 `AES-256-GCM` 逐个加密 `.env` 中的变量值。
  私钥不会离开你的电脑；收到的明文直接写入 `.env.local`，AI 只能看到变量名、字节数、指纹和算法。
  通过 `agent_inbox` 的 `pq_init`、`pq_send_env`、`pq_receive_env` 使用。

## 数据与托管

- 你的经验保存在德国纽伦堡 Hetzner 上属于你自己的实例中；检索结果的重排序和向量嵌入在法国运行。
  API 流量经过美国公司 Cloudflare。每一条数据流向都列在
  [哪些内容会离开你的电脑](https://cachly.dev/docs/eu-hosted-mcp-memory-server)里。这是对数据流向的说明，不是认证。
- 只有当你自己调用 `index_project` 时才会保存源代码，而且只存到你自己的实例。
- `npx -y @cachly-dev/mcp-server@latest export` 会把全部经验导出为 `lessons.md`（便于阅读）和 `lessons.jsonl`（便于复用）。
- 服务器是 Apache-2.0 开源项目。

## 延伸阅读

| 链接 | 内容 |
|------|------|
| [README.md](./README.md) | 完整的英文参考：工具、命令、环境变量 |
| [CHANGELOG.md](./CHANGELOG.md) | 每个版本的变更 |
| [cachly.dev/docs/mcp](https://cachly.dev/docs/mcp) | 设置、工具和概念 |
| [cachly.dev/pricing](https://cachly.dev/pricing) | 套餐和当前额度 |
| [GitHub Issues](https://github.com/cachly-dev/cachly-mcp/issues) | 问题反馈和功能建议 |

---

**解决一次，从此你的 AI 就知道。**

```bash
npx -y @cachly-dev/mcp-server@latest autopilot
```
