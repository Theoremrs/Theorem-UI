// Projection-first opening (TR-NC-015 prototype): a page paints from its projection with no Automerge call,
// nothing is editable until it is hydrated, held remote bytes land in the session, and the session is handed
// to an editor only when that editor shows the session's own revision.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, loadPage } from '../src/page.ts'
import {
  DeferredPage,
  DeferredPageError,
  editorBlocks,
  projectPage,
  type PageProjection,
} from '../src/projection.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const projectionOf = (data: Uint8Array) => projectPage(loadPage(data, 'reader'))

/** An agent's edit to block `a` as the bytes a transaction carries, and the page bytes with it applied. */
function agentEdit() {
  const agent = new PageSession(loadPage(bytes, 'agent'))
  const before = agent.heads()
  agent.insertText('a', 0, 'AGENT ')
  return { delta: agent.exportSince(before), after: agent.save() }
}

const refusal = (fn: () => unknown): string => {
  try {
    fn()
  } catch (error) {
    if (error instanceof DeferredPageError) return error.code
    throw error
  }
  throw new Error('expected a refusal')
}

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

describe('projection paint', () => {
  test('the projection paints exactly the Editor.js data the mounted binding paints', async () => {
    const seen: unknown[] = []
    class Recording extends (EditorJS as unknown as EditorFactory) {
      constructor(config: Record<string, unknown>) {
        seen.push((config.data as { blocks: unknown }).blocks)
        super(config)
      }
    }
    const holder = document.createElement('div')
    document.body.append(holder)
    const session = new PageSession(loadPage(bytes, 'person'))
    mounted = await mountPage({ session, holder, EditorJS: Recording as unknown as EditorFactory })
    expect(seen).toHaveLength(1)
    expect(editorBlocks(projectionOf(bytes))).toEqual(seen[0] as ReturnType<typeof editorBlocks>)
  })

  test('a projection survives JSON, so a device can keep it and paint from it without Automerge', () => {
    const projection = projectionOf(bytes)
    const kept = JSON.parse(JSON.stringify(projection)) as PageProjection
    expect(editorBlocks(kept)).toEqual(editorBlocks(projection))
    expect(kept.blocks.map((block) => [block.view.id, block.depth])).toEqual(
      projection.blocks.map((block) => [block.view.id, block.depth]),
    )
  })

  test('a projection in an unknown format or with a malformed cursor is refused', () => {
    const projection = projectionOf(bytes)
    const other = { ...projection, format: 'theorem.page.projection/0' } as unknown as PageProjection
    expect(refusal(() => new DeferredPage(other))).toBe('projection_invalid')
    expect(() => new DeferredPage({ ...projection, cursor: 'abc' })).toThrow()
  })
})

describe('deferred hydration', () => {
  test('nothing is editable while projected', () => {
    const page = new DeferredPage(projectionOf(bytes))
    expect(page.state).toBe('projected')
    expect(refusal(() => page.session)).toBe('page_hydrating')
    expect(refusal(() => page.attach(page.projection.cursor))).toBe('page_hydrating')
  })

  test('hydrating the bytes the projection was read from: same revision, the editor may attach', () => {
    const page = new DeferredPage(projectionOf(bytes))
    expect(page.hydrate(bytes, 'person')).toEqual({ relation: 'same', projection: null })
    expect(page.state).toBe('hydrated')
    const session = page.attach(page.projection.cursor)
    session.insertText('a', 0, '!')
    expect(blockView(session.doc, 'a').text.startsWith('!')).toBe(true)
    expect(refusal(() => page.hydrate(bytes, 'person'))).toBe('page_hydrated')
  })

  test('remote bytes held while projected land in the session; the painted view is then stale', () => {
    const { delta } = agentEdit()
    const page = new DeferredPage(projectionOf(bytes))
    page.receiveRemote(delta)
    const hydration = page.hydrate(bytes, 'person')
    expect(hydration.relation).toBe('ahead')
    const fresh = hydration.projection as PageProjection
    expect(fresh.blocks.find((block) => block.view.id === 'a')?.view.text.startsWith('AGENT ')).toBe(true)
    // The editor still shows the old revision: handing it the session would let the binding write that
    // revision's DOM back over the agent's text.
    expect(refusal(() => page.attach(page.projection.cursor))).toBe('projection_stale')
    // Re-rendered from the session's projection, the same editor may attach.
    const session = page.attach(fresh.cursor)
    expect(blockView(session.doc, 'a').text.startsWith('AGENT ')).toBe(true)
  })

  test('a projection newer than the bytes is behind; the session is what the bytes hold', () => {
    const { after } = agentEdit()
    const page = new DeferredPage(projectionOf(after))
    const hydration = page.hydrate(bytes, 'person')
    expect(hydration.relation).toBe('behind')
    const fresh = hydration.projection as PageProjection
    expect(fresh.blocks.find((block) => block.view.id === 'a')?.view.text.startsWith('AGENT ')).toBe(false)
    expect(refusal(() => page.attach(page.projection.cursor))).toBe('projection_stale')
    expect(page.attach(fresh.cursor)).toBe(page.session)
  })

  test('an echo of bytes the page already holds leaves the revision the same', () => {
    const { after } = agentEdit()
    const page = new DeferredPage(projectionOf(after))
    page.receiveRemote(after)
    expect(page.hydrate(after, 'person').relation).toBe('same')
  })

  test('remote bytes after hydration go straight to the session and make the rendered cursor stale', () => {
    const { delta } = agentEdit()
    const page = new DeferredPage(projectionOf(bytes))
    page.hydrate(bytes, 'person')
    page.receiveRemote(delta)
    expect(blockView(page.session.doc, 'a').text.startsWith('AGENT ')).toBe(true)
    expect(refusal(() => page.attach(page.projection.cursor))).toBe('projection_stale')
  })
})
