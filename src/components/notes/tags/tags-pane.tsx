// SOURCING: the notes tools registry (notes-tools), the tags and tag-search routes (lib/theorem/notes-index/tags), NotePanel for a tag page's body (a tag's page is a note titled with the tag, so its body is written, linked and searched as any note), useNoteSearch to find it and createNote to make it on the first line written, the workspace store's open for a note, ui/textarea. D8: a `/` in a tag nests it. NP-TAG-02
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { describeError } from '@/lib/theorem/client'
import { refreshLibrary } from '@/lib/theorem/note-library'
import {
  createNote,
  primeNote,
  titledBlocks,
  useNoteSearch,
} from '@/lib/theorem/notes'
import {
  applyTagRewrite,
  planTagRewrite,
  tagTree,
  tagsKey,
  undoTagRewrite,
  useRelatedTags,
  useTagged,
  useTags,
} from '@/lib/theorem/notes-index/tags'
import type {
  TagNode,
  TagOp,
  TagPlan,
  TagReceipt,
} from '@/lib/theorem/notes-index/tags'
import { cn } from '@/lib/utils'
import { NotePanel } from '../note-panel'
import {
  editWorkspace,
  useNotesWorkspace,
  useWorkspaceDoc,
} from '../notes-workspace-state'

const documentOf = (entryId?: string) => entryId?.replace(/^doc:/, '')

/** Each tag's colour, kept in the workspace document's preferences so it follows the person. */
const useTagColour = (tag: string): string | undefined =>
  useWorkspaceDoc((s) => {
    const colours = s.doc?.preferences.tagColors as
      Record<string, string> | undefined
    return colours?.[tag]
  })
const setTagColour = (tag: string, colour: string) =>
  editWorkspace((doc) => ({
    ...doc,
    preferences: {
      ...doc.preferences,
      tagColors: {
        ...(doc.preferences.tagColors as Record<string, string> | undefined),
        [tag]: colour,
      },
    },
  }))

