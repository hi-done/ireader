// 使用系统编译器构建独立助手，主进程退出后仍能完成交换与回滚。
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'

if (process.platform === 'darwin') {
  mkdirSync('build/generated', { recursive: true })
  execFileSync('/usr/bin/swiftc', ['-O', 'scripts/mac-update.swift', '-o', 'build/generated/ireader-update'], { stdio: 'inherit' })
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', 'build/generated/ireader-update'])
}
