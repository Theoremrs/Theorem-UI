// A host's tool for a kind the binding has no text tool for (`kindTools`), on a real Editor.js 2.31.7 in
// happy-dom: it is drawn from the block's attributes, writes them through the session (never Editor.js
// data), is redrawn when the page's attributes change from anywhere, and the binding never reads its DOM.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import * as A from '@automerge/automerge'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities } from '../src/capabilities.ts'
import { PageEditError } from '../src/capabilities.ts'
import type { RegistrationLike } from '../src/capabilities.ts'
import { blockView, createBlock, createPage, outline } from '../src/page.ts'
import { editorBlock } from '../src/projection.ts'
import { PageSession } from '../src/session.ts'
import { UnknownBlockTool, kindForTool, projectionStatic, toolFor } from '../src/tools.ts'

const registration: RegistrationLike = {
  blocks: [
    {
      kind: 'paragraph',
      textBearing: true,
      inlineTools: [],
      conversion: [],
      dataSchema: { fields: [{ name: 'text', class: 'editable', value: 'text', required: true }] },
    },
    {
      kind: 'transclusion',
      textBearing: false,
      inlineTools: [],
      conversion: [],
      dataSchema: {
        fields: [
          { name: 'source', class: 'immutable', value: { reference: { target: 'document' } }, required: true },
          { name: 'body', class: 'derived', value: 'text' },
        ],
      },
    },
    {
      kind: 'image',
      textBearing: false,
      inlineTools: [],
      conversion: [],
      dataSchema: {
        fields: [
          { name: 'upload_id', class: 'editable', value: 'text', required: true },
          { name: 'caption', class: 'editable', value: 'text' },
        ],
      },
    },
  ],
} as unknown as RegistrationLike
const hosted = new Set(['image', 'transclusion'])
const capabilities = pageCapabilities(registration, hosted)

interface CaptionData {
  kind: string
  attrs: Record<string, unknown>
}

/** A caption field: what the page holds, written back through the session on change. */
class CaptionTool {
  static get isReadOnlySupported() {
    return true
  }
  static writes: Array<[string, Record<string, unknown>]> = []
  private readonly id: string
  private readonly data: CaptionData
  private readonly write: (id: string, attrs: Record<string, unknown>) => void

  constructor({ data, block, config }: { data: CaptionData; block: { id: string }; config: { write: CaptionTool['write'] } }) {
    this.id = block.id
    this.data = data
    this.write = config.write
  }

  render(): HTMLElement {
    const input = document.createElement('input')
    input.className = 'caption'
    input.value = String(this.data.attrs.caption ?? '')
    input.addEventListener('change', () => this.write(this.id, { caption: input.value }))
    return input
  }

  save(): CaptionData {
    return this.data
  }
}