function TagRow({
  node,
  depth,
  onOpen,
}: {
  node: TagNode
  depth: number
  onOpen: (tag: string) => void
}) {
  const [open, setOpen] = useState(depth === 0)
  const colour = useTagColour(node.tag)
  return (
    <li>
      <div
        className="flex items-center"
        style={{ paddingInlineStart: depth * 14 }}
      >
        {node.children.length ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
            onClick={() => setOpen(!open)}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-faint outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon.ChevronRight
              aria-hidden
              className={cn(
                'size-3.5 transition-transform',
                open && 'rotate-90',
              )}
            />
          </button>
        ) : (
          <span className="size-6 shrink-0" />
        )}
        <button
          type="button"
          data-tag={node.tag}
          onClick={() => onOpen(node.tag)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-start text-sm outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
        >
          <span
            className="min-w-0 flex-1 truncate"
            style={colour ? { color: colour } : undefined}
          >
            #{node.name}
          </span>
          <span className="text-xs text-ink-faint tabular-nums">
            {node.total}
          </span>
        </button>
      </div>
      {open && node.children.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <TagRow
              key={child.tag}
              node={child}
              depth={depth + 1}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

/** The body of a tag's page: the note titled with the tag, or a place to write its first line. */
function TagBody({ tag }: { tag: string }) {
  const client = useQueryClient()
  const title = `#${tag}`
  const found = useNoteSearch(title)
  const existing = found.data?.find((d) => d.title === title)
  const [draft, setDraft] = useState('')
  const create = useMutation({
    mutationFn: (text: string) => createNote(titledBlocks(title, text)),
    onSuccess: (note) => {
      primeNote(client, note)
      void refreshLibrary(client)
      void client.invalidateQueries({
        queryKey: ['theorem', 'notes', 'search'],
      })
    },
  })
  if (existing)
    return (
      <div className="min-h-40" data-tag-body="">
        <NotePanel documentId={existing.documentId} chrome="page" />
      </div>
    )
  return (
    <div data-tag-body="" className="flex flex-col gap-1">
      <Textarea
        aria-label={`Write about ${title}`}
        value={draft}
        placeholder={`Write about ${title}`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft.trim() && !create.isPending) create.mutate(draft.trim())
        }}
      />
      {create.error != null && (
        <p role="alert" className="text-xs text-error-ink">
          {describeError(create.error, 'document')}
        </p>
      )}
    </div>
  )
}

const OPS: { op: TagOp; label: string }[] = [
  { op: 'rename', label: 'Rename' },
  { op: 'merge', label: 'Merge into' },
  { op: 'delete', label: 'Delete' },
]

/**
 * Rename, merge or delete a tag everywhere: the plan shows how many notes
 * change, applying makes one revision per note, and Undo puts them back.
 */
function TagActions({
  tag,
  onMoved,
}: {
  tag: string
  onMoved: (tag: string | undefined) => void
}) {
  const client = useQueryClient()
  const [op, setOp] = useState<TagOp>()
  const [to, setTo] = useState('')
  const [plan, setPlan] = useState<TagPlan>()
  const [done, setDone] = useState<{
    change: { op: TagOp; from: string; to?: string }
    receipt: TagReceipt
  }>()
  const change = { op: op ?? 'rename', from: tag, to: to.trim() || undefined }
  const refresh = () => {
    void client.invalidateQueries({ queryKey: tagsKey })
    void client.invalidateQueries({ queryKey: ['theorem', 'notes'] })
  }
  const preview = useMutation({
    mutationFn: () => planTagRewrite(change),
    onSuccess: setPlan,
  })
  const apply = useMutation({
    mutationFn: (current: TagPlan) => applyTagRewrite(change, current.planId),
    onSuccess: (receipt) => {
      setDone({ change, receipt })
      setPlan(undefined)
      setOp(undefined)
      setTo('')
      refresh()
      onMoved(change.op === 'rename' ? change.to : undefined)
    },
  })
  const undo = useMutation({
    mutationFn: (last: NonNullable<typeof done>) =>
      undoTagRewrite(last.change, last.receipt.undoPlanId),
    onSuccess: (_wire, last) => {
      setDone(undefined)
      refresh()
      onMoved(last.change.from)
    },
  })
  const needsTarget = op === 'rename' || op === 'merge'
  const error = preview.error ?? apply.error ?? undo.error
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
        {OPS.map((o) => (
          <Button
            key={o.op}
            size="xs"
            variant={op === o.op ? 'secondary' : 'ghost'}
            aria-pressed={op === o.op}
            onClick={() => {
              setOp(op === o.op ? undefined : o.op)
              setPlan(undefined)
            }}
          >
            {o.label}
          </Button>
        ))}
      </div>
      {op && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (!needsTarget || change.to) preview.mutate()
          }}
        >
          {needsTarget && (
            <Input
              autoFocus
              aria-label={op === 'rename' ? 'New tag name' : 'Merge into tag'}
              value={to}
              onChange={(event) => {
                setTo(event.target.value.replace(/^#/, ''))
                setPlan(undefined)
              }}
              className="h-7 min-w-0 flex-1"
            />
          )}
          <Button
            size="xs"
            type="submit"
            variant="secondary"
            disabled={(needsTarget && !change.to) || preview.isPending}
          >
            Preview
          </Button>
        </form>
      )}
      {plan && (
        <div role="status" className="flex flex-col gap-1 text-xs">
          <p>
            {plan.changes.length}{' '}
            {plan.changes.length === 1 ? 'note changes' : 'notes change'}
          </p>
          <Button
            size="xs"
            className="self-start"
            variant={op === 'delete' ? 'destructive' : 'default'}
            disabled={apply.isPending}
            onClick={() => apply.mutate(plan)}
          >
            {OPS.find((o) => o.op === op)?.label} in {plan.changes.length}{' '}
            {plan.changes.length === 1 ? 'note' : 'notes'}
          </Button>
        </div>
      )}
      {done && (
        <p role="status" className="flex items-center gap-1.5 text-sm">
          <span className="text-ink-muted">
            {done.receipt.applied}{' '}
            {done.receipt.applied === 1 ? 'note' : 'notes'} changed
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={undo.isPending}
            onClick={() => undo.mutate(done)}
          >
            <Icon.Undo aria-hidden />
            Undo
          </Button>
        </p>
      )}
      {error != null && (
        <p role="alert" className="text-xs wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
}

/**
 * One tag's page: the notes tagged with it, the blocks tagged with it under
 * their headings, the tags they share notes with, and the tag's own body.
 */
export function TagPage({
  tag,
  onOpen,
  onBack,
}: {
  tag: string
  onOpen: (tag: string) => void
  onBack: () => void
}) {
  const tagged = useTagged(tag)
  const colour = useTagColour(tag)
  const related = useRelatedTags(tag)
  const open = useNotesWorkspace((s) => s.open)
  const openNote = (entryId?: string) => {
    const key = documentOf(entryId)
    if (key) open({ kind: 'note', key })
  }
  return (
    <article
      aria-label={`#${tag}`}
      data-tag-page=""
      className="flex flex-col gap-3 p-3"
    >
      <header className="flex items-center gap-1">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="All tags"
          onClick={onBack}
        >
          <Icon.ChevronLeft aria-hidden />
        </Button>
        <h2
          className="min-w-0 flex-1 truncate text-sm font-medium"
          style={colour ? { color: colour } : undefined}
        >
          #{tag}
        </h2>
      </header>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label="Tag colour"
          value={colour ?? '#808080'}
          onChange={(event) => void setTagColour(tag, event.target.value)}
          className="size-6 shrink-0 cursor-pointer rounded-md border-0 bg-transparent p-0"
        />
        <TagActions
          tag={tag}
          onMoved={(next) => (next ? onOpen(next) : onBack())}
        />
      </div>
      <TagBody tag={tag} />
      <section aria-label="Notes">
        <ul className="flex flex-col gap-2">
          {tagged.data?.map((note) => (
            <li key={note.path} className="flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() => openNote(note.entryId)}
                className="truncate rounded-md px-1.5 py-1 text-start text-sm outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                {note.title}
              </button>
              {note.blocks.length > 0 && (
                <ul className="flex flex-col gap-0.5 ps-3">
                  {note.blocks.map((block) => (
                    <li
                      key={`${block.line}:${block.blockId ?? ''}`}
                      className="text-xs text-ink-muted"
                    >
                      {block.heading && (
                        <span className="text-ink-faint">
                          {block.heading}
                          {' / '}
                        </span>
                      )}
                      <span className="wrap-anywhere">{block.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {tagged.isError && (
          <p role="alert" className="text-xs text-error-ink">
            {describeError(tagged.error)}
          </p>
        )}
      </section>
      {related.data && related.data.length > 0 && (
        <section aria-label="Related tags" className="flex flex-wrap gap-1.5">
          {related.data.map((r) => (
            <button
              key={r.tag}
              type="button"
              data-related-tag={r.tag}
              onClick={() => onOpen(r.tag)}
              className="rounded-full border border-separator px-2 py-0.5 text-xs outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
            >
              #{r.tag}{' '}
              <span className="text-ink-faint tabular-nums">{r.count}</span>
            </button>
          ))}
        </section>
      )}
    </article>
  )
}

/** Every tag in the vault with its count, nested by `/`; a tag opens its page. */
export function TagsPane({ own = [] }: { own?: readonly string[] }) {
  const tags = useTags()
  const [tag, setTag] = useState<string>()
  if (tag)
    return (
      <TagPage tag={tag} onOpen={setTag} onBack={() => setTag(undefined)} />
    )
  return (
    <section aria-label="Tags" data-tags-pane="" className="p-3">
      {own.length > 0 && (
        <ul aria-label="On this note" className="pb-2">
          {tagTree(own.map((t) => ({ tag: t, count: 1 }))).map((node) => (
            <TagRow key={node.tag} node={node} depth={0} onOpen={setTag} />
          ))}
        </ul>
      )}
      {tags.isError && (
        <p role="alert" className="text-sm text-error-ink">
          {describeError(tags.error)}
        </p>
      )}
      <ul>
        {tagTree(tags.data ?? []).map((node) => (
          <TagRow key={node.tag} node={node} depth={0} onOpen={setTag} />
        ))}
      </ul>
    </section>
  )
}
