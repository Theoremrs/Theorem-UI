// A host's preview beside a code block (`tools: { pageCode: { config: { preview } } }`), on a real
// Editor.js 2.31.7 in happy-dom: drawn with the block's language and text, drawn again after the text
// changes from anywhere, and never read back into the page.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import * as A from '@automerge/automerge'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, createBlock, createPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import type { CodePreview } from '../src/tools.ts'

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('a code block preview', () => {
  test('is drawn from the language and text, again after a change, and is never the page', async () => {
    const session = new PageSession(
      A.change(createPage('host'), (doc) => {
        createBlock(doc, 'c', { kind: 'code', text: 'graph TD', attrs: { language: 'mermaid' } }, null, { at: 'last' })
      }),
    )
    const calls: Array<[string, string]> = []
    const preview: CodePreview = (language, text, into) => {
      calls.push([language, text])
      into.textContent = language === 'mermaid' ? `diagram of ${text}` : ''
    }
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      tools: { pageCode: { config: { preview } } },
    })
    const box = () => holder.querySelector<HTMLElement>('.ce-block[data-id="c"] .page-code-preview')
    expect(calls.at(-1)).toEqual(['mermaid', 'graph TD'])
    expect(box()?.textContent).toBe('diagram of graph TD')

    // Another writer's edit, patched into the code by the binding.
    const agent = new PageSession(A.clone(session.doc, { actor: 'a9e47a' }))
    const since = agent.heads()
    agent.insertText('c', 8, '; A-->B')
    session.importRemote(agent.exportSince(since))
    await wait(400)
    expect(calls.at(-1)).toEqual(['mermaid', 'graph TD; A-->B'])
    expect(box()?.textContent).toBe('diagram of graph TD; A-->B')

    // A language written in place on the code element is drawn too.
    holder.querySelector<HTMLElement>('.ce-block[data-id="c"] pre.page-code')!.dataset.language = 'python'
    await wait(400)
    expect(calls.at(-1)).toEqual(['python', 'graph TD; A-->B'])
    holder.querySelector<HTMLElement>('.ce-block[data-id="c"] pre.page-code')!.dataset.language = 'mermaid'
    await wait(400)

    // The preview is not the block's text: a flush writes nothing.
    const heads = session.heads()
    mounted.flush()
    expect(session.heads()).toEqual(heads)
    expect(blockView(session.doc, 'c').text).toBe('graph TD; A-->B')
  })

  test('is given the lines of a multi-line source, as the page holds them, not the text with the breaks run together', async () => {
    const source = 'graph TD\nA[Start] --> B{Choice}\nB --> C[End]'
    const session = new PageSession(
      A.change(createPage('host'), (doc) => {
        createBlock(doc, 'c', { kind: 'mermaid', text: source }, null, { at: 'last' })
        createBlock(doc, 'm', { kind: 'math', text: 'a\\\\\nb' }, null, { at: 'last' })
      }),
    )
    const calls: Array<[string, string]> = []
    const preview: CodePreview = (language, text) => {
      calls.push([language, text])
    }
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      tools: { pageMermaid: { config: { preview } }, pageMath: { config: { preview } } },
    })
    expect(calls).toContainEqual(['mermaid', source])
    expect(calls).toContainEqual(['math', 'a\\\\\nb'])
  })
})
