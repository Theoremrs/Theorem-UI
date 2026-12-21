// What a composer needs of the mounted binding, on a real Editor.js 2.31.7 in happy-dom: a kind drawn by
// the host's own tool through a text surface, the host's Editor.js settings, read-only mode, controller
// operations batched against what the person sees, a caret it can read and place, and a re-imported draft
// drawn whole.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, MountPageOptions, PageBinding } from '../src/binding.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { blockView, createBlock, createPage, loadPage, marksOf } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import { attachPageSurface, textOfData } from '../src/surface.ts'
import { HeadingTool } from '../src/tools.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)
const open = (actor = 'person') => new PageSession(loadPage(bytes, actor))
const text = (session: PageSession, id: string) => blockView(session.doc, id).text
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mount(session: PageSession, options: Partial<MountPageOptions> = {}) {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory, ...options })
  return { holder, binding: mounted }
}

const blockEl = (holder: HTMLElement, id: string) => holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"]`)
const order = (holder: HTMLElement) => [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)

/** The peer `agent` makes `edit`; `session` receives it as remote bytes. */
function fromAgent(session: PageSession, agent: PageSession, edit: (agent: PageSession) => void) {
  const since = agent.heads()
  edit(agent)
  session.importRemote(agent.exportSince(since))
}

interface SurfaceElement extends HTMLElement {
  /** The person typing: the tool's own state and DOM change, as an editor library's would. */
  typeText(text: string): void
}

/**
 * A code tool that owns its DOM: its text lives in the tool, drawn into a `<code>` that is not
 * contenteditable, the way an editor library keeps its own document. It reaches the binding only through
 * its surface.
 */
class SurfaceCodeTool {
  static writes = 0
  static get isReadOnlySupported() {
    return true
  }
  static get enableLineBreaks() {
    return true
  }

  private readonly element: SurfaceElement
  private value: string
  private caretAt: number | null = null

  constructor({ data }: { data: { text?: string; language?: string | null } }) {
    this.value = textOfData(data).text
    this.element = document.createElement('div') as unknown as SurfaceElement
    this.element.className = 'surface-code'
    if (typeof data.language === 'string') this.element.dataset.language = data.language
    const line = document.createElement('code')
    line.textContent = this.value
    this.element.append(line)
    this.element.typeText = (next: string) => {
      this.value = next
      line.textContent = next
    }
    attachPageSurface(this.element, {
      read: () => ({ text: this.value, marks: [] }),
      write: (next) => {
        SurfaceCodeTool.writes += 1
        this.value = next
        line.textContent = next
      },
      caret: () => this.caretAt,
      setCaret: (index) => {
        this.caretAt = index
      },
    })
  }

  render(): HTMLElement {
    return this.element
  }

  save() {
    return { text: this.value, language: this.element.dataset.language ?? null }
  }
}

/** A session with a code block `k` after `a`. */
function withCode() {
  const session = open()
  const author = open('author')
  author.createBlock('k', { kind: 'code', text: 'let x', attrs: { language: 'rust' } }, null, {
    at: 'after',
    block: 'a',
  })
  session.importRemote(author.save())
  return { session, author }
}

