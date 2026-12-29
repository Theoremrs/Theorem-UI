// Callout, math and mermaid on the page, against the captured registration: a callout's text is edited like
// prose and its tone is an attribute a picker writes; a formula and a diagram are literal source with the
// host's drawing beside them. A registration without these kinds never offers them.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { PAGE_KIND_TOOLS, mountPage } from '../src/binding.ts'
import type { EditorFactory, EditorLike, MountPageOptions, PageBinding } from '../src/binding.ts'
import { blockView, loadPage, marksOf } from '../src/page.ts'
import { editorBlock } from '../src/projection.ts'
import { pageCapabilities } from '../src/capabilities.ts'
import type { RegistrationLike } from '../src/capabilities.ts'
import { PageSession } from '../src/session.ts'
import { CALLOUT_TONES, kindForTool, literalTool, toolFor } from '../src/tools.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const capabilities = pageCapabilities(registration)

let mounted: PageBinding | undefined
const reported: unknown[] = []
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
  reported.length = 0
})

async function mount(session: PageSession, options: Partial<MountPageOptions> = {}) {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({
    session,
    holder,
    EditorJS: EditorJS as unknown as EditorFactory,
    capabilities,
    onError: (error) => reported.push(error),
    ...options,
  })
  return { holder, binding: mounted }
}
const blockOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"]`) as HTMLElement
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 50 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(check()).toBe(true)
}

function seeded() {
  const session = new PageSession(loadPage(bytes, 'person'))
  session.createBlock('call', { kind: 'callout', text: 'Mind the gap', attrs: { tone: 'warning' } }, null, { at: 'last' })
  session.setMark('call', 0, 4, 'bold', true, 'after')
  session.createBlock('form', { kind: 'math', text: 'a < b' }, null, { at: 'last' })
  session.createBlock('diag', { kind: 'mermaid', text: 'graph TD; A-->B' }, null, { at: 'last' })
  return session
}

