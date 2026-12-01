// SOURCING: @chenglou/pretext (prepare once, layout at the note's width) for
// each margin note's height without reflow, margin-layout's stackNotes to
// keep notes level with their passages, React portals into the markup
// plugin's inline widgets, zustand's useStore over the editor's markup host,
// ResizeObserver for the width that decides margin or inline, ui/button;
// lib/objects useObjectEntry and useOpenObject for the object a note links to,
// and the notes tools' store to bring Explore forward on it.
//
// On the document screen an ask's reply appears where it was asked: beside
// its passage in the right margin when the panel has room, under the
// passage's block when it has not. The agent's comments are notes of their
// own; its highlights and edits mark the text, and its edits are made in the
// note at once, as one undoable step. A connection is a comment that names an
// object in the person's graph; a person's note may link one too.
//
// A Notes page (variant `notes`) draws the same margin as the Paper reference
// does (docs/plans/notes-redesign/PAPER-REFERENCE-2026-11-28.md, artboard 01):
// a Marginalia column beside a fixed reading column, the person's own notes
// and Theorem's in their own tints, lucide's Sparkles marking Theorem's. The
// page's Style can hide it, and its highlights with it.
import { clearCache, layout, prepare } from '@chenglou/pretext'
import { Sparkles } from 'lucide-react'
import type { EditorView } from '@milkdown/kit/prose/view'
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import { useClosedTools } from '@/components/notes/notes-tools'
import { useOpenObject } from '@/components/objects/object-actions'
import { Button } from '@/components/ui/button'
import { useDocumentAsks } from '@/lib/documents/ask-store'
import type { Ask } from '@/lib/documents/ask-store'
import { askAbout, resumeAsks, stopAsk } from '@/lib/documents/asks'
import type { AskedNote } from '@/lib/documents/asks'
import {
  NOTE,
  NOTE_TEXT_WIDTH,
  noteHeight,
  PAPER_NOTE,
  paperNoteHeight,
  paperTextWidth,
  stackNotes,
} from '@/lib/documents/margin-layout'
import type { NoteText } from '@/lib/documents/margin-layout'
import { linkedRef } from '@/lib/documents/marks'
import type { Mark } from '@/lib/documents/marks'
import { useObjectEntry } from '@/lib/objects/graph'
import { useClassRegistry } from '@/lib/objects/register'
import { replyBlocks } from '@/lib/documents/note-text'
import { cn } from '@/lib/utils'
import {
  madeEdits,
  markSummary,
  markupItems,
  movedQuotes,
  pendingEdits,
} from './ask-items'
import { AskMenu, AskPopover } from './ask-popover'
import {
  applyEdits,
  editShows,
  markupKey,
  revertEdits,
  setMarkup,
} from './markup'
import type { MarkupHost } from './markup-host'
import { plainText, quotedExcerpt } from './selection'

/** The note being read, less its text, which is taken when an ask is made. */
export type NoteRef = Omit<
  AskedNote,
  'text' | 'projectId' | 'documentSource'
> & {
  projectId: string | undefined
  captureDocument?: () => NonNullable<AskedNote['documentSource']>
}

const EMPTY: readonly Ask[] = []
const GAP = 8
/** The prose column's narrowest, padding included, beside a margin. */
const PROSE_MIN = 544
/** The margin column: its notes and the space either side. */
const MARGIN = NOTE.width + 32
/**
 * A Notes page beside its margin (Paper, artboard 01): the reading column's
 * lead, its narrowest, the gap to the margin and the margin's own edge.
 */
const PAPER_LEAD = 60
const PAPER_PROSE_MIN = 560
const PAPER_GAP = 36
const PAPER_EDGE = 30
/** The margin's head (8px down, a 16px line) and the 12px under it. */
const PAPER_HEAD = 36

type Fonts = { body: string; strong: string; small: string }

