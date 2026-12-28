// SOURCING: none — bun:test over the stylesheet page-view imports.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

test("the page editor's styles fetch nothing from another host", () => {
  const view = readFileSync(
    fileURLToPath(new URL('./page-view.tsx', import.meta.url)),
    'utf8',
  )
  const [, entry] = /import '(@puckeditor\/core\/[^']+\.css)'/.exec(view)!
  const css = readFileSync(fileURLToPath(import.meta.resolve(entry!)), 'utf8')
  expect(css).not.toMatch(/@import\s+["']https?:|url\(["']?https?:/)
  expect(css.length).toBeGreaterThan(1000)
})
