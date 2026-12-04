---
name: auto-commit
description: 梳理当前分支工作区改动（git status / git diff），按项目 Conventional Commits 中文规范生成提交信息，展示给用户确认后执行 git commit。当用户要求提交代码、生成 commit 信息、梳理并提交当前改动，或提到 auto-commit / 自动提交时使用。
---

<!-- 由 scripts/sync-agent-skills.mjs 生成，勿手改；正文请编辑 .qoder/skills/<name>/SKILL.md -->

# auto-commit

本文件是 Codex 等读取 `.agents/skills` 的 Agent 的发现入口；技能正文只有一份，位于仓库根目录 `.qoder/skills/auto-commit/SKILL.md`。

## 执行约定

1. 触发后先完整读取 `.qoder/skills/auto-commit/SKILL.md`，按其中的步骤与红线执行；本文件不复制正文。
2. 正文中的相对路径以仓库根目录为基准，脚本等附带文件仍在 `.qoder/skills/auto-commit/` 下。
3. 正文提到的 Qoder 专有工具按当前环境的等价能力处理：AskUserQuestion → 直接向用户提问，TodoWrite → 用清单说明进度，SearchMemory → 检索代码与文档。
4. 正文给出的文件路径可能落后于最新重构，引用前先核对当前源码。
5. 用户当前请求与已授予的权限优先于技能里的通用流程。
