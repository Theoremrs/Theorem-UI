// SOURCING: Base UI Popover with a virtual anchor (as canvas/agent-composer.tsx
// opens at the pointer) and Base UI ContextMenu (as the thread list's rows),
// ui/input and ui/button; zustand's useStore over the editor's markup host;
// note-picker's ItemSearch over lib/objects useEveryObject for the object a
// person's note links to.
//
// Asking about a passage happens at the passage: a one-line question, or one
// of the quick asks, from the selection's toolbar, Mod-Alt-m, or a right-click
// on the paragraph. There is no composer on the document screen. A Notes page
// also writes the person's own note there, from its toolbar, its margin's +
// and the shared context menu's Add a note.
import { ContextMenu } from '@base-ui/react/context-menu'
import { Popover } from '@base-ui/react/popover'
import { useDeferredValue, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useStore } from 'zustand'
import { Icon } from '@/components/icons'
import { ItemSearch } from '@/components/notes/note-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { askAbout, writeNote } from '@/lib/documents/asks'
import { entryReference } from '@/lib/documents/mentions'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { useEveryObject } from '@/lib/objects/scoped'
import type { NoteRef } from './document-markup'
import type { MarkupHost } from './markup-host'
import { askRange, plainText, proseExcerpt, quoteAt } from './selection'

const QUICK = [
  { label: 'Explain', question: 'Explain this passage.' },
  {
    label: 'Critique',
    question: 'Critique this passage: what is unclear, weak or unsupported?',
  },
  {
    label: 'Rewrite',
    question:
      'Rewrite this passage so it reads more clearly, and make the change in the note.',
  },
] as const

type Range = { from: number; to: number }

/** Asks about `range` of the host's note; the new ask's id, or undefined. */
function ask(
  host: MarkupHost,
  file: NoteRef,
  range: Range,
  question: string,
  mentions: ReadonlyArray<ObjectEntry> = [],
) {
  const view = host.store.getState().view
  if (!view || !file.projectId) return undefined
  const { doc } = view.state
  const excerpt = proseExcerpt(doc, range.from, range.to)
  if (!excerpt) return undefined
  return askAbout(
    {
      ...file,
      projectId: file.projectId,
      text: plainText(doc),
      documentSource: file.captureDocument?.(),
    },
    question,
    excerpt,
    quoteAt(doc, range.from, range.to),
    undefined,
    mentions.map(entryReference),
  )
}

/** The `@` being typed at the end of the question, and what follows it. */
const OPEN_MENTION = /(^|\s)@([^\s@]*)$/

const MENTIONS_SHOWN = 5

/**
 * A one-line question. `@` offers the workspace's objects, the same search the
 * note's own `@` uses; each one picked is context for the question.
 */
function AskForm({
  onSend,
}: {
  onSend: (question: string, mentions: ObjectEntry[]) => void
}) {
  const [question, setQuestion] = useState('')
  const [mentions, setMentions] = useState<ObjectEntry[]>([])
  const [active, setActive] = useState(0)
  const typing = OPEN_MENTION.exec(question)
  const { registry } = useClassRegistry()
  const found = useEveryObject(
    registry,
    useDeferredValue(typing?.[2] ?? ''),
    'updated',
    !!typing,
  )
  const offered = typing
    ? found.entries
        .filter((entry) => !mentions.some((m) => m.ref === entry.ref))
        .slice(0, MENTIONS_SHOWN)
    : []
  const pick = (entry: ObjectEntry) => {
    setMentions((known) => [...known, entry])
    setQuestion((text) => text.replace(OPEN_MENTION, '$1'))
    setActive(0)
  }
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (question.trim()) onSend(question.trim(), mentions)
        }}
      >
        {!!mentions.length && (
          <ul aria-label="Context" className="mb-1.5 flex flex-wrap gap-1">
            {mentions.map((entry) => (
              <li key={entry.ref}>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-label={`Remove ${entry.title}`}
                  onClick={() =>
                    setMentions((known) =>
                      known.filter((m) => m.ref !== entry.ref),
                    )
                  }
                >
                  @{entry.title}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Input
          autoFocus
          aria-label="Ask Theorem about this passage"
          placeholder="Ask about this passage"
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value)
            setActive(0)
          }}
          onKeyDown={(event) => {
            const entry = offered[active]
            if (!offered.length) return
            if (event.key === 'Enter' && entry) {
              event.preventDefault()
              pick(entry)
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setActive((active + step + offered.length) % offered.length)
            }
          }}
        />
        {!!offered.length && (
          <div role="listbox" aria-label="Mention" className="mt-1">
            {offered.map((entry, index) => (
              <div
                key={entry.ref}
                role="option"
                aria-selected={index === active}
                data-highlighted={index === active || undefined}
                className={menuItem}
                onMouseDown={(event) => {
                  event.preventDefault()
                  pick(entry)
                }}
              >
                <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                <span className="shrink-0 text-xs text-ink-faint">
                  {entry.cls.label}
                </span>
              </div>
            ))}
          </div>
        )}
      </form>
      <div className="mt-1.5 flex gap-1">
        {QUICK.map((quick) => (
          <Button
            key={quick.label}
            size="xs"
            variant="ghost"
            onClick={() => onSend(quick.question, mentions)}
          >
            {quick.label}
          </Button>
        ))}
      </div>
    </>
  )
}

/** Every object in the workspace, searched as the person types. */
function ObjectSearch({ onPick }: { onPick: (entry: ObjectEntry) => void }) {
  const { registry } = useClassRegistry()
  const [query, setQuery] = useState('')
  const objects = useEveryObject(
    registry,
    useDeferredValue(query),
    'updated',
    true,
  )
  return (
    <ItemSearch
      placeholder="Find an object"
      items={objects.entries}
      itemKey={(entry) => entry.ref}
      itemLabel={(entry) => entry.title}
      ItemIcon={Icon.Link}
      empty={objects.isPending ? 'Searching…' : 'No objects match.'}
      query={query}
      onQueryChange={setQuery}
      onPick={onPick}
    />
  )
}

