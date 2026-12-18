// SOURCING: bun:test over the template catalog; pure, no React.
import { expect, test } from 'bun:test'
import { PAGE_SCHEMA, pageText, parsePage } from './contract'
import { findCycle } from './connections'
import {
  BUILTIN_TEMPLATES,
  CODE_TEMPLATE,
  CODING_TEMPLATE,
  INDEX_TEMPLATE,
  MODE_PAGES,
  isPageMode,
  isTemplatePath,
  modePagePath,
  modeTemplatePage,
  pageFromTemplate,
  resolvePageMode,
} from './templates'

test('every built-in template is a page file that parses, with no value cycle', () => {
  for (const template of BUILTIN_TEMPLATES) {
    const page = pageFromTemplate(template, template.title)
    const path = `Pages/${template.title}.page.json`
    expect(parsePage(path, pageText(page))).toEqual(page)
    expect(findCycle(page.layout)).toBeUndefined()
  }
})

test('a page from a template is a copy: changing it leaves the template as it was', () => {
  const before = JSON.stringify(INDEX_TEMPLATE.layout)
  const page = pageFromTemplate(INDEX_TEMPLATE, 'Desk')
  page.layout.content.length = 0
  expect(JSON.stringify(INDEX_TEMPLATE.layout)).toBe(before)
  expect(page).toMatchObject({
    schema: PAGE_SCHEMA,
    title: 'Desk',
    pinned: false,
  })
  expect(pageFromTemplate(undefined, 'Blank').layout).toEqual({
    root: { props: {} },
    content: [],
  })
})

test('templates are page files directly in Templates; modes are pages in Modes', () => {
  expect(isTemplatePath('Templates/Desk.page.json')).toBe(true)
  expect(isTemplatePath('Templates/old/Desk.page.json')).toBe(false)
  expect(isTemplatePath('Pages/Desk.page.json')).toBe(false)
  expect(isTemplatePath('Templates/Desk.md')).toBe(false)
  expect(modePagePath('index')).toBe('Modes/index.page.json')
  expect(modePagePath('code')).toBe('Modes/code.page.json')
  expect(isPageMode('code')).toBe(true)
  expect(resolvePageMode('ide')).toBe('code')
  expect(isPageMode('chat')).toBe(false)
  expect(isPageMode('constructor')).toBe(false)
  for (const mode of Object.keys(MODE_PAGES) as Array<keyof typeof MODE_PAGES>)
    expect(modeTemplatePage(mode).title).toBe(MODE_PAGES[mode].title)
})

// Code mode is an actual saved composition of individual panels (Conversation
// beside tabbed Review, Editor, Files, and Terminal) over the shared workspace
// runtime, with explicit event routes and no nested monolithic app or legacy
// agent-terminal drawer.
test("Code mode's built-in arrangement composes Conversation with Review, Editor, Files, and Terminal panels", () => {
  expect(MODE_PAGES.code.template).toBe(CODE_TEMPLATE)
  expect(CODING_TEMPLATE).toBe(CODE_TEMPLATE)
  expect(CODE_TEMPLATE.layout.root.props).toMatchObject({ fill: true })
  const [split] = CODE_TEMPLATE.layout.content
  expect(split).toMatchObject({
    type: 'theorem.split',
    props: {
      first: [{ type: 'theorem.conversation', props: { id: 'conversation' } }],
      second: [
        {
          type: 'theorem.tabs',
          props: {
            id: 'code-panels',
            labelA: 'Review',
            labelB: 'Editor',
            labelC: 'Files',
            labelD: 'Terminal',
            tabA: [
              {
                type: 'theorem.code.review',
                props: {
                  id: 'review',
                  on: {
                    added: [
                      { to: { instance: 'conversation', action: 'attach' } },
                    ],
                    editFile: [{ to: { instance: 'editor', action: 'open' } }],
                  },
                },
              },
            ],
            tabB: [
              {
                type: 'theorem.code.editor',
                props: {
                  id: 'editor',
                  on: {
                    added: [
                      { to: { instance: 'conversation', action: 'attach' } },
                    ],
                  },
                },
              },
            ],
            tabC: [
              {
                type: 'theorem.code.files',
                props: {
                  id: 'files',
                  on: {
                    opened: [{ to: { instance: 'editor', action: 'open' } }],
                  },
                },
              },
            ],
            tabD: [
              {
                type: 'theorem.code.terminal',
                props: { id: 'terminal' },
              },
            ],
          },
        },
      ],
    },
  })
  expect(CODE_TEMPLATE.layout.content).toHaveLength(1)
  expect(JSON.stringify(CODE_TEMPLATE.layout)).not.toContain(
    '"theorem.terminal"',
  )
})
