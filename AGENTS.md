# IReader Agent 指南

离线本地漫画 / 电子书阅读器（Electron 42 + Vue 3 + TypeScript + better-sqlite3）。本文件是 Codex 等读取 `AGENTS.md` 的 Agent 的常驻说明；Qoder 仍使用 `.qoder/skills`，两端共用同一份技能正文。

## 常用命令

| 目的 | 命令 |
|---|---|
| 开发（Electron + 渲染层） | `npm run dev` |
| 类型检查 | `npm run typecheck` |
| 单元测试（Vitest） | `npm test` |
| 打包（含 electron-builder） | `npm run build` |
| 主进程数据库脚本调试 | `npx electron <脚本>` 且带 `ELECTRON_RUN_AS_NODE=1`（PowerShell：`$env:ELECTRON_RUN_AS_NODE=1; npx electron <脚本>`）。better-sqlite3 按 Electron ABI 编译，直接用 `node` 会报 ABI 错误 |

提交前至少执行 `npm run typecheck` 与 `npm test`；触碰运行时的改动再用 `npm run dev` 冒烟。

## 项目技能

- 正文真源：`.qoder/skills/<name>/SKILL.md`（Qoder 原生目录，唯一需要编辑的地方）。
- Codex 入口：`.agents/skills/<name>/SKILL.md`（薄入口，由 `npm run skills:sync` 生成，不要手改）。

| 技能 | 何时使用 |
|---|---|
| `ireader-architecture` | 定位模块、理解 IPC / SQLite / `ireader://` 协议与阅读器数据流、判断新代码归属 |
| `ireader-code-conventions` | 编写、修改、评审代码前对齐 `Result<T>` 契约、命名、注释与测试要求 |
| `ireader-dev-tasks` | 实际开发：新增 IPC 通道、数据库迁移、设置项、渲染层功能、阅读器行为，以及收尾验证 |
| `auto-plan` | 用户要功能方案 / 设计文档：调研后成稿 `specs/`，未经确认不改源码 |
| `auto-commit` | 用户要求提交：梳理改动、按 Conventional Commits 中文规范拟信息，确认后提交 |
| `manga` | 把漫画章节页下载并合成为 PDF（必须由用户给出章节 URL 与保存路径） |
| `pet-create` | 创建或调整 IReader 界面中的互动宠物，涵盖选稿、动作图集、交互接入与实机验收 |

命中技能时先读入口（或直接读正文）再动手；技能里的流程要求与用户当前指令冲突时，以用户指令为准。

## 工程约束（细节见 `ireader-code-conventions`）

- 界面文案、代码注释、提交信息一律中文；提交格式 `<type>(<scope>): <中文简述>`。
- 主进程 IPC 返回 `Result<T>`；业务错误抛 `{ code, message }` 对象，由注册层统一转换。
- 渲染层不直接访问 `window.ireader`，统一经 IPC 封装层；不绕过 preload 读写文件。
- 数据库迁移只在 `MIGRATIONS` 末尾追加，禁止改动已发布迁移项。
- 应用默认离线，新增网络依赖或第三方库前先征询用户。

## 目录速览

- `electron/`：主进程入口、preload、`ipc/` 注册、`db/`（迁移与 repo）、`services/`（导入、封面、协议、AI 等）
- `shared/`：双端共用的类型与 IPC 契约
- `src/app/`：应用外壳、路由、全局样式与主题
- `src/features/`：按域组织的页面、组件、store 与服务（`ai`、`library`、`reader`、`reading-stats`、`settings`）
- `src/shared/`：渲染层公共层（`i18n`、`ipc`、`platform`、`ui`）
- `specs/`：设计方案，命名 `YYYYMMDD-功能名设计方案.md`
- `project-study/`：项目学习笔记

## 技能维护

修改 `.qoder/skills/**` 后执行 `npm run skills:sync` 刷新 Codex 入口；`npm run skills:check` 校验入口与真源一致（可直接放进 CI）。脚本为 `scripts/sync-agent-skills.mjs`。