describe('a kind drawn by the host through a text surface', () => {
  test("renders from the page, the person's typing is written, a remote edit is drawn without re-rendering", async () => {
    const { session, author } = withCode()
    const { holder, binding } = await mount(session, { tools: { pageCode: { class: SurfaceCodeTool } } })
    const element = blockEl(holder, 'k')?.querySelector<SurfaceElement>('.surface-code') as SurfaceElement
    expect(element.textContent).toBe('let x')
    expect(element.dataset.language).toBe('rust')

    element.typeText('let x = 1')
    binding.flush()
    expect(text(session, 'k')).toBe('let x = 1')

    const writes = SurfaceCodeTool.writes
    fromAgent(session, author, (agent) => agent.insertText('k', 0, '// agent\n'))
    expect(SurfaceCodeTool.writes).toBe(writes + 1)
    expect(blockEl(holder, 'k')?.querySelector('.surface-code')).toBe(element)
    expect(element.textContent).toBe('// agent\nlet x = 1')
    // The person's undo reverts the person's typing only.
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    expect(text(session, 'k')).toBe('// agent\nlet x')
    expect(element.textContent).toBe('// agent\nlet x')
  })

  test('an attribute the surface element shows (the language) redraws the block', async () => {
    const { session, author } = withCode()
    const { holder } = await mount(session, { tools: { pageCode: { class: SurfaceCodeTool } } })
    const before = blockEl(holder, 'k')?.querySelector('.surface-code')
    fromAgent(session, author, (agent) => agent.setAttrs('k', { language: 'python' }, caps))
    await settle()
    const after = blockEl(holder, 'k')?.querySelector<HTMLElement>('.surface-code')
    expect(after).not.toBe(before)
    expect(after?.dataset.language).toBe('python')
    expect(after?.textContent).toBe('let x')
  })

  test('caret and setCaret go through the surface', async () => {
    const { session } = withCode()
    const { holder, binding } = await mount(session, { tools: { pageCode: { class: SurfaceCodeTool } } })
    expect(binding.setCaret('k', 3)).toBe(true)
    const element = blockEl(holder, 'k')?.querySelector('.surface-code code') as HTMLElement
    const range = document.createRange()
    range.setStart(element.firstChild as Node, 0)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    expect(binding.caret()).toEqual({ block: 'k', index: 3 })
  })
})

describe('tools and settings the host gives', () => {
  test('a page kind tool may be replaced and an inline tool added; any other block tool is refused', async () => {
    class Unknown {
      render() {
        return document.createElement('div')
      }
      save() {
        return {}
      }
    }
    class Chip {
      static get isInline() {
        return true
      }
      render() {
        return document.createElement('button')
      }
      surround() {}
      checkState() {
        return false
      }
    }
    await expect(mount(open(), { tools: { pageUnknown: { class: Unknown } } })).rejects.toThrow('nor inline')
    await expect(mount(open(), { tools: { chart: { class: Unknown } } })).rejects.toThrow('nor inline')
    const { holder } = await mount(open(), { tools: { chip: { class: Chip } } })
    expect(order(holder).length).toBeGreaterThan(0)
  })

  test('editorConfig reaches Editor.js; the settings the binding owns are refused', async () => {
    await expect(mount(open(), { editorConfig: { tools: {} } })).rejects.toThrow('editorConfig.tools')
    await expect(mount(open(), { editorConfig: { readOnly: true } })).rejects.toThrow('editorConfig.readOnly')
    const { holder } = await mount(open(), { editorConfig: { minHeight: 7 } })
    expect(holder.querySelector<HTMLElement>('.codex-editor__redactor')?.style.paddingBottom).toBe('7px')
  })
})

describe('read-only', () => {
  test('draws the page and remote changes, writes nothing; turned off, the person edits again', async () => {
    const session = open()
    const agent = open('agent')
    const { holder, binding } = await mount(session, { readOnly: true })
    expect(binding.isReadOnly()).toBe(true)
    const paragraph = blockEl(holder, 'c')?.querySelector<HTMLElement>('[contenteditable]') as HTMLElement
    expect(paragraph.getAttribute('contenteditable')).toBe('false')
    fromAgent(session, agent, (peer) => peer.insertText('c', 0, 'agent: '))
    expect(blockEl(holder, 'c')?.querySelector('[contenteditable]')?.textContent).toBe('agent: child')
    // Whatever happens to the DOM in read-only mode is not written.
    ;(blockEl(holder, 'c')?.querySelector('[contenteditable]') as HTMLElement).textContent = 'scribbled'
    binding.flush()
    expect(text(session, 'c')).toBe('agent: child')

    await binding.setReadOnly(false)
    expect(binding.isReadOnly()).toBe(false)
    // The toggle redrew every block from the page, scribble gone.
    const editable = blockEl(holder, 'c')?.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement
    expect(editable.textContent).toBe('agent: child')
    editable.textContent = 'agent: child, typed'
    binding.flush()
    expect(text(session, 'c')).toBe('agent: child, typed')
  })

  test("turning it on writes the person's pending typing first", async () => {
    const session = open()
    const { holder, binding } = await mount(session)
    ;(blockEl(holder, 'a')?.querySelector('[contenteditable="true"]') as HTMLElement).textContent = 'alpha! typed'
    await binding.setReadOnly(true)
    expect(text(session, 'a')).toBe('alpha! typed')
    expect(blockEl(holder, 'a')?.querySelector('[contenteditable]')?.getAttribute('contenteditable')).toBe('false')
  })
})

