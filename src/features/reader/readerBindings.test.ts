import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

describe('reader presentation components', () => {
  for (const relative of ["./ReaderView.vue", './canvas/CanvasReaderView.vue', './epub/EpubReaderView.vue']) {
    it(`binds every local component in ${relative}`, () => {
      const source = readFileSync(new URL(relative, import.meta.url), 'utf8')
      const { descriptor } = parse(source)
      const compiled = compileScript(descriptor, { id: relative })
      const components = new Set(
        Array.from(descriptor.template!.content.matchAll(/<([A-Z][A-Za-z0-9]*)\b/g), (match) => match[1])
      )
      for (const component of components) expect(compiled.bindings, component).toHaveProperty(component)
    })
  }
})
