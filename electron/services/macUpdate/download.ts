// 使用 Electron 的系统代理设置，仅接收本仓库及 GitHub 资产服务器的下载。
import { net } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, closeSync, openSync, writeSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateProgress } from '../../../shared/types'
import { assertValid, isNewer, isVersion, parseManifest, parseMap, planRanges, validateRange, type Manifest, type Segment } from './plan'
import { warn } from '../logger'

export interface Candidate { file: string; manifest: Manifest }
type Progress = (p: UpdateProgress) => void

function receive(url: string, limit: number, write: (data: Buffer) => void, range?: Segment) {
  return new Promise<void>((resolve, reject) => {
    const request = net.request({ url, redirect: 'manual', credentials: 'omit' })
    let redirects = 0
    let received = 0
    let done = false
    const timer = setTimeout(() => fail(new Error('下载超时')), 60000)
    function fail(error: unknown) {
      if (done) return
      done = true
      clearTimeout(timer)
      reject(error)
      request.abort()
    }
    request.on('error', fail)
    request.on('redirect', (_, __, location) => {
      const target = new URL(location)
      if (++redirects > 4 || !['https://github.com', 'https://release-assets.githubusercontent.com',
        'https://objects.githubusercontent.com'].includes(target.origin)) {
        return fail(new Error('更新地址无效'))
      }
      request.followRedirect()
    })
    if (range) request.setHeader('Range', `bytes=${range.offset}-${range.offset + range.size - 1}`)
    request.on('response', response => {
      response.on('error', fail)
      response.on('aborted', () => fail(new Error('下载中断')))
      try {
        if (range) validateRange(response.statusCode, String(response.headers['content-range']), range, limit)
        else if (response.statusCode !== 200) throw new Error(`下载失败 HTTP ${response.statusCode}`)
      } catch (error) { return fail(error) }
      response.on('end', () => {
        if (range && received !== range.size) return fail(new Error('分块不完整'))
        done = true
        clearTimeout(timer)
        resolve()
      })
      response.on('data', data => {
        if (done) return
        timer.refresh()
        try {
          received += data.length
          assertValid(received <= (range?.size ?? limit))
          write(data)
        } catch (error) { fail(error) }
      })
    })
    request.end()
  })
}

async function metadata(url: string, limit: number) {
  const chunks: Buffer[] = []
  await receive(url, limit, data => chunks.push(data))
  return Buffer.concat(chunks)
}

export async function verifyImage({ file, manifest }: Candidate) {
  assertValid((await stat(file)).size === manifest.dmg.size)
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  assertValid(hash.digest('hex') === manifest.dmg.sha512)
}

async function readBase(dir: string, current: string, next: ReturnType<typeof parseMap>) {
  const raw = await readFile(join(dir, 'mac-update.json'))
  const signature = await readFile(join(dir, 'mac-update.sig'))
  const manifest = parseManifest(raw, signature, current, process.arch)
  const file = join(dir, manifest.dmg.name)
  const old = parseMap(await readFile(join(dir, manifest.map.name)), manifest)
  await verifyImage({ file, manifest })
  const plan = planRanges(old, next)
  const ranges = plan.filter(part => part.source === undefined)
  const total = ranges.reduce((sum, part) => sum + part.size, 0)
  const size = next.reduce((sum, part) => sum + part.size, 0)
  if (ranges.length > 64 || total >= size * 0.9) return undefined
  return { plan, file, total }
}

async function assemble(candidate: Candidate, url: string, progress: Progress, base?: Awaited<ReturnType<typeof readBase>>) {
  const { file, manifest } = candidate
  const total = base?.total ?? manifest.dmg.size
  const started = Date.now()
  let transferred = 0
  let last = 0
  const fd = openSync(file, 'wx', 0o600)
  function write(data: Buffer) {
    if (writeSync(fd, data) !== data.length) throw new Error('写入更新包失败')
  }
  function download(data: Buffer) {
    write(data)
    transferred += data.length
    const now = Date.now()
    if (now - last < 100 && transferred < total) return
    last = now
    progress({ transferred, total, percent: transferred * 100 / total,
      bytesPerSecond: transferred * 1000 / Math.max(1, now - started) })
  }
  try {
    if (!base) await receive(url, total, download)
    else for (const part of base.plan) {
      if (part.source === undefined) await receive(url, manifest.dmg.size, download, part)
      else {
        const start = part.source
        for await (const chunk of createReadStream(base.file, { start, end: start + part.size - 1 })) write(chunk)
      }
    }
  } finally { closeSync(fd) }
  await verifyImage(candidate)
}

export async function downloadMac(root: string, current: string, version: string, progress: Progress): Promise<Candidate> {
  assertValid(isNewer(version, current))
  const url = `https://github.com/hi-done/ireader/releases/download/v${version}/`
  const raw = await metadata(url + 'mac-update.json', 16384)
  const signature = await metadata(url + 'mac-update.sig', 64)
  const manifest = parseManifest(raw, signature, version, process.arch)
  const map = await metadata(url + manifest.map.name, manifest.map.size)
  const next = parseMap(map, manifest)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const target = join(root, version)
  const ready = { file: join(target, manifest.dmg.name), manifest }
  try {
    await verifyImage(ready)
    return ready
  } catch { /* 缓存不存在或已损坏，重新构建 */ }
  // 连跳多个版本时仅保留当前基包和本次目标；中断的临时目录留出并发窗口。
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === current || entry.name === version) continue
    const file = join(root, entry.name)
    if (isVersion(entry.name) || (/^pending-[a-zA-Z0-9]{6}$/.test(entry.name) &&
      Date.now() - (await stat(file)).mtimeMs > 86400000)) {
      await rm(file, { recursive: true, force: true })
    }
  }
  const space = await statfs(root)
  if (space.bavail * space.bsize < manifest.dmg.size) throw new Error('下载更新所需磁盘空间不足')
  const base = await readBase(join(root, current), current, next).catch(() => undefined)
  const dir = await mkdtemp(join(root, 'pending-'))
  const candidate = { file: join(dir, manifest.dmg.name), manifest }
  try {
    await writeFile(join(dir, 'mac-update.json'), raw)
    await writeFile(join(dir, 'mac-update.sig'), signature)
    await writeFile(join(dir, manifest.map.name), map)
    try {
      await assemble(candidate, url + manifest.dmg.name, progress, base)
    } catch (error) {
      if (!base) throw error
      warn('[更新] 差量重组失败，改为下载完整安装包')
      await rm(candidate.file, { force: true })
      await assemble(candidate, url + manifest.dmg.name, progress)
    }
    await rm(target, { recursive: true, force: true })
    await rename(dir, target)
    return ready
  } finally { await rm(dir, { recursive: true, force: true }) }
}