/** The note's font, once its faces have loaded, so pretext measures them. */
function useNoteFonts(paper: boolean, frame: HTMLElement | null) {
  const [fonts, setFonts] = useState<Fonts>()
  useEffect(() => {
    if (paper && !frame) return
    let live = true
    // Notes' faces are set on its workspace, around the frame.
    const family = (
      paper
        ? getComputedStyle(frame!).getPropertyValue('--font-notes-body')
        : ''
    ).trim()
    const fallback = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-sans')
      .trim()
    // A document without a FontFaceSet (a test's DOM) measures at once.
    const faces = document.fonts as FontFaceSet | undefined
    void (faces ? faces.ready : Promise.resolve()).then(() => {
      if (!live) return
      clearCache()
      const face = family || fallback
      setFonts(
        paper
          ? {
              body: `400 14px ${face}`,
              strong: `700 12px ${face}`,
              small: `400 11px ${face}`,
            }
          : {
              body: `400 13px ${face}`,
              strong: `600 13px ${face}`,
              small: `400 13px ${face}`,
            },
      )
    })
    return () => {
      live = false
    }
  }, [paper, frame])
  return fonts
}

/** Bumps whenever the frame or the prose changes size, so anchors move. */
function useResized(frame: HTMLElement | null, view: EditorView | undefined) {
  const [size, setSize] = useState({ width: 0, tick: 0 })
  useLayoutEffect(() => {
    if (!frame) return
    const observer = new ResizeObserver(() =>
      setSize((s) => ({ width: frame.clientWidth, tick: s.tick + 1 })),
    )
    observer.observe(frame)
    if (view) observer.observe(view.dom)
    return () => observer.disconnect()
  }, [frame, view])
  return size
}

type Edit = Extract<Mark, { kind: 'edit' }>

/** What an ask's note says while it has no reply, or after it ends badly. */
function statusLine(ask: Ask, hasReply: boolean) {
  if (ask.status === 'failed')
    return `Failed: ${ask.error ?? 'the reply did not finish.'}`
  if (hasReply) return undefined
  if (ask.status === 'running') return 'Thinking…'
  if (ask.status === 'queued') return 'Waiting for the reply before it…'
  if (ask.status === 'stopped') return 'Stopped.'
  return undefined
}

type Note = {
  id: string
  ask: Ask
  /** A comment's or a connection's mark, for a note of its own. */
  comment?: Extract<Mark, { kind: 'comment' | 'connection' }>
  /** The object the note links to, as the library names it. */
  link?: string
  text: NoteText
  status?: string
}

function notesOf(asks: readonly Ask[], found: ReadonlySet<string>): Note[] {
  return asks.flatMap((ask) => {
    const blocks = replyBlocks(ask.reply)
    const status = statusLine(ask, blocks.length > 0)
    const note: Note = {
      id: ask.id,
      ask,
      status,
      link: ask.link,
      text: {
        question: ask.question || undefined,
        blocks: status ? [...blocks, status] : blocks,
        summary: markSummary(ask, found) || undefined,
        link: !!ask.link,
        actions: true,
      },
    }
    const comments = ask.marks.flatMap((mark): Note[] => {
      if (!found.has(mark.markId)) return []
      if (mark.kind === 'comment')
        return [
          {
            id: mark.markId,
            ask,
            comment: mark,
            text: { blocks: replyBlocks(mark.body) },
          },
        ]
      if (mark.kind === 'connection')
        return [
          {
            id: mark.markId,
            ask,
            comment: mark,
            link: linkedRef(mark.object),
            text: {
              blocks: replyBlocks(mark.body),
              summary: 'Suggested connection',
              link: true,
              actions: true,
            },
          },
        ]
      return []
    })
    return [note, ...comments]
  })
}

/** What a note's actions do: stop, undo, reapply, retry and dismiss its ask. */
function useNoteActions(ask: Ask, view: EditorView, file: NoteRef) {
  const made = madeEdits(ask)
  const showing = made.filter((edit) => editShows(view.state, edit))
  const running = ask.status === 'running' || ask.status === 'queued'
  const store = useDocumentAsks.getState()

  const undo = () => {
    revertEdits(showing)(view.state, view.dispatch)
    for (const edit of showing)
      store.setEdit(file.key, ask.id, edit.markId, 'undone')
  }
  const reapply = () => {
    const near = markupKey.getState(view.state)?.ranges.get(ask.id)?.from
    const { applied, missing } = applyEdits(made, near)(
      view.state,
      view.dispatch,
    )
    for (const id of applied) store.setEdit(file.key, ask.id, id, 'applied')
    for (const id of missing) store.setEdit(file.key, ask.id, id, 'missing')
  }
  const retry = () => {
    if (!file.projectId) return
    const passage = ask.quotes?.[ask.id] ?? ask.passage
    askAbout(
      {
        ...file,
        projectId: file.projectId,
        text: plainText(view.state.doc),
        documentSource: file.captureDocument?.(),
      },
      ask.question,
      quotedExcerpt(view.state, passage, ask.part),
      passage,
      ask.sendKey,
    )
    store.dismiss(file.key, ask.id)
  }
  const dismiss = () => {
    if (running) stopAsk(file.key, ask.id)
    store.dismiss(file.key, ask.id)
  }
  return { made, showing, running, undo, reapply, retry, dismiss }
}

