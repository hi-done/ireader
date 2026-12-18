// 不修改正在运行的应用。先在同一卷暂存完整副本，助手确认接管后才允许退出。
import { app, dialog, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { copyFile, link, open, rmdir, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { verifyImage, type Candidate } from './download'
import { assertValid, isNewer, isVersion } from './plan'
import { warn } from '../logger'

declare const __DB_SOURCE_HASH__: string
const run = promisify(execFile)
const bundle = resolve(process.execPath, '../../..')
const parent = dirname(bundle)
const journalName = 'active-install.json'

export function cacheRoot() {
  return join(app.getPath('userData'), 'mac-updates', process.arch)
}

function allowed() {
  return bundle === '/Applications/IReader.app' || bundle === join(homedir(), 'Applications/IReader.app')
}

async function quarantine(file: string) {
  // 保留系统已有隔离标记，也为自行重组的文件补上下载来源。
  const { stdout } = await run('/usr/bin/xattr', [file])
  if (!stdout.split('\n').includes('com.apple.quarantine')) {
    const time = Math.floor(Date.now() / 1000).toString(16)
    await run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0083;${time};IReader;`, file])
  }
}

async function stageImage(candidate: Candidate, stage: string) {
  const mount = await mkdtemp(join(cacheRoot(), 'volume-'))
  const next = join(stage, 'IReader.app')
  let mounted = false
  try {
    await run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, candidate.file])
    mounted = true
    const source = join(mount, 'IReader.app')
    assertValid((await lstat(source)).isDirectory() && (await readdir(mount)).filter(n => n.endsWith('.app')).length === 1)
    await run('/usr/bin/ditto', [source, next])
  } finally {
    if (mounted) await run('/usr/bin/hdiutil', ['detach', mount])
    // 禁止递归删除挂载点。
    await rmdir(mount)
  }
  await quarantine(next)
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next])
  // 发布脚本只允许单架构包，直接核对 64 位 Mach-O 文件头，终端用户无需安装开发工具。
  const executable = await open(join(next, 'Contents/MacOS/IReader'), 'r')
  try {
    const header = Buffer.alloc(8)
    await executable.read(header)
    assertValid(header.readUInt32LE(0) === 0xfeedfacf &&
      header.readUInt32LE(4) === (process.arch === 'arm64' ? 0x0100000c : 0x01000007))
  } finally { await executable.close() }
}

async function handOff(stage: string, candidate: Candidate, journal: string) {
  const helper = join(stage, 'ireader-update')
  await copyFile(join(process.resourcesPath, 'ireader-update'), helper)
  const child = spawn(helper, [String(process.pid), bundle, candidate.file, candidate.manifest.version, journal],
    { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise<void>((accept, reject) => {
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error('等待安装助手超时'))
    }, 15000)
    child.once('error', reject)
    child.once('close', () => {
      clearTimeout(timeout)
      reject(new Error('安装助手未就绪'))
    })
    child.stdout.once('data', data => {
      clearTimeout(timeout)
      if (data.toString().trim() === 'READY') accept()
      else reject(new Error('安装助手响应异常'))
    })
  })
  child.stdout.destroy()
  child.unref()
}

export async function installMac(candidate: Candidate) {
  await verifyImage(candidate)
  const root = cacheRoot()
  const journal = join(root, journalName)
  const version = candidate.manifest.version
  let stage: string | undefined
  let owned = false
  try {
    await quarantine(candidate.file)
    if (!allowed() || await realpath(bundle) !== bundle || candidate.manifest.database !== __DB_SOURCE_HASH__) {
      throw new Error('安装位置或数据库版本需要手动更新')
    }
    stage = await mkdtemp(join(parent, '.ireader-update-'))
    const record = join(root, basename(stage) + '.json')
    await writeFile(record, JSON.stringify({ stage, version, bundle, previous: app.getVersion() }), { flag: 'wx', mode: 0o600 })
    try {
      // 硬链接原子发布完整记录，已有安装事务时拒绝覆盖。
      await link(record, journal)
      owned = true
    } finally { await rm(record, { force: true }) }
    await stageImage(candidate, stage)
    await handOff(stage, candidate, journal)
  } catch (error) {
    warn(`[更新] 改为手动安装：${String(error)}`)
    if (owned) await rm(journal, { force: true }).catch(() => undefined)
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => undefined)
    const { response } = await dialog.showMessageBox({
      type: 'info', buttons: ['打开安装包', '稍后'], cancelId: 1,
      message: '请手动完成更新', detail: '当前环境无法自动替换应用。请退出 IReader，将安装包中的 IReader 拖入「应用程序」并替换旧版。',
    })
    if (response === 0) {
      await verifyImage(candidate)
      if (await shell.openPath(candidate.file)) shell.showItemInFolder(candidate.file)
    }
    return
  }
  app.quit()
}

/** 仅主窗口成功加载后确认。断电重启时按实际运行版本收回遗留事务。 */
export async function confirmMacStart() {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  const root = cacheRoot()
  const current = app.getVersion()
  const journal = join(root, journalName)
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (allowed()) {
    const raw = await readFile(journal, 'utf8').catch(() => null)
    if (raw) {
      const tx = JSON.parse(raw)
      assertValid(tx.bundle === bundle && dirname(tx.stage) === parent &&
        /^\.ireader-update-[a-zA-Z0-9]{6}$/.test(tx.stage.slice(parent.length + 1)) &&
        isVersion(tx.version) && isNewer(tx.version, tx.previous))
      if (current === tx.version || current === tx.previous) {
        const entry = await lstat(journal)
        if (current === tx.version && await realpath(tx.stage).catch(() => null) === tx.stage) {
          await writeFile(join(tx.stage, 'started'), current, { flag: 'wx' }).catch(() => undefined)
        }
        // 正常路径由助手立即清理。断电遗留的事务只在后续启动时回收。
        if (Date.now() - entry.mtimeMs > 120000) {
          await rm(tx.stage, { recursive: true, force: true })
          await rm(journal, { force: true })
        }
      }
    }
  }
  for (const name of await readdir(root)) {
    if (isNewer(current, name)) await rm(join(root, name), { recursive: true, force: true })
  }
}