let mounted: PageBinding | undefined
// What the binding reports (a failed redraw); every test here expects none.
let reported: unknown[] = []
afterEach(() => {
  expect(reported).toEqual([])
  reported = []
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

function page(): PageSession {
  return new PageSession(
    A.change(createPage('host'), (doc) => {
      createBlock(doc, 'p', { kind: 'paragraph', text: 'Before' }, null, { at: 'last' })
      createBlock(doc, 'img', { kind: 'image', attrs: { upload_id: 'u1', caption: 'A cat' } }, null, { at: 'last' })
    }),
  )
}

async function mount(session: PageSession) {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({
    session,
    holder,
    EditorJS: EditorJS as unknown as EditorFactory,
    onError: (error) => reported.push(error),
    kindTools: {
      image: {
        class: CaptionTool,
        config: { write: (id: string, attrs: Record<string, unknown>) => session.setAttrs(id, attrs, capabilities) },
      },
    },
  })
  return holder
}

const caption = (holder: HTMLElement) =>
  holder.querySelector<HTMLInputElement>('.ce-block[data-id="img"] input.caption')

describe('a host kind tool', () => {
  test('is named for its kind, and a kind without one stays unknown', () => {
    expect(toolFor('image', hosted)).toBe('pageKind_image')
    expect(toolFor('image')).toBe('pageUnknown')
    expect(kindForTool('pageKind_image')).toBe('image')
    expect(capabilities.kinds.get('image')?.editable).toBe(true)
    expect(pageCapabilities(registration).kinds.get('image')?.editable).toBe(false)
    const view = blockView(page().doc, 'img')
    expect(editorBlock(view, [], hosted)).toEqual({
      id: 'img',
      type: 'pageKind_image',
      data: { kind: 'image', attrs: { upload_id: 'u1', caption: 'A cat' }, text: '' },
    })
  })

  test('draws the block from its attributes and writes them through the session, one undo step', async () => {
    const session = page()
    const holder = await mount(session)
    const input = caption(holder) as HTMLInputElement
    expect(input.value).toBe('A cat')
    input.value = 'A dog'
    input.dispatchEvent(new Event('change'))
    expect(blockView(session.doc, 'img').attrs.caption).toBe('A dog')
    // The binding reads no text from the tool's DOM, so a flush writes nothing more.
    const heads = session.heads()
    mounted?.flush()
    expect(session.heads()).toEqual(heads)
    session.undo()
    expect(blockView(session.doc, 'img').attrs.caption).toBe('A cat')
    // The redraw is Editor.js's `update`, which resolves later.
    for (let tries = 0; tries < 20 && caption(holder)?.value !== 'A cat'; tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(caption(holder)?.value).toBe('A cat')
  })

  test("is redrawn when another writer changes the block's attributes", async () => {
    const session = page()
    const agent = new PageSession(A.clone(session.doc, { actor: 'a9e47a' }))
    const holder = await mount(session)
    const since = agent.heads()
    agent.setAttrs('img', { caption: 'From the agent' }, capabilities)
    session.importRemote(agent.exportSince(since))
    for (let tries = 0; tries < 20 && caption(holder)?.value !== 'From the agent'; tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(caption(holder)?.value).toBe('From the agent')
    expect(outline(session.doc).ordered.map(([id]) => id)).toEqual(['p', 'img'])
  })

  test('a kind the binding edits itself cannot be taken over as a kind tool', async () => {
    const session = page()
    const holder = document.createElement('div')
    await expect(
      mountPage({
        session,
        holder,
        EditorJS: EditorJS as unknown as EditorFactory,
        kindTools: { paragraph: { class: CaptionTool } },
      }),
    ).rejects.toThrow('replace it in tools')
  })
})

describe('inserting a host kind', () => {
  const order = (session: PageSession) => outline(session.doc).ordered.map(([id]) => id)
  const drawn = (holder: HTMLElement) =>
    [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((block) => block.dataset.id)

  test('goes through the session with its attributes, is drawn at once, and is one undo step', async () => {
    const session = page()
    const holder = await mount(session)
    session.insertBlock('img2', 'image', capabilities, { attrs: { upload_id: 'u2', caption: 'New' }, after: 'p' })
    expect(order(session)).toEqual(['p', 'img2', 'img'])
    expect(drawn(holder)).toEqual(['p', 'img2', 'img'])
    expect(holder.querySelector<HTMLInputElement>('.ce-block[data-id="img2"] input.caption')?.value).toBe('New')
    session.undo()
    expect(order(session)).toEqual(['p', 'img'])
    expect(drawn(holder)).toEqual(['p', 'img'])
    // A redraw still running would fail on the deleted block.
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

  test('takes the place of the empty block it replaces, whose children follow it', () => {
    const session = new PageSession(
      A.change(createPage('host'), (doc) => {
        createBlock(doc, 'p', { kind: 'paragraph', text: 'Before' }, null, { at: 'last' })
        createBlock(doc, 'e', { kind: 'paragraph', text: '' }, null, { at: 'last' })
        createBlock(doc, 'k', { kind: 'paragraph', text: 'Child' }, 'e', { at: 'last' })
        createBlock(doc, 'z', { kind: 'paragraph', text: 'After' }, null, { at: 'last' })
      }),
    )
    session.insertBlock('img', 'image', capabilities, { attrs: { upload_id: 'u1' }, after: 'e', replace: 'e' })
    expect(order(session)).toEqual(['p', 'img', 'k', 'z'])
    expect(blockView(session.doc, 'e').trashed).toBe(true)
    expect(blockView(session.doc, 'k').parent).toBeNull()
    session.undo()
    expect(order(session)).toEqual(['p', 'e', 'k', 'z'])
    expect(blockView(session.doc, 'k').parent).toBe('e')
  })

  test('is refused with the owner code, and nothing is written', () => {
    const session = page()
    const heads = session.heads()
    const refusal = (run: () => void) => {
      try {
        run()
      } catch (error) {
        return error instanceof PageEditError ? error.code : String(error)
      }
      return 'accepted'
    }
    expect(refusal(() => session.insertBlock('n', 'image', capabilities, { attrs: { caption: 'x' }, after: 'p' }))).toBe(
      'field_required',
    )
    expect(refusal(() => session.insertBlock('n', 'widget', capabilities, { after: 'p' }))).toBe('kind_unregistered')
    expect(
      refusal(() =>
        session.insertBlock('n', 'image', pageCapabilities(registration), { attrs: { upload_id: 'u' }, after: 'p' }),
      ),
    ).toBe('kind_not_editable')
    const withWidget = new PageSession(
      A.change(A.clone(session.doc), (doc) => {
        createBlock(doc, 'w', { kind: 'widget', unknownPayload: '{}' }, null, { at: 'last' })
      }),
    )
    const widgetHeads = withWidget.heads()
    expect(
      refusal(() =>
        withWidget.insertBlock('n', 'image', capabilities, { attrs: { upload_id: 'u' }, after: 'w', replace: 'w' }),
      ),
    ).toBe('kind_not_editable')
    expect(withWidget.heads()).toEqual(widgetHeads)
    // A derived field is the server's: refused at creation as always.
    const source = JSON.stringify({ type: 'document', id: 'd2' })
    expect(
      refusal(() =>
        session.insertBlock('n', 'transclusion', capabilities, { attrs: { source, body: 'x' }, after: 'p' }),
      ),
    ).toBe('field_not_editable')
    // A required immutable field is required at creation like any other.
    expect(refusal(() => session.insertBlock('n', 'transclusion', capabilities, { after: 'p' }))).toBe('field_required')
    expect(session.heads()).toEqual(heads)
  })

  test('a host kind block Editor.js made on its own is not the page\'s: it is taken out again', async () => {
    const session = page()
    const holder = await mount(session)
    const heads = session.heads()
    mounted?.editor.blocks.insert('pageKind_image', { kind: 'image', attrs: {}, text: '' }, undefined, 1, false)
    mounted?.flush()
    expect(session.heads()).toEqual(heads)
    expect(drawn(holder)).toEqual(['p', 'img'])
  })
})

describe('an ingested projection marker', () => {
  test("shows the body it was ingested with, as the server's Markdown export does", () => {
    const marker = JSON.stringify({ class: 'projection', static: 'The quoted body' })
    expect(projectionStatic(marker)).toBe('The quoted body')
    expect(projectionStatic('{"class":"other","static":"x"}')).toBeUndefined()
    expect(projectionStatic('not json')).toBeUndefined()
    expect(projectionStatic(null)).toBeUndefined()
    const drawn = new UnknownBlockTool({ data: { kind: 'proj.thread', text: 'fallback', payload: marker } }).render()
    expect(drawn.textContent).toContain('The quoted body')
    expect(drawn.textContent).not.toContain('fallback')
    const plain = new UnknownBlockTool({ data: { kind: 'x-widget', text: 'its text', payload: '{}' } }).render()
    expect(plain.textContent).toContain('its text')
  })
})

describe('creating a block with an immutable field', () => {
  test('sets it in the change that creates the block, and never after', () => {
    const session = page()
    const source = JSON.stringify({ type: 'document', id: 'd2' })
    session.insertBlock('tx', 'transclusion', capabilities, { attrs: { source }, after: 'p' })
    expect(blockView(session.doc, 'tx')).toMatchObject({ kind: 'transclusion', attrs: { source } })
    expect(() => session.setAttrs('tx', { source: JSON.stringify({ type: 'document', id: 'd3' }) }, capabilities)).toThrow(
      PageEditError,
    )
    expect(blockView(session.doc, 'tx').attrs.source).toBe(source)
  })
})

/** A field that writes on every keystroke, through the binding, as a table cell or an address field would. */
class TypingTool {
  static get isReadOnlySupported() {
    return true
  }
  static built = 0
  private readonly id: string
  private readonly data: CaptionData
  private readonly write: (id: string, attrs: Record<string, unknown>) => void

  constructor({ data, block, config }: { data: CaptionData; block: { id: string }; config: { write: TypingTool['write'] } }) {
    TypingTool.built += 1
    this.id = block.id
    this.data = data
    this.write = config.write
  }

  render(): HTMLElement {
    const input = document.createElement('input')
    input.className = 'typing'
    input.value = String(this.data.attrs.caption ?? '')
    input.addEventListener('input', () => this.write(this.id, { caption: input.value }))
    return input
  }

  save(): CaptionData {
    return this.data
  }
}

describe('a kind tool that writes as the person types', () => {
  test('keeps its element, focus and caret across its own writes; an undo still redraws it', async () => {
    const session = page()
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      onError: (error) => reported.push(error),
      kindTools: {
        image: {
          class: TypingTool,
          config: {
            write: (id: string, attrs: Record<string, unknown>) => mounted!.writeAttrs(id, attrs, capabilities),
          },
        },
      },
    })
    const field = () => holder.querySelector<HTMLInputElement>('.ce-block[data-id="img"] input.typing')
    const input = field()!
    const built = TypingTool.built
    input.focus()
    for (const value of ['A cat!', 'A cat!!']) {
      input.value = value
      input.setSelectionRange(value.length, value.length)
      // A browser reports typing as an InputEvent; Editor.js's block reads a plain Event as a list of DOM
      // mutations and throws, after the test has ended, into whichever file runs next.
      input.dispatchEvent(new InputEvent('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    expect(blockView(session.doc, 'img').attrs.caption).toBe('A cat!!')
    expect(field()).toBe(input)
    expect(TypingTool.built).toBe(built)
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe('A cat!!'.length)
    // The page then changes under the tool: it is drawn from the page again.
    session.undo()
    for (let tries = 0; tries < 20 && field()?.value !== 'A cat!'; tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(field()?.value).not.toBe('A cat!!')
    expect(TypingTool.built).toBeGreaterThan(built)
  })

  test('keeps it when the change is delivered after the write returns (inside a batch)', async () => {
    const session = page()
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      onError: (error) => reported.push(error),
      kindTools: {
        image: {
          class: TypingTool,
          config: {
            // The batch emits the change at its end, after `writeAttrs` has returned.
            write: (id: string, attrs: Record<string, unknown>) =>
              session.batch('typing', () => mounted!.writeAttrs(id, attrs, capabilities)),
          },
        },
      },
    })
    const input = holder.querySelector<HTMLInputElement>('.ce-block[data-id="img"] input.typing')!
    const built = TypingTool.built
    input.focus()
    input.value = 'A cat?'
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(blockView(session.doc, 'img').attrs.caption).toBe('A cat?')
    expect(TypingTool.built).toBe(built)
    expect(holder.querySelector('.ce-block[data-id="img"] input.typing')).toBe(input)
    expect(document.activeElement).toBe(input)
  })
})