function NoteBody({
  note,
  view,
  file,
  active,
  onActivate,
  onReply,
}: {
  note: Note
  view: EditorView
  file: NoteRef
  active: boolean
  onActivate: () => void
  /** Asks a follow-up on the note's passage, in its conversation; absent where nothing can be asked. */
  onReply?: (at: { x: number; y: number }) => void
}) {
  const { ask, comment, text, status } = note
  const { made, showing, running, undo, reapply, retry, dismiss } =
    useNoteActions(ask, view, file)
  const explore = useExplore()

  return (
    <article
      data-note={note.id}
      data-active={active || undefined}
      className={cn('theorem-margin-note', comment && 'is-comment')}
      style={{ padding: NOTE.pad, borderWidth: NOTE.border }}
      onClick={onActivate}
    >
      {text.question && (
        <h3 style={{ marginBottom: NOTE.gapQuestion }}>{text.question}</h3>
      )}
      {text.blocks.map((block, i) => (
        <p
          key={i}
          className={cn(block === status && 'is-status')}
          style={{ marginTop: i ? NOTE.gapParagraph : 0 }}
        >
          {block}
        </p>
      ))}
      {text.summary && (
        <p className="theorem-note-summary" style={{ marginTop: NOTE.gapRow }}>
          {text.summary}
        </p>
      )}
      {note.link && (
        <NoteLink
          objectRef={note.link}
          className="theorem-note-link"
          style={{ marginTop: NOTE.gapRow, height: NOTE.actions }}
        />
      )}
      {text.actions && comment && note.link && (
        <div
          className="theorem-note-actions"
          style={{ marginTop: NOTE.gapRow, height: NOTE.actions }}
        >
          <Button size="xs" variant="ghost" onClick={() => explore(note.link!)}>
            Explore connection
          </Button>
          {onReply && (
            <Button
              size="xs"
              variant="ghost"
              onClick={(event) => onReply(below(event.currentTarget))}
            >
              Reply
            </Button>
          )}
        </div>
      )}
      {text.actions && !comment && (
        <div
          className="theorem-note-actions"
          style={{ marginTop: NOTE.gapRow, height: NOTE.actions }}
        >
          {running && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => stopAsk(file.key, ask.id)}
            >
              Stop
            </Button>
          )}
          {showing.length > 0 && (
            <Button size="xs" variant="ghost" onClick={undo}>
              Undo changes
            </Button>
          )}
          {!running && made.length > 0 && showing.length === 0 && (
            <Button size="xs" variant="ghost" onClick={reapply}>
              Reapply
            </Button>
          )}
          {(ask.status === 'failed' || ask.status === 'stopped') &&
            file.projectId && (
              <Button size="xs" variant="ghost" onClick={retry}>
                Retry
              </Button>
            )}
          {onReply && ask.status === 'done' && (
            <Button
              size="xs"
              variant="ghost"
              onClick={(event) => onReply(below(event.currentTarget))}
            >
              Reply
            </Button>
          )}
          <span className="flex-1" />
          <Button size="xs" variant="ghost" onClick={dismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </article>
  )
}

/** Opens a connected object beside the page, with Explore following it. */
function useExplore() {
  const open = useOpenObject()
  return (objectRef: string) => {
    open(objectRef, true)
    useClosedTools.getState().show('explore')
  }
}

/** "↗ Title": the object a note links to, opened beside the page. */
function NoteLink({
  objectRef,
  className,
  style,
}: {
  objectRef: string
  className: string
  style: CSSProperties
}) {
  const { registry } = useClassRegistry()
  const { entry, isPending } = useObjectEntry(registry, objectRef)
  const open = useOpenObject()
  const title = entry?.title ?? (isPending ? '' : 'Not found')
  return (
    <button
      type="button"
      className={className}
      style={style}
      disabled={!entry}
      aria-label={entry ? `Open ${entry.title}` : undefined}
      onClick={(event) => {
        event.stopPropagation()
        open(objectRef, true)
      }}
    >
      <span aria-hidden="true">↗</span>
      <span className="min-w-0 truncate">{title}</span>
    </button>
  )
}

/** The point under the note `button` sits in, where a reply to it opens. */
function below(button: HTMLElement) {
  const box = (button.closest('article') ?? button).getBoundingClientRect()
  return { x: box.left, y: box.bottom }
}

/** How long ago a person's note was written, as the Paper reference says it. */
function ago(at: number | undefined) {
  if (at === undefined) return undefined
  const seconds = Math.round((Date.now() - at) / 1000)
  if (seconds < 60) return 'Just now'
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return format.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return format.format(-hours, 'hour')
  return new Date(at).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

/** What heads a Paper note: whose it is and what it is. */
function paperHead(note: Note) {
  if (note.ask.author === 'person')
    return ['Your note', ago(note.ask.at)].filter(Boolean).join(' · ')
  if (note.comment?.kind === 'connection') return 'Theorem · Connection'
  if (note.comment) return 'Theorem · Comment'
  return `Theorem · ${note.ask.question}`
}

/** A note on a Notes page, at the sizes PAPER_NOTE measures it at. */
function PaperNoteBody({
  note,
  view,
  file,
  active,
  onActivate,
  onReply,
}: {
  note: Note
  view: EditorView
  file: NoteRef
  active: boolean
  onActivate: () => void
  /** Asks a follow-up on the note's passage, in its conversation; absent where nothing can be asked. */
  onReply?: (at: { x: number; y: number }) => void
}) {
  const { ask, text, status } = note
  const person = ask.author === 'person'
  const { made, showing, running, undo, reapply, retry, dismiss } =
    useNoteActions(ask, view, file)
  const explore = useExplore()
  const reply = onReply && {
    label: 'Reply',
    run: (button: HTMLElement) => onReply(below(button)),
  }
  const actions: Array<{
    label: string
    run: (button: HTMLElement) => void
  }> = person
    ? [{ label: 'Delete', run: dismiss }]
    : note.comment && note.link
      ? [
          { label: 'Explore connection', run: () => explore(note.link!) },
          ...(reply ? [reply] : []),
        ]
      : [
          ...(running
            ? [{ label: 'Stop', run: () => stopAsk(file.key, ask.id) }]
            : []),
          ...(showing.length > 0 ? [{ label: 'Undo changes', run: undo }] : []),
          ...(!running && made.length > 0 && showing.length === 0
            ? [{ label: 'Reapply', run: reapply }]
            : []),
          ...((ask.status === 'failed' || ask.status === 'stopped') &&
          file.projectId
            ? [{ label: 'Retry', run: retry }]
            : []),
          ...(reply && ask.status === 'done' ? [reply] : []),
          { label: 'Dismiss', run: dismiss },
        ]
  return (
    <article
      data-note={note.id}
      data-active={active || undefined}
      data-author={person ? 'person' : 'agent'}
      className="notes-margin-note"
      style={{
        paddingBlock: PAPER_NOTE.padBlock,
        paddingInline: PAPER_NOTE.padInline,
        borderInlineStartWidth: PAPER_NOTE.rule,
        gap: PAPER_NOTE.gap,
      }}
      onClick={onActivate}
    >
      <h3 style={{ height: PAPER_NOTE.head }}>
        {!person && (
          <Sparkles aria-hidden="true" className="size-[15px] shrink-0" />
        )}
        <span className="min-w-0 truncate">{paperHead(note)}</span>
      </h3>
      {text.blocks.length > 0 && (
        <div
          className="notes-margin-note-body"
          style={{ gap: PAPER_NOTE.gapParagraph }}
        >
          {text.blocks.map((block, i) => (
            <p key={i} className={cn(block === status && 'is-status')}>
              {block}
            </p>
          ))}
        </div>
      )}
      {note.link && (
        <NoteLink
          objectRef={note.link}
          className="notes-margin-note-link"
          style={{ height: PAPER_NOTE.actions }}
        />
      )}
      {text.summary && <p className="notes-margin-note-kind">{text.summary}</p>}
      {text.actions && (
        <div
          className="notes-margin-note-actions"
          style={{ height: PAPER_NOTE.actions }}
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                action.run(event.currentTarget)
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </article>
  )
}

/**
 * The asks of the note in `view`, as the document screen shows them, around
 * the editor in `children`.
 */
export function DocumentMarkup({
  host,
  file,
  readOnly,
  variant = 'document',
  hidden = false,
  children,
}: {
  host: MarkupHost
  file: NoteRef
  readOnly: boolean
  /** `notes`: a Notes page's Marginalia, to the Paper reference. */
  variant?: 'document' | 'notes'
  /** The page's Style hides its marginalia: no notes, no highlights. */
  hidden?: boolean
  children: ReactNode
}) {
  const paper = variant === 'notes'
  const view = useStore(host.store, (s) => s.view)
  // Every update of the view renders the margin again.
  const tick = useStore(host.store, (s) => s.tick)
  const asks = useDocumentAsks((s) => s.asks[file.key] ?? EMPTY)
  const items = useMemo(() => (hidden ? [] : markupItems(asks)), [asks, hidden])
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const { width } = useResized(frame, view)
  const fonts = useNoteFonts(paper, frame)
  const [active, setActive] = useState<string>()
  // A Notes page's margin takes what the reading column leaves, up to Paper's 382.
  const noteWidth = paper
    ? Math.min(
        PAPER_NOTE.width,
        width - PAPER_LEAD - PAPER_PROSE_MIN - PAPER_GAP - PAPER_EDGE,
      )
    : NOTE.width
  const margin =
    !hidden &&
    (paper ? noteWidth >= PAPER_NOTE.minWidth : width >= PROSE_MIN + MARGIN)
  const reserved = paper ? noteWidth + PAPER_GAP + PAPER_EDGE : MARGIN

  useEffect(() => resumeAsks(file.key), [file.key])

  // What the asks show, then the edits not yet made: theirs are found near
  // the passage, so the passages go in first.
  useEffect(() => {
    if (view) view.dispatch(setMarkup(view.state, { items }))
  }, [view, items])
  useEffect(() => {
    if (!view || readOnly) return
    const store = useDocumentAsks.getState()
    for (const ask of asks) {
      const edits: Edit[] = pendingEdits(ask)
      if (!edits.length) continue
      const near = markupKey.getState(view.state)?.ranges.get(ask.id)?.from
      const { applied, missing } = applyEdits(edits, near)(
        view.state,
        view.dispatch,
      )
      for (const id of applied) store.setEdit(file.key, ask.id, id, 'applied')
      for (const id of missing) store.setEdit(file.key, ask.id, id, 'missing')
    }
  }, [view, asks, readOnly, file.key])
  useEffect(() => {
    if (view)
      view.dispatch(
        setMarkup(view.state, { inline: !margin, active: active ?? null }),
      )
  }, [view, margin, active])
  // What an ask shows follows its text: once rewritten, by an edit or the
  // person, it is quoted again as it reads, so it is found after a reload.
  useEffect(() => {
    if (!view || hidden) return
    const store = useDocumentAsks.getState()
    for (const { id, quotes } of movedQuotes(asks, view.state))
      store.patch(file.key, id, { quotes })
  }, [view, asks, tick, file.key, hidden])

  const ranges = view ? markupKey.getState(view.state)?.ranges : undefined
  const found = useMemo(() => new Set(ranges?.keys()), [ranges])
  const notes = useMemo(
    () => (hidden ? [] : notesOf(asks, found)),
    [asks, found, hidden],
  )

  // Each note level with its passage (a comment with its text), stacked. It
  // reads the page's layout, so it runs on each render: every change to the
  // note (`tick`) or to its size (`resized`) renders again.
  const tops = (() => {
    if (!view || !frame || !fonts || !margin) return undefined
    const origin = frame.getBoundingClientRect().top
    const measure = (text: string, strong: boolean) =>
      layout(
        prepare(text, strong ? fonts.strong : fonts.body),
        NOTE_TEXT_WIDTH,
        NOTE.line,
      ).height
    const textWidth = paperTextWidth(noteWidth)
    const measurePaper = (text: string, size: 'body' | 'small') =>
      layout(
        prepare(text, size === 'small' ? fonts.small : fonts.body),
        textWidth,
        size === 'small' ? PAPER_NOTE.small : PAPER_NOTE.line,
      ).height
    const placed = notes.map((note) => {
      const range = ranges?.get(note.id)
      const anchor = range ? view.coordsAtPos(range.from).top - origin : 0
      return {
        id: note.id,
        // Under the margin's head on a Notes page.
        anchor: paper ? Math.max(anchor, PAPER_HEAD) : anchor,
        height: paper
          ? paperNoteHeight(note.text, measurePaper)
          : noteHeight(note.text, measure),
      }
    })
    const stacked = stackNotes(placed, GAP, active)
    const bottom = Math.max(
      0,
      ...placed.map((n) => (stacked.get(n.id) ?? 0) + n.height),
    )
    return { stacked, bottom }
  })()

  // A Notes page's margin starts 36px past where its prose ends, whatever
  // width the page's Style gives the prose.
  const left =
    paper && view && frame && margin
      ? view.dom.getBoundingClientRect().right -
        frame.getBoundingClientRect().left +
        PAPER_GAP
      : undefined

  const activate = (id: string) => setActive(id)
  const onClick = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null
    const id = target?.closest('[data-markup]')?.getAttribute('data-markup')
    const item = id ? items.find((known) => known.id === id) : undefined
    if (item)
      setActive(item.kind === 'comment' ? item.id : (item.near ?? item.id))
  }

  const Body = paper ? PaperNoteBody : NoteBody
  // A Notes page keeps its margin open, empty, to write the first note in.
  const showMargin = margin && (paper || notes.length > 0)
  const write = () => {
    const current = host.store.getState().view
    if (current) host.ask(current, undefined, undefined, 'note')
  }
  // A reply is the next turn of the note's conversation, about the same passage.
  const replyTo =
    readOnly || !file.projectId
      ? undefined
      : (id: string) => (at: { x: number; y: number }) => {
          const current = host.store.getState().view
          const range =
            current && markupKey.getState(current.state)?.ranges.get(id)
          if (range)
            host.open({ from: range.from, to: range.to, at, mode: 'ask' })
        }
  // Notes' right-click belongs to the shared context menu (W06), which
  // carries Add a note; the document screen keeps its own.
  const editor = paper ? (
    children
  ) : (
    <AskMenu host={host} file={file} readOnly={readOnly} onAsked={activate}>
      {children}
    </AskMenu>
  )

  return (
    <div
      ref={setFrame}
      className={cn(
        'theorem-markup-frame',
        paper && 'is-notes',
        showMargin && 'has-margin',
      )}
      // Too narrow for a margin column (a group open beside it): Paper sets the title smaller.
      data-narrow={
        paper && width > 0 && noteWidth < PAPER_NOTE.minWidth ? '' : undefined
      }
      style={{
        paddingInlineEnd: showMargin ? reserved : undefined,
        minHeight: tops ? tops.bottom + 24 : undefined,
      }}
      onClick={onClick}
    >
      {editor}
      {view &&
        (margin
          ? showMargin && (
              <aside
                className="theorem-margin"
                aria-label={paper ? 'Marginalia' : 'Notes'}
                style={{ width: noteWidth, left }}
              >
                {paper && (
                  <div className="notes-margin-head">
                    <h2>Marginalia</h2>
                    <span>
                      {notes.length === 0
                        ? 'No notes'
                        : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}
                      {!readOnly && (
                        <>
                          {' · '}
                          <button
                            type="button"
                            aria-label="Add a note"
                            onClick={write}
                          >
                            +
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                )}
                {tops &&
                  notes.map((note) => (
                    <div
                      key={note.id}
                      className="theorem-margin-slot"
                      style={{
                        top: tops.stacked.get(note.id) ?? 0,
                        width: noteWidth,
                      }}
                    >
                      <Body
                        note={note}
                        view={view}
                        file={file}
                        active={active === note.id}
                        onActivate={() => activate(note.id)}
                        onReply={replyTo?.(note.id)}
                      />
                    </div>
                  ))}
              </aside>
            )
          : notes.map((note) =>
              createPortal(
                <Body
                  note={note}
                  view={view}
                  file={file}
                  active={active === note.id}
                  onActivate={() => activate(note.id)}
                  onReply={replyTo?.(note.id)}
                />,
                host.element(note.id),
                note.id,
              ),
            ))}
      <AskPopover host={host} file={file} onAsked={activate} />
    </div>
  )
}
