// 仅发布步骤接触私钥。签名覆盖原始清单字节，客户端先验签再解析。
import { createHash, createPrivateKey, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const { version, build } = JSON.parse(readFileSync('package.json', 'utf8'))
const key = JSON.parse(readFileSync('electron/services/macUpdate/publicKey.json', 'utf8'))
const dir = join('release', version)
const arch = process.arch
const executable = join(dir, arch === 'arm64' ? 'mac-arm64' : 'mac', 'IReader.app/Contents/MacOS/IReader')
const actual = execFileSync('/usr/bin/lipo', ['-archs', executable], { encoding: 'utf8' }).trim()
if (actual !== (arch === 'arm64' ? 'arm64' : 'x86_64')) throw new Error('构建架构不匹配')
if (!process.env.MAC_UPDATE_PRIVATE_KEY) throw new Error('缺少 MAC_UPDATE_PRIVATE_KEY 发布密钥')
const privateKey = createPrivateKey(process.env.MAC_UPDATE_PRIVATE_KEY)
function asset(name) {
  const bytes = readFileSync(join(dir, name))
  return { name, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') }
}
const dmg = asset(`IReader-${version}-mac.dmg`)
const manifest = Buffer.from(JSON.stringify({
  format: 1, keyId: key.id, appId: build.appId, version, arch, dmg,
  map: asset(dmg.name + '.blockmap'),
  database: createHash('sha256').update(readFileSync('electron/db/database.ts')).digest('hex'),
}))
const signature = sign(null, manifest, privateKey)
if (!verify(null, manifest, key.pem, signature)) throw new Error('发布私钥与客户端公钥不匹配')
writeFileSync(join(dir, 'mac-update.json'), manifest)
writeFileSync(join(dir, 'mac-update.sig'), signature)
