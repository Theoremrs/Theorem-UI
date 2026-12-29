// SOURCING: Base UI Popover with a virtual anchor (as canvas/agent-composer.tsx
// opens at the pointer), ui/input, ui/textarea and ui/button; note-picker's
// ItemSearch over lib/objects useEveryObject for the object a person's margin
// note links to; lib/documents/asks (askAbout, writeNote).
//
// Asking about a passage or writing a margin note on an Editor.js page.
import { Popover } from '@base-ui/react/popover'
import { useDeferredValue, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { ItemSearch } from '@/components/notes/note-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { askAbout, writeNote } from '@/lib/documents/asks'
import type { AskedNote } from '@/lib/documents/asks'
import type { Quote } from '@/lib/documents/marks'
import { entryReference } from '@/lib/documents/mentions'
import type { Excerpt } from '@/lib/documents/passage'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { useEveryObject } from '@/lib/objects/scoped'

export const QUICK_ASKS = [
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

export interface PageAsking {
  readonly id: string
  readonly mode: 'ask' | 'note'
  readonly quote: Quote
  readonly excerpt: Excerpt
  readonly text: string
  readonly at: { readonly x: number; readonly y: number }
}

export type PageAskNoteRef = Omit<AskedNote, 'text' | 'projectId'> & {
  readonly projectId?: string
}

/** The `@` being typed at the end of the question, and what follows it. */
const OPEN_MENTION = /(^|\s)@([^\s@]*)$/
const MENTIONS_SHOWN = 5

const menuItem =
  'data-highlighted:bg-hover flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none select-none'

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
        {QUICK_ASKS.map((quick) => (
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

export function PageAskPopover({
  asking,
  file,
  onClose,
  onAsked,
}: {
  asking: PageAsking | null
  file: PageAskNoteRef
  onClose: () => void
  onAsked?: (id: string) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const noting = asking?.mode === 'note'
  const send = (question: string, mentions: ObjectEntry[]) => {
    if (!asking || !file.projectId) return
    const id = askAbout(
      {
        ...file,
        projectId: file.projectId,
        text: asking.text,
      },
      question,
      asking.excerpt,
      asking.quote,
      undefined,
      mentions.map(entryReference),
    )
    onClose()
    onAsked?.(id)
  }
  const keep = (body: string, link?: string) => {
    if (!asking) return
    const id = writeNote(
      file.key,
      asking.excerpt.part,
      asking.quote,
      body,
      link,
    )
    onClose()
    onAsked?.(id)
  }
  return (
    <Popover.Root
      open={asking !== null && (noting || Boolean(file.projectId))}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={
            asking
              ? {
                  getBoundingClientRect: () =>
                    DOMRect.fromRect({
                      x: asking.at.x,
                      y: asking.at.y,
                      width: 0,
                      height: 0,
                    }),
                }
              : undefined
          }
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50"
        >
          <Popover.Popup
            ref={popup}
            initialFocus={() => popup.current?.querySelector<HTMLElement>('textarea, input') ?? true}
            className="w-[min(360px,calc(100vw-24px))] rounded-xl bg-popover p-2 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0">
            <Popover.Title className="sr-only">
              {noting ? 'Add a note' : 'Ask Theorem'}
            </Popover.Title>
            {asking &&
              (noting ? (
                <NoteForm key={asking.id} onSave={keep} />
              ) : (
                <AskForm key={asking.id} onSend={send} />
              ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
