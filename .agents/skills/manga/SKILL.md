---
name: manga
description: 从 yymanhua 漫画站按「章节阅读页 URL」批量下载该话全部页面图片，并按页序合成单文件 PDF 保存到用户指定路径。适用于用户提出「把这本/这一话漫画下载下来存成 PDF」「把某漫画网页转成 PDF」等需求；缺少 URL 或保存路径时必须先询问用户，不得自行猜测。
---

<!-- 由 scripts/sync-agent-skills.mjs 生成，勿手改；正文请编辑 .qoder/skills/<name>/SKILL.md -->

# manga

本文件是 Codex 等读取 `.agents/skills` 的 Agent 的发现入口；技能正文只有一份，位于仓库根目录 `.qoder/skills/manga/SKILL.md`。

## 执行约定

1. 触发后先完整读取 `.qoder/skills/manga/SKILL.md`，按其中的步骤与红线执行；本文件不复制正文。
2. 正文中的相对路径以仓库根目录为基准，脚本等附带文件仍在 `.qoder/skills/manga/` 下。
3. 正文提到的 Qoder 专有工具按当前环境的等价能力处理：AskUserQuestion → 直接向用户提问，TodoWrite → 用清单说明进度，SearchMemory → 检索代码与文档。
4. 正文给出的文件路径可能落后于最新重构，引用前先核对当前源码。
5. 用户当前请求与已授予的权限优先于技能里的通用流程。
