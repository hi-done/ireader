// 只有经发布公钥验证且绑定本次检查结果的清单，才能决定下载内容。
import { createHash, verify } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import key from './publicKey.json'

interface Asset {
  name: string
  size: number
  sha512: string
}

export interface Manifest {
  format: number
  keyId: number
  appId: string
  version: string
  arch: string
  dmg: Asset
  map: Asset
  database: string
}

export class IntegrityError extends Error {}

export function assertValid(ok: unknown): asserts ok {
  if (!ok) throw new IntegrityError('更新文件校验失败')
}

export function isVersion(value: string): boolean {
  return /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(value)
}

export function isNewer(version: string, current: string): boolean {
  if (!isVersion(version) || !isVersion(current)) return false
  const old = current.split('.').map(Number)
  return (version.split('.').map((n, i) => Number(n) - old[i]).find(n => n !== 0) ?? 0) > 0
}

export function parseManifest(raw: Buffer, signature: Buffer, version: string, arch: string, publicKey = key.pem): Manifest {
  assertValid(signature.length === 64 && verify(null, raw, publicKey, signature))
  const m: Manifest = JSON.parse(raw.toString('utf8'))
  assertValid(isVersion(version) && m.format === 1 && m.keyId === key.id && m.appId === 'com.ireader.reader')
  assertValid(m.version === version && m.arch === arch && /^[a-f0-9]{64}$/.test(m.database))
  const name = `IReader-${version}-mac.dmg`
  function check(asset: Asset, expected: string, limit: number) {
    assertValid(asset?.name === expected && Number.isSafeInteger(asset.size) && asset.size > 0 &&
      asset.size <= limit && /^[a-f0-9]{128}$/.test(asset.sha512))
  }
  check(m.dmg, name, 2 ** 31)
  check(m.map, name + '.blockmap', 8 * 1024 ** 2)
  return m
}

interface Block { offset: number; size: number; hash: string }
export interface Segment { offset: number; size: number; source?: number }

export function parseMap(bytes: Buffer, m: Manifest): Block[] {
  assertValid(bytes.length === m.map.size && createHash('sha512').update(bytes).digest('hex') === m.map.sha512)
  const map = JSON.parse(gunzipSync(bytes, { maxOutputLength: 16 * 1024 ** 2 }).toString())
  assertValid(map.version === '2' && Array.isArray(map.files) && map.files.length === 1)
  const { offset, sizes, checksums } = map.files[0]
  assertValid(offset === 0 && Array.isArray(sizes) && Array.isArray(checksums) &&
    sizes.length === checksums.length && sizes.length <= 200000)
  let pos = 0
  const blocks = sizes.map((size, i) => {
    const hash = checksums[i]
    assertValid(Number.isSafeInteger(size) && size > 0 && pos + size <= m.dmg.size &&
      typeof hash === 'string' && /^[A-Za-z0-9+/]{24}$/.test(hash))
    const block = { offset: pos, size, hash }
    pos += size
    return block
  })
  assertValid(pos === m.dmg.size)
  return blocks
}

/** 连续网络段合并为一个 Range；本地段只有源位置也连续才能合并。 */
export function planRanges(old: Block[], next: Block[]): Segment[] {
  const index = new Map(old.map(b => [b.hash + ':' + b.size, b.offset]))
  const result: Segment[] = []
  for (const { offset, size, hash } of next) {
    const source = index.get(hash + ':' + size)
    const prev = result[result.length - 1]
    if (prev && (prev.source === undefined ? source === undefined : prev.source + prev.size === source)) {
      prev.size += size
    } else {
      result.push({ offset, size, source })
    }
  }
  return result
}

export function validateRange(status: number, header: string | null, part: Segment, total: number) {
  assertValid(status === 206 && header === `bytes ${part.offset}-${part.offset + part.size - 1}/${total}`)
}
