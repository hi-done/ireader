---
name: ireader-code-conventions
description: IReader 项目编码规范：Result<T> 错误处理与 IPC 契约、中文注释风格、命名与文件组织、Pinia store 与服务层写法、Vitest 测试要求及关键工程红线。当在 IReader 中编写或修改代码、评审代码，或需要与现有代码风格保持一致时使用。
---

<!-- 由 scripts/sync-agent-skills.mjs 生成，勿手改；正文请编辑 .qoder/skills/<name>/SKILL.md -->

# ireader-code-conventions

本文件是 Codex 等读取 `.agents/skills` 的 Agent 的发现入口；技能正文只有一份，位于仓库根目录 `.qoder/skills/ireader-code-conventions/SKILL.md`。

## 执行约定

1. 触发后先完整读取 `.qoder/skills/ireader-code-conventions/SKILL.md`，按其中的步骤与红线执行；本文件不复制正文。
2. 正文中的相对路径以仓库根目录为基准，脚本等附带文件仍在 `.qoder/skills/ireader-code-conventions/` 下。
3. 正文提到的 Qoder 专有工具按当前环境的等价能力处理：AskUserQuestion → 直接向用户提问，TodoWrite → 用清单说明进度，SearchMemory → 检索代码与文档。
4. 正文给出的文件路径可能落后于最新重构，引用前先核对当前源码。
5. 用户当前请求与已授予的权限优先于技能里的通用流程。
