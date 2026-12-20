/**
 * Component gallery: real Editor.js consumers of every control, in light and
 * dark, at full and constrained width, for the page and composer profiles.
 * Run with `bun gallery/index.html`.
 */
import EditorJS from '@editorjs/editorjs'
import Header from '@editorjs/header'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

import {
  EditorcnUI,
  createEditorJsController,
  type EditorJsController,
  type EditorJsLike,
  type SurfaceProfile,
} from '../src/index.ts'

const TOOLS = { header: { class: Header as never, inlineToolbar: false } }
const VARIANTS = [
  {
    id: 'paragraph',
    kind: 'paragraph',
    tool: 'paragraph',
    label: 'Text',
    icon: 'paragraph',
    textBearing: true,
  },
  {
    id: 'heading-2',
    kind: 'heading',
    tool: 'header',
    data: { level: 2 },
    label: 'Heading 2',
    icon: 'heading',
    textBearing: true,
  },
  {
    id: 'heading-3',
    kind: 'heading',
    tool: 'header',
    data: { level: 3 },
    label: 'Heading 3',
    icon: 'heading',
    textBearing: true,
  },
]

const PAGE_TEXT = [
  { type: 'header', data: { text: 'A page', level: 2 } },
  {
    type: 'paragraph',
    data: {
      text: 'Select text for the <b>bubble</b>, type <code>/</code> for blocks, or use the handle to move a block. Alt+Shift+↑/↓ moves the focused block.',
    },
  },
  {
    type: 'paragraph',
    data: {
      text: 'Emoji 👍🏽, combining é, and <a href="https://example.com/">a link</a> keep their offsets.',
    },
  },
]

function useEditor(
  blocks: { type: string; data: Record<string, unknown> }[],
  profile: SurfaceProfile,
) {
  const holder = useRef<HTMLDivElement>(null)
  const [controller, setController] = useState<EditorJsController | null>(null)
  useEffect(() => {
    if (holder.current === null) return
    const editor = new EditorJS({
      holder: holder.current,
      tools: TOOLS,
      data: { blocks },
      minHeight: 0,
    })
    let made: EditorJsController | null = null
    void editor.isReady.then(() => {
      made = createEditorJsController({
        editor: editor as unknown as EditorJsLike,
        holder: holder.current!,
        documentId: profile.id,
        profile,
        variants: VARIANTS,
      })
      setController(made)
    })
    return () => {
      made?.dispose()
      editor.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return { holder, controller }
}

function Card({
  title,
  note,
  narrow,
  children,
}: {
  title: string
  note: string
  narrow?: boolean
  children: ReactNode
}) {
  return (
    <section className="gallery-card" data-narrow={narrow ? '' : undefined}>
      <h2>{title}</h2>
      <p className="note">{note}</p>
      {children}
    </section>
  )
}

function PageExample({ narrow = false }: { narrow?: boolean }) {
  const { holder, controller } = useEditor(PAGE_TEXT, {
    id: narrow ? 'page-narrow' : 'page',
  })
  return (
    <Card
      title={narrow ? 'Page profile, constrained width' : 'Page profile'}
      note="Explicit toolbar, selection bubble, slash insert menu, block handle and keyboard reorder."
      narrow={narrow}
    >
      {controller && (
        <EditorcnUI controller={controller}>
          <EditorcnUI.Toolbar>
            <EditorcnUI.BlockType />
            <EditorcnUI.Separator />
            <EditorcnUI.Group
              group="mark"
              label="Marks"
              exclude={['mark:clear']}
            />
            <EditorcnUI.Link />
            <EditorcnUI.Separator />
            <EditorcnUI.Overflow groups={['structure']} />
          </EditorcnUI.Toolbar>
          <EditorcnUI.BubbleMenu />
          <EditorcnUI.InsertMenu />
          <EditorcnUI.BlockHandle />
          <EditorcnUI.Shortcuts />
        </EditorcnUI>
      )}
      <div ref={holder} className="gallery-editor" />
    </Card>
  )
}

function ComposerExample() {
  const { holder, controller } = useEditor(
    [
      {
        type: 'paragraph',
        data: { text: 'A compact draft: select text to format it.' },
      },
    ],
    {
      id: 'composer',
      groups: ['mark', 'link'],
      marks: ['bold', 'italic', 'strike', 'code', 'link'],
    },
  )
  return (
    <Card
      title="Composer profile"
      note="No permanent toolbar: the bubble offers bold, italic, strike, code and link only."
    >
      {controller && (
        <EditorcnUI controller={controller} variant="compact">
          <EditorcnUI.BubbleMenu sections={['mark', 'link']} />
          <EditorcnUI.Shortcuts />
        </EditorcnUI>
      )}
      <div ref={holder} className="gallery-editor gallery-composer" />
    </Card>
  )
}

function Gallery() {
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system')
  useEffect(() => {
    if (theme === 'system')
      document.documentElement.removeAttribute('data-theme')
    else document.documentElement.dataset.theme = theme
  }, [theme])
  return (
    <>
      <header className="gallery-header">
        <h1 style={{ margin: 0, fontSize: '1.125rem' }}>editorjs-cn gallery</h1>
        <label>
          Theme{' '}
          <select
            value={theme}
            onChange={(event) => setTheme(event.target.value as typeof theme)}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </header>
      <main className="gallery-grid">
        <PageExample />
        <ComposerExample />
        <PageExample narrow />
      </main>
    </>
  )
}

createRoot(document.getElementById('gallery')!).render(<Gallery />)