describe('the registered Notes kinds', () => {
  test('each text kind the registry declares has a tool, literal exactly when it admits no marks', () => {
    const declared = [...capabilities.kinds.values()].filter((kind) => kind.textBearing)
    expect(declared.map((kind) => kind.kind).filter((kind) => toolFor(kind) === 'pageUnknown')).toEqual([])
    for (const kind of declared) {
      expect([kind.kind, literalTool(toolFor(kind.kind))]).toEqual([kind.kind, kind.marks.length === 0])
      expect(kindForTool(toolFor(kind.kind))).toBe(kind.kind)
    }
    // The tones are the registry's own, in its order (its tune lists them).
    const callout = registration.blocks.find((block) => block.kind === 'callout') as unknown as { tunes: unknown }
    const named = [...JSON.stringify(callout.tunes).matchAll(/"value":"([a-z]+)"/g)].map((match) => match[1])
    expect(named).toEqual([...CALLOUT_TONES])
  })

  test('draw from the page: marked callout text with its tone, literal formula and diagram', () => {
    const session = seeded()
    const drawn = (id: string) => editorBlock(blockView(session.doc, id), marksOf(session.doc, id))
    expect(drawn('call')).toEqual({ id: 'call', type: 'pageCallout', data: { text: '<b>Mind</b> the gap', tone: 'warning' } })
    expect(drawn('form')).toEqual({ id: 'form', type: 'pageMath', data: { text: 'a &lt; b' } })
    expect(drawn('diag').type).toBe('pageMermaid')
  })

  test("typing in a callout writes its text, never its tone's name", async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    const text = blockOf(holder, 'call').querySelector<HTMLElement>('.page-callout__text') as HTMLElement
    text.innerHTML = '<b>Mind</b> the wide gap'
    binding.flush()
    expect(blockView(session.doc, 'call').text).toBe('Mind the wide gap')
    expect(marksOf(session.doc, 'call')).toMatchObject([{ name: 'bold', start: 0, end: 4 }])
    expect(blockView(session.doc, 'call').attrs.tone).toBe('warning')
  })

  test('the tone picker writes the attribute as one undo step, and an undo redraws it', async () => {
    const session = seeded()
    const { holder } = await mount(session)
    const picker = () => blockOf(holder, 'call').querySelector<HTMLSelectElement>('select.page-callout__tone')
    expect(picker()?.value).toBe('warning')
    expect([...(picker()?.options ?? [])].map((option) => option.value)).toEqual([...CALLOUT_TONES])
    ;(picker() as HTMLSelectElement).value = 'tip'
    picker()?.dispatchEvent(new Event('change', { bubbles: true }))
    expect(blockView(session.doc, 'call').attrs.tone).toBe('tip')
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'call').attrs.tone).toBe('warning')
    await until(() => picker()?.value === 'warning')
    expect(blockView(session.doc, 'call').text).toBe('Mind the gap')
    expect(reported).toEqual([])
  })

  test('a tone this client does not name is kept and shown until another is chosen', async () => {
    const session = seeded()
    session.setAttrs('call', { tone: 'danger' }, capabilities)
    const { holder } = await mount(session)
    expect(blockOf(holder, 'call').querySelector<HTMLSelectElement>('select')?.value).toBe('danger')
    mounted?.flush()
    expect(blockView(session.doc, 'call').attrs.tone).toBe('danger')
  })

  test('read-only, and without a registration, the tone is words and not a control', async () => {
    const readOnly = await mount(seeded(), { readOnly: true })
    expect(blockOf(readOnly.holder, 'call').querySelector('select')).toBeNull()
    expect(blockOf(readOnly.holder, 'call').querySelector('.page-callout__tone')?.textContent).toBe('Warning')
    mounted?.destroy()
    const bare = await mount(seeded(), { capabilities: undefined })
    expect(blockOf(bare.holder, 'call').querySelector('select')).toBeNull()
  })

  test('a formula and a diagram are drawn beside their source, which stays the only text', async () => {
    const asked: Array<[string, string]> = []
    const preview = (language: string, text: string, into: HTMLElement) => {
      asked.push([language, text])
      into.textContent = `drawn ${language}`
    }
    const session = seeded()
    const { holder, binding } = await mount(session, {
      tools: { pageMath: { config: { preview } }, pageMermaid: { config: { preview } } },
    })
    // Editor.js also makes each tool once with no data, for its conversion menu.
    expect(asked.filter(([, text]) => text !== '')).toEqual([
      ['math', 'a < b'],
      ['mermaid', 'graph TD; A-->B'],
    ])
    const source = blockOf(holder, 'form').querySelector<HTMLElement>('pre') as HTMLElement
    expect(source.getAttribute('aria-label')).toBe('Formula, in LaTeX')
    source.textContent = 'a^2'
    binding.flush()
    expect(blockView(session.doc, 'form').text).toBe('a^2')
    await until(() => asked.some(([, text]) => text === 'a^2'))
    expect(blockView(session.doc, 'form').text).toBe('a^2')
  })

  test('code becomes a formula and a paragraph a callout, each keeping its block and one undo away', async () => {
    const session = seeded()
    session.createBlock('k', { kind: 'code', text: 'x', attrs: { language: 'tex' } }, null, { at: 'last' })
    const { holder } = await mount(session)
    session.changeKind('k', 'math', capabilities)
    expect(blockOf(holder, 'k').querySelector('pre')?.getAttribute('aria-label')).toBe('Formula, in LaTeX')
    session.changeKind('a', 'callout', capabilities)
    expect(blockOf(holder, 'a').querySelector<HTMLSelectElement>('select')?.value).toBe('note')
    session.undo()
    expect(blockOf(holder, 'a').querySelector('.page-callout')).toBeNull()
    expect(reported).toEqual([])
  })

  test('a registration without these kinds offers none of them; one with them offers all', async () => {
    const offered = async (options: Partial<MountPageOptions>) => {
      let tools: Record<string, { toolbox?: unknown }> = {}
      class Spy {
        constructor(config: Record<string, unknown>) {
          tools = config.tools as typeof tools
          return new (EditorJS as unknown as EditorFactory)(config) as unknown as Spy & EditorLike
        }
      }
      await mount(seeded(), { EditorJS: Spy as unknown as EditorFactory, ...options })
      mounted?.destroy()
      mounted = undefined
      return PAGE_KIND_TOOLS.filter((name) => tools[name]?.toolbox !== false).map(kindForTool)
    }
    const added = ['toggle', 'callout', 'math', 'mermaid']
    const before = pageCapabilities({ blocks: registration.blocks.filter((block) => !added.includes(block.kind)) })
    expect(await offered({})).toEqual(expect.arrayContaining(added))
    for (const options of [{ capabilities: before }, { capabilities: undefined }])
      expect((await offered(options)).filter((kind) => added.includes(kind))).toEqual([])
  })
})