describe('controller operations', () => {
  test("binding.batch reads what the person typed, and a split is drawn as two blocks, undone as one step", async () => {
    const session = open()
    const { holder, binding } = await mount(session)
    const element = blockEl(holder, 'a')?.querySelector('[contenteditable="true"]') as HTMLElement
    // Typed and not yet reported by Editor.js: the batch must see it.
    element.innerHTML = '<a href="https://example.test/a">alpha</a>! more'
    const seen = binding.batch('enter', (tx) => {
      const typed = blockView(tx.doc, 'a').text
      tx.splitBlock('a', 3, 'a2', caps)
      return typed
    })
    expect(seen).toBe('alpha! more')
    const ids = order(holder)
    expect(ids.indexOf('a2')).toBe(ids.indexOf('a') + 1)
    expect(blockEl(holder, 'a')?.querySelector('[contenteditable="true"]')?.textContent).toBe('alp')
    expect(blockEl(holder, 'a2')?.querySelector('[contenteditable="true"]')?.innerHTML).toBe(
      '<a href="https://example.test/a">ha</a>! more',
    )
    expect(session.undo()).toBe(true)
    expect(order(holder)).not.toContain('a2')
    expect(blockEl(holder, 'a')?.querySelector('[contenteditable="true"]')?.textContent).toBe('alpha! more')
    expect(marksOf(session.doc, 'a').map((m) => [m.name, m.start, m.end])).toEqual([['link', 0, 5]])
  })

  test('setCaret places the caret in a block and caret reads it back', async () => {
    const session = open()
    const { binding } = await mount(session)
    expect(binding.setCaret('c', 2)).toBe(true)
    expect(binding.caret()).toEqual({ block: 'c', index: 2 })
    expect(binding.setCaret('missing', 0)).toBe(false)
  })

  test("binding.batch with joinPrevious joins the person's typing: one undo reverts both", async () => {
    const session = open()
    const { holder, binding } = await mount(session)
    const element = blockEl(holder, 'c')?.querySelector('[contenteditable="true"]') as HTMLElement
    element.textContent = '```child'
    binding.batch(
      'code fence',
      (tx) => {
        tx.deleteText('c', 0, 3)
        tx.changeKind('c', 'code', caps)
      },
      { joinPrevious: true },
    )
    expect(blockView(session.doc, 'c')).toMatchObject({ kind: 'code', text: 'child' })
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'c')).toMatchObject({ kind: 'paragraph', text: 'child' })
    expect(session.canUndo).toBe(false)
  })

  test("a block's replaced tool instance is destroyed: on a kind change and on a redraw for an attribute", async () => {
    const destroyed: string[] = []
    class CountingHeading extends HeadingTool {
      destroy() {
        destroyed.push('header')
      }
    }
    const session = open()
    const { holder } = await mount(session, { tools: { header: { class: CountingHeading } } })
    session.changeKind('a', 'heading', caps, { level: 1 })
    expect(blockEl(holder, 'a')?.querySelector('[data-level="1"]')).not.toBeNull()
    expect(destroyed).toEqual([])
    // A level change redraws the block through `update`, a new instance in the old one's place.
    session.setAttrs('a', { level: 2 }, caps)
    await settle()
    expect(blockEl(holder, 'a')?.querySelector('[data-level="2"]')).not.toBeNull()
    expect(destroyed).toEqual(['header'])
    // Back to a paragraph: the heading instance is replaced by another tool's.
    session.changeKind('a', 'paragraph', caps)
    await settle()
    expect(destroyed).toEqual(['header', 'header'])
  })

  test('a replaced document is drawn whole', async () => {
    const session = open()
    const { holder } = await mount(session)
    const draft = A.change(createPage('person'), (d) =>
      createBlock(d, 'p1', { kind: 'paragraph', text: 'a draft' }, null, { at: 'first' }),
    )
    session.replaceDocument(draft)
    expect(order(holder)).toEqual(['p1'])
    expect(blockEl(holder, 'p1')?.textContent).toBe('a draft')
  })
})
