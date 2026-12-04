---
name: auto-plan
description: 为 IReader 生成功能方案设计文档并等待用户确认：调研现有代码链路与受影响面、交互确认关键取舍、按项目模板成稿 specs/<功能名>设计方案.md（含需求拆解与验收、非目标、总体设计、数据模型、IPC 契约、测试计划、里程碑、风险取舍）。当用户提出新功能需求、要求撰写设计方案/设计文档/技术方案，或提到 auto-plan 时使用。
---

<!-- 由 scripts/sync-agent-skills.mjs 生成，勿手改；正文请编辑 .qoder/skills/<name>/SKILL.md -->

# auto-plan

本文件是 Codex 等读取 `.agents/skills` 的 Agent 的发现入口；技能正文只有一份，位于仓库根目录 `.qoder/skills/auto-plan/SKILL.md`。

## 执行约定

1. 触发后先完整读取 `.qoder/skills/auto-plan/SKILL.md`，按其中的步骤与红线执行；本文件不复制正文。
2. 正文中的相对路径以仓库根目录为基准，脚本等附带文件仍在 `.qoder/skills/auto-plan/` 下。
3. 正文提到的 Qoder 专有工具按当前环境的等价能力处理：AskUserQuestion → 直接向用户提问，TodoWrite → 用清单说明进度，SearchMemory → 检索代码与文档。
4. 正文给出的文件路径可能落后于最新重构，引用前先核对当前源码。
5. 用户当前请求与已授予的权限优先于技能里的通用流程。
