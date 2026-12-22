// SOURCING: ./page-click and ./note-page-editor over the test pages server (the same open path kind-views.test
// uses). A page can come from other people and agents, so a link in it is drawn and followed only when
// `safeHref` says its address is one the page may open.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, createPage, setMark } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import {
  closeEngineDocuments as closePageDocuments,
  openEngineDocument as openPageDocument,
} from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'

const DOCUMENT = 'note-click'
const ADDRESSES = [
  'javascript:alert(document.cookie)',
  'java\nscript:alert(1)',
  ' JAVASCRIPT:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
]

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => database,
        }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}

/** One paragraph per address, the whole word `link` carrying it, then one safe link. */
function page() {
  return A.change(createPage('seed'), (doc) => {
    ADDRESSES.forEach((address, index) => {
      createBlock(
        doc,
        `bad${index}`,
        { kind: 'paragraph', text: 'link' },
        null,
        { at: 'last' },
      )
      setMark(doc, `bad${index}`, 0, 4, 'link', address, 'none')
    })
    createBlock(doc, 'good', { kind: 'paragraph', text: 'link' }, null, {
      at: 'last',
    })
    setMark(doc, 'good', 0, 4, 'link', 'https://a.example/x', 'none')
  })
}

function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: 'Body',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: false,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

async function open() {
  const server = pagesServer({ documentId: DOCUMENT, page: page() })
  const { container } = await render(
    <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />,
  )
  await waitFor(() => container.querySelector('.ce-block[data-id="good"] a'))
  return container
}

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

const press = (target: Element, type: 'click' | 'auxclick', button: number) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
  })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

describe('links in a note another person wrote', () => {
  test('an address the page does not open is drawn as text with its address, never as a link', async () => {
    const container = await open()
    for (let index = 0; index < ADDRESSES.length; index += 1) {
      const block = container.querySelector(`.ce-block[data-id="bad${index}"]`)!
      expect(block.querySelector('a[href]')).toBeNull()
      const blocked = block.querySelector('a[data-blocked-href]')!
      expect(blocked.getAttribute('data-blocked-href')).toBe(ADDRESSES[index]!)
      expect(blocked.textContent).toBe('link')
    }
    expect(
      container
        .querySelector('.ce-block[data-id="good"] a')
        ?.getAttribute('href'),
    ).toBe('https://a.example/x')
  })

  test('a click or a middle click on one opens nothing, and a good link still opens in a new tab', async () => {
    const container = await open()
    const open_ = spyOn(window, 'open').mockImplementation(() => null)
    try {
      for (let index = 0; index < ADDRESSES.length; index += 1) {
        const blocked = container.querySelector(
          `.ce-block[data-id="bad${index}"] a`,
        )!
        press(blocked, 'click', 0)
        press(blocked, 'auxclick', 1)
      }
      expect(open_).not.toHaveBeenCalled()

      // An anchor that got an unsafe href from somewhere else (another surface, pasted markup) is held too.
      const block = container.querySelector(
        '.ce-block[data-id="bad0"] .ce-paragraph',
      )!
      const stray = document.createElement('a')
      stray.setAttribute('href', ADDRESSES[0]!)
      stray.textContent = 'stray'
      block.append(stray)
      expect(press(stray, 'click', 0).defaultPrevented).toBe(true)
      expect(press(stray, 'auxclick', 1).defaultPrevented).toBe(true)
      expect(open_).not.toHaveBeenCalled()

      const good = container.querySelector('.ce-block[data-id="good"] a')!
      expect(press(good, 'click', 0).defaultPrevented).toBe(true)
      expect(open_).toHaveBeenCalledWith(
        'https://a.example/x',
        '_blank',
        'noopener,noreferrer',
      )
    } finally {
      open_.mockRestore()
    }
  })
})