/**
 * The person's own note on the passage: Enter keeps it, Shift+Enter breaks
 * the line. It may link one object, shown on the note as "↗ Title".
 */
function NoteForm({
  onSave,
}: {
  onSave: (body: string, link?: string) => void
}) {
  const [body, setBody] = useState('')
  const [link, setLink] = useState<ObjectEntry>()
  const [linking, setLinking] = useState(false)
  const save = () => {
    if (body.trim()) onSave(body.trim(), link?.ref)
  }
  if (linking)
    return (
      <div className="flex flex-col gap-1.5">
        <ObjectSearch
          onPick={(entry) => {
            setLink(entry)
            setLinking(false)
          }}
        />
        <div className="flex">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setLinking(false)}
          >
            Back
          </Button>
        </div>
      </div>
    )
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <Textarea
        autoFocus
        aria-label="Note on this passage"
        placeholder="Write a note"
        value={body}
        rows={3}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            save()
          }
        }}
      />
      <div className="mt-1.5 flex items-center gap-1">
        {link ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={`Remove the link to ${link.title}`}
            className="min-w-0"
            onClick={() => setLink(undefined)}
          >
            <span aria-hidden="true">↗</span>
            <span className="min-w-0 truncate">{link.title}</span>
          </Button>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setLinking(true)}
          >
            Link an object
          </Button>
        )}
        <span className="flex-1" />
        <Button type="submit" size="xs" disabled={!body.trim()}>
          Add note
        </Button>
      </div>
    </form>
  )
}

/** The ask popover, opened by the host at the passage. */
export function AskPopover({
  host,
  file,
  onAsked,
}: {
  host: MarkupHost
  file: NoteRef
  onAsked: (id: string) => void
}) {
  const asking = useStore(host.store, (s) => s.asking)
  const send = (question: string, mentions: ObjectEntry[]) => {
    if (!asking) return
    const id = ask(host, file, asking, question, mentions)
    host.close()
    host.store.getState().view?.focus()
    if (id) onAsked(id)
  }
  const keep = (body: string, link?: string) => {
    const view = host.store.getState().view
    if (!asking || !view) return
    const { doc } = view.state
    const excerpt = proseExcerpt(doc, asking.from, asking.to)
    const id = writeNote(
      file.key,
      excerpt?.part ?? 'passage',
      quoteAt(doc, asking.from, asking.to),
      body,
      link,
    )
    host.close()
    view.focus()
    onAsked(id)
  }
  const noting = asking?.mode === 'note'
  return (
    <Popover.Root
      // A note needs no conversation, so no project.
      open={!!asking && (noting || !!file.projectId)}
      onOpenChange={(open) => {
        if (!open) host.close()
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={
            asking && {
              getBoundingClientRect: () =>
                DOMRect.fromRect({
                  x: asking.at.x,
                  y: asking.at.y,
                  width: 0,
                  height: 0,
                }),
            }
          }
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50"
        >
          <Popover.Popup className="w-[min(360px,calc(100vw-24px))] rounded-xl bg-popover p-2 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0">
            <Popover.Title className="sr-only">
              {noting ? 'Add a note' : 'Ask Theorem'}
            </Popover.Title>
            {asking &&
              // A new passage starts a fresh question or note.
              (noting ? (
                <NoteForm key={`${asking.from}:${asking.to}`} onSave={keep} />
              ) : (
                <AskForm key={`${asking.from}:${asking.to}`} onSend={send} />
              ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

const menuItem =
  'data-highlighted:bg-hover flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none select-none'

/**
 * Right-click on a paragraph, or on the selection, to ask about it. Where
 * there is nothing to ask about, the browser's own menu opens.
 */
export function AskMenu({
  host,
  file,
  readOnly,
  onAsked,
  children,
}: {
  host: MarkupHost
  file: NoteRef
  readOnly: boolean
  onAsked: (id: string) => void
  children: ReactNode
}) {
  const target = useRef<{
    range: Range
    pos: number
    at: { x: number; y: number }
  }>(undefined)
  if (readOnly || !file.projectId) return children
  const quick = (question: string) => {
    const view = host.store.getState().view
    const id = target.current && ask(host, file, target.current.range, question)
    view?.focus()
    if (id) onAsked(id)
  }
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={<div />}
        onContextMenu={(event) => {
          const view = host.store.getState().view
          const pos = view?.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          })?.pos
          const range =
            view && pos !== undefined ? askRange(view.state, pos) : undefined
          target.current =
            range && pos !== undefined
              ? { range, pos, at: { x: event.clientX, y: event.clientY } }
              : undefined
          if (!target.current) event.preventBaseUIHandler()
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50">
          <ContextMenu.Popup
            finalFocus={false}
            className="bg-popover text-popover-foreground shadow-popover border-separator min-w-40 origin-(--transform-origin) rounded-lg border p-1 outline-none transition-[opacity,scale] duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0"
          >
            <ContextMenu.Item
              className={menuItem}
              onClick={() => {
                const view = host.store.getState().view
                if (view && target.current)
                  host.ask(view, target.current.pos, target.current.at)
              }}
            >
              Ask Theorem…
            </ContextMenu.Item>
            <ContextMenu.Separator className="bg-separator mx-1 my-1 h-px" />
            {QUICK.map((item) => (
              <ContextMenu.Item
                key={item.label}
                className={menuItem}
                onClick={() => quick(item.question)}
              >
                {item.label}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
