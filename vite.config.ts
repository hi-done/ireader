import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import vue from '@vitejs/plugin-vue'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    electron({
      main: {
        // Shortcut of `build.lib.entry`.
        entry: 'electron/main.ts',
        vite: {
          define: {
            __DB_SOURCE_HASH__: JSON.stringify(createHash('sha256').update(readFileSync('electron/db/database.ts')).digest('hex')),
          },
          build: {
            rollupOptions: {
              // better-sqlite3 等原生模块是 CJS，不能被打成 ESM，必须 external；
              // electron-updater 是 CJS 且 autoUpdater 为 getter 导出，打进 ESM bundle
              // 会有 CJS/ESM 互操作风险，external 后运行时从 node_modules 加载（对应《软件更新功能设计方案》§9.4）
              external: ['better-sqlite3', 'electron-updater'],
            },
          },
        },
      },
      preload: {
        // Shortcut of `build.rollupOptions.input`.
        // Preload scripts may contain Web assets, so use the `build.rollupOptions.input` instead `build.lib.entry`.
        input: path.join(__dirname, 'electron/preload.ts'),
      },
      // Ployfill the Electron and Node.js API for Renderer process.
      // If you want use Node.js in Renderer process, the `nodeIntegration` needs to be enabled in the Main process.
      // See 👉 https://github.com/electron-vite/vite-plugin-electron-renderer
      renderer: process.env.NODE_ENV === 'test'
        // https://github.com/electron-vite/vite-plugin-electron-renderer/issues/78#issuecomment-2053600808
        ? undefined
        : {},
    }),
  ],
})
