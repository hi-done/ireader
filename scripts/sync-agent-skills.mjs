// 把 .qoder/skills 的技能镜像成 Codex 可自动发现的 .agents/skills/<name>/SKILL.md 入口。
// 单一真源是 .qoder/skills/<name>/SKILL.md：本脚本只生成指向正文的薄入口，避免两处内容各自漂移。
// 用法：node scripts/sync-agent-skills.mjs [--check]；--check 只校验不写文件，供 CI 或提交前检查。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_REL = '.qoder/skills';
const TARGET_REL = '.agents/skills';
const GENERATED_MARK = `<!-- 由 scripts/sync-agent-skills.mjs 生成，勿手改；正文请编辑 ${SOURCE_REL}/<name>/SKILL.md -->`;
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const checkOnly = process.argv.includes('--check');
const errors = [];
const warnings = [];
let written = 0;

// 解析 SKILL.md 的 YAML frontmatter（只取 name / description 这类单行标量）
function parseFrontmatter(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return null;
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (close < 0) return null;

  const meta = {};
  for (const line of lines.slice(1, close)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    meta[match[1]] = unquoteScalar(match[2].trim());
  }
  return meta;
}

function unquoteScalar(value) {
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

// 输出 YAML 标量：含冒号空格、井号、引号等会破坏解析的字符时改用双引号
function toYamlScalar(value) {
  const needsQuote = value === '' || /: |\s#|^[-?:,[\]{}#&*!|>'"%@`]/.test(value) || /[:#]$/.test(value);
  return needsQuote ? JSON.stringify(value) : value;
}

// 列出含 SKILL.md 的技能目录（忽略 .probe 这类零散文件与非目录项）
function listSkillDirs(baseDir) {
  if (!existsSync(baseDir)) return [];
  return readdirSync(baseDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(baseDir, name, 'SKILL.md')))
    .sort();
}

function renderWrapper({ name, description, dir }) {
  return [
    '---',
    `name: ${name}`,
    `description: ${toYamlScalar(description)}`,
    '---',
    '',
    GENERATED_MARK,
    '',
    `# ${name}`,
    '',
    `本文件是 Codex 等读取 \`.agents/skills\` 的 Agent 的发现入口；技能正文只有一份，位于仓库根目录 \`${SOURCE_REL}/${dir}/SKILL.md\`。`,
    '',
    '## 执行约定',
    '',
    `1. 触发后先完整读取 \`${SOURCE_REL}/${dir}/SKILL.md\`，按其中的步骤与红线执行；本文件不复制正文。`,
    `2. 正文中的相对路径以仓库根目录为基准，脚本等附带文件仍在 \`${SOURCE_REL}/${dir}/\` 下。`,
    '3. 正文提到的 Qoder 专有工具按当前环境的等价能力处理：AskUserQuestion → 直接向用户提问，TodoWrite → 用清单说明进度，SearchMemory → 检索代码与文档。',
    '4. 正文给出的文件路径可能落后于最新重构，引用前先核对当前源码。',
    '5. 用户当前请求与已授予的权限优先于技能里的通用流程。',
    '',
  ].join('\n');
}

const sourceDir = join(repoRoot, SOURCE_REL);
const targetDir = join(repoRoot, TARGET_REL);
const sourceNames = listSkillDirs(sourceDir);

if (sourceNames.length === 0) {
  console.error(`未在 ${SOURCE_REL} 下找到任何含 SKILL.md 的技能目录`);
  process.exit(1);
}

for (const dir of sourceNames) {
  const sourceFile = join(sourceDir, dir, 'SKILL.md');
  const meta = parseFrontmatter(readFileSync(sourceFile, 'utf8'));
  if (!meta?.name || !meta?.description) {
    errors.push(`${SOURCE_REL}/${dir}/SKILL.md 缺少 name 或 description`);
    continue;
  }
  if (meta.name !== dir) {
    errors.push(`${SOURCE_REL}/${dir}/SKILL.md 的 name「${meta.name}」与目录名不一致`);
  }
  if (!NAME_PATTERN.test(meta.name)) {
    errors.push(`${SOURCE_REL}/${dir}/SKILL.md 的 name 只允许小写字母、数字与连字符`);
  }

  const wrapper = renderWrapper({ name: meta.name, description: meta.description, dir });
  const wrapperFile = join(targetDir, dir, 'SKILL.md');
  const current = existsSync(wrapperFile) ? readFileSync(wrapperFile, 'utf8') : null;

  if (current === wrapper) continue;
  if (checkOnly) {
    errors.push(`${TARGET_REL}/${dir}/SKILL.md 与 ${SOURCE_REL}/${dir}/SKILL.md 不一致，运行 npm run skills:sync`);
    continue;
  }
  mkdirSync(join(targetDir, dir), { recursive: true });
  writeFileSync(wrapperFile, wrapper, 'utf8');
  written += 1;
}

// 源技能已删除时清理脚本自己生成的入口；手写入口只告警不删除
for (const dir of listSkillDirs(targetDir)) {
  if (sourceNames.includes(dir)) continue;
  const wrapperFile = join(targetDir, dir, 'SKILL.md');
  const content = readFileSync(wrapperFile, 'utf8');
  if (!content.includes(GENERATED_MARK)) {
    warnings.push(`${TARGET_REL}/${dir}/SKILL.md 没有对应源技能，且不是本脚本生成，请人工确认`);
    continue;
  }
  if (checkOnly) {
    errors.push(`${TARGET_REL}/${dir}/SKILL.md 没有对应源技能，运行 npm run skills:sync 清理`);
    continue;
  }
  rmSync(join(targetDir, dir), { recursive: true, force: true });
  written += 1;
}

for (const warning of warnings) console.warn(`警告：${warning}`);

if (errors.length > 0) {
  for (const error of errors) console.error(`错误：${error}`);
  console.error(`技能入口校验失败（${errors.length} 项）`);
  process.exit(1);
}

if (checkOnly) {
  console.log(`${sourceNames.length} 个技能入口与 ${SOURCE_REL} 一致（${TARGET_REL}）`);
} else {
  console.log(`同步完成：${sourceNames.length} 个技能，写入或清理 ${written} 个文件（${TARGET_REL}）`);
}
