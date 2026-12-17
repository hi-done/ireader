import { describe, expect, it } from 'vitest'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { isNewer, parseManifest, parseMap, planRanges, validateRange } from './plan'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const name = 'IReader-2.1.3-mac.dmg'
const hash = 'a'.repeat(24)
const map = (sizes: number[], offset = 0) => gzipSync(JSON.stringify({
  version: '2', files: [{ offset, sizes, checksums: sizes.map(() => hash) }],
}))
function manifest(bytes: Buffer) {
  return {
    format: 1, keyId: 1, version: '2.1.3', appId: 'com.ireader.reader', arch: 'arm64', database: '0'.repeat(64),
    dmg: { name, size: 6, sha512: '0'.repeat(128) },
    map: { name: name + '.blockmap', size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') },
  }
}

describe('Mac 更新来源和版本', () => {
  const raw = Buffer.from(JSON.stringify(manifest(map([6]))))
  const sig = sign(null, raw, privateKey)
  it('只接受绑定目标版本、架构和公钥的原始清单', () => {
    expect(parseManifest(raw, sig, '2.1.3', 'arm64', pem).dmg.name).toBe(name)
    expect(() => parseManifest(raw, sig, '2.1.3', 'arm64')).toThrow()
    expect(() => parseManifest(raw, sig, '2.1.4', 'arm64', pem)).toThrow()
    expect(() => parseManifest(raw, sig, '2.1.3', 'x64', pem)).toThrow()
    expect(() => parseManifest(Buffer.concat([raw, Buffer.from(' ')]), sig, '2.1.3', 'arm64', pem)).toThrow()
  })
  it('即使签名正确也拒绝路径穿越', () => {
    const changed = Buffer.from(raw.toString().replace(name, '../' + name))
    expect(() => parseManifest(changed, sign(null, changed, privateKey), '2.1.3', 'arm64', pem)).toThrow()
  })
  it('按数字比较并拒绝非正式版本、相同版本与降级', () => {
    expect(isNewer('2.10.0', '2.9.9')).toBe(true)
    for (const version of ['2.1.2', '1.99.0', '2.1.3-beta', '../3.0.0']) expect(isNewer(version, '2.1.2')).toBe(false)
  })
})

describe('Mac 差量重组', () => {
  it('拒绝偏移、截断、空块、越界和摘要不匹配', () => {
    for (const bytes of [map([6], 1), map([5]), map([6, 0]), map([7])]) {
      expect(() => parseMap(bytes, manifest(bytes))).toThrow()
    }
    expect(() => parseMap(map([6]), manifest(map([3, 3])))).toThrow()
    expect(parseMap(map([3, 3]), manifest(map([3, 3])))).toHaveLength(2)
  })
  it('移位和重复块复用旧内容，合并连续缺失区间', () => {
    const blocks = (s: string) => [...s].map((hash, offset) => ({ hash, offset, size: 1 }))
    expect(planRanges(blocks('abc'), blocks('xybcaz'))).toEqual([
      { offset: 0, size: 2 }, { offset: 2, size: 2, source: 1 },
      { offset: 4, size: 1, source: 0 }, { offset: 5, size: 1 },
    ])
    expect(planRanges(blocks('a'), blocks('aa')).map(p => p.source)).toEqual([0, 0])
    expect(planRanges([], blocks('xyz'))).toEqual([{ offset: 0, size: 3 }])
  })
  it('只接受精确的区间响应，拒绝整包和错位响应', () => {
    const part = { offset: 3, size: 3 }
    expect(() => validateRange(206, 'bytes 3-5/6', part, 6)).not.toThrow()
    expect(() => validateRange(200, null, part, 6)).toThrow()
    expect(() => validateRange(206, 'bytes 2-4/6', part, 6)).toThrow()
    expect(() => validateRange(206, 'bytes 3-5/9', part, 6)).toThrow()
  })
})
