// Arrow keys in a list tell the block it changed (`nameCurrentInput`) and write nothing to the page.
import { afterEach, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import * as A from '@automerge/automerge'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { createPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
const capabilities = pageCapabilities(JSON.parse(readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8')) as RegistrationLike)
let mounted: PageBinding | undefined
afterEach(() => { mounted?.destroy(); mounted = undefined; document.body.innerHTML = '' })
test('arrow keys in a list write nothing to the page', async () => {
  const session = new PageSession(createPage('person'))
  session.createBlock('list', { kind: 'list', text: Array.from({ length: 200 }, (_, i) => `item ${i}`).join('\n'), attrs: { style: 'unordered' } }, null, { at: 'last' })
  const holder = document.createElement('div'); document.body.append(holder)
  mounted = await mountPage({ session, holder, capabilities, EditorJS: EditorJS as unknown as EditorFactory })
  const items = [...holder.querySelectorAll<HTMLElement>('li')]
  const range = document.createRange(); range.setStart(items[5]!.firstChild as Node, 2); range.collapse(true)
  document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(range)
  await new Promise((r) => setTimeout(r, 500))
  const heads = () => A.getHeads(session.doc).join(',')
  const before = heads()
  for (let i = 0; i < 20; i++) items[5]!.dispatchEvent(new KeyboardEvent('keydown', { key: i % 2 ? 'ArrowDown' : 'ArrowUp', keyCode: i % 2 ? 40 : 38, bubbles: true, cancelable: true }))
  await new Promise((r) => setTimeout(r, 1200))
  mounted.flush()
  expect(heads()).toBe(before)
}, 30_000)
