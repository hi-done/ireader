import { shell } from 'electron'
import { handle } from './register'

import { wrap } from './handlerResult'

export function registerShellHandlers(): void {

  handle(
    'shell:showInFolder',
    wrap(({ path }: { path: string }) => {
      shell.showItemInFolder(path)
    })
  )

  handle(
    'shell:openExternal',
    wrap(({ url }: { url: string }) => {
      // 白名单：只放行本项目 GitHub Releases 页，防渲染层被注入后借通道打开任意 URL
      if (!url.startsWith('https://github.com/hi-done/ireader/releases')) {
        throw { code: 'INVALID_PARAMS', message: '不允许打开该链接' }
      }
      shell.openExternal(url)
    })
  )
}
