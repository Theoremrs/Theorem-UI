// SOURCING: zustand (the references the next turn carries, shared by the parts that add them and the composer that shows them), @theoremharness/sdk resourceKey for the keys of its own resource kinds
//
// "Ask about this" on a delegation or a change puts a context reference in
// the composer instead of pasting text: the front role reads the referenced
// receipt or diff hunk, and the message stays what the person wrote.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { resourceKey } from '@theoremharness/sdk'
import { useRef, useState } from 'react'
import { create } from 'zustand'
import type { RecordReference } from '@/components/crm/reference'
import { Icon } from '@/components/icons'
import type { CapabilityContextReference } from '@/lib/capabilities/reference'
import type { ComponentContextReference } from '@/lib/modules/agent-reference'
import type { DelegationReference } from '@/lib/theorem/delegations'
import { patchPick, pickIdOf, usePicks } from '@/lib/studio/picks'
import { citationReferenceKey } from '@/lib/theorem/citations'
import { removePickInComposer } from './composer-events'

export type ComposerReference =
  | TheoremContextReference
  | DelegationReference
  | RecordReference
  | CapabilityContextReference
  | ComponentContextReference

/** The engine keeps a short excerpt of each reference, and a pick's note is in it. */
const MOST_NOTE = 400

export function referenceKey(reference: ComposerReference): string {
  // Two picks on one graph are two things, whatever they share an address with.
  const pick = pickIdOf(reference)
  if (pick) return `pick:${pick}`
  const { location } = reference
  if (location.resource.kind === 'message') {
    const citation = citationReferenceKey(reference as TheoremContextReference)
    if (citation) return citation
  }
  const { resource, range } = location
  const at = range
    ? `#${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`
    : ''
  switch (resource.kind) {
    case 'delegation':
      return `delegation:${resource.runId}:${resource.delegationId}`
    case 'delegation-change':
      return `delegation-change:${resource.runId}:${resource.delegationId}:${resource.side}:${resource.path}${at}`
    // A saved record: the turn reads it at the revision saved when it is sent.
    case 'record':
      return `record:${resource.objectType}/${resource.objectId}`
    // A capability selection: the turn re-reads it through the instance's query,
    // so one envelope per instance and view, refreshed in place as it moves. A
    // record opened outside any view is its own reference, so two records of
    // one collection ride side by side rather than replacing each other.
    case 'capability':
      return resource.viewKey
        ? `capability:${resource.instanceId}/${resource.collectionKey}/${resource.viewKey}`
        : `capability:${resource.instanceId}/${resource.collectionKey}#${resource.selected
            .map((one) => one.id)
            .join(',')}`
    // A custom component: one envelope per placed component, refreshed in place.
    case 'component':
      return `component:${resource.pageId ?? ''}/${resource.selectedComponentId}`
    default:
      return `${resourceKey(resource)}${at}`
  }
}

type ComposerReferencesState = {
  references: readonly ComposerReference[]
  activateDraft: (key: string) => void
  forDraft: (key: string) => readonly ComposerReference[]
  consumeForDraft: (key: string, sent: readonly ComposerReference[]) => void
  add: (reference: ComposerReference) => void
  /**
   * Attaches a reference to a specific originating draft key, even if the user
   * switched threads before an async context payload settled (CODE-04, AC-06, AC-09).
   */
  addForDraft: (draftKey: string, reference: ComposerReference) => void
  remove: (key: string) => void
  /** Replaces the references by what `next` makes of them, in one change. */
  arrange: (
    next: (held: readonly ComposerReference[]) => readonly ComposerReference[],
  ) => void
  /** The references for the turn being sent, leaving the composer empty. */
  take: () => readonly ComposerReference[]
}

let activeDraft: string | undefined
const inactiveReferences = new Map<string, readonly ComposerReference[]>()

export const useComposerReferences = create<ComposerReferencesState>()(
  (set, get) => ({
    references: [],
    activateDraft: (key) => {
      if (activeDraft === key) return
      if (activeDraft !== undefined && get().references.length) {
        inactiveReferences.set(activeDraft, get().references)
      }
      activeDraft = key
      const references = inactiveReferences.get(key) ?? []
      inactiveReferences.delete(key)
      set({ references })
    },
    forDraft: (key) =>
      activeDraft === undefined || activeDraft === key
        ? get().references
        : inactiveReferences.get(key) ?? [],
    consumeForDraft: (key, sent) => {
      const remaining = get().forDraft(key).filter((reference) => !sent.includes(reference))
      if (activeDraft === undefined || activeDraft === key) set({ references: remaining })
      else if (remaining.length) inactiveReferences.set(key, remaining)
      else inactiveReferences.delete(key)
    },
    add: (reference) =>
      set((s) => {
        const key = referenceKey(reference)
        const index = s.references.findIndex(
          (entry) => referenceKey(entry) === key,
        )
        if (index < 0) return { references: [...s.references, reference] }
        // Refresh evidence or revision in place so repeated additions keep
        // the person's context in the same order.
        return {
          references: s.references.map((entry, i) =>
            i === index ? reference : entry,
          ),
        }
      }),
    addForDraft: (draftKey, reference) => {
      if (activeDraft === undefined || activeDraft === draftKey) {
        get().add(reference)
        return
      }
      const existing = inactiveReferences.get(draftKey) ?? []
      const key = referenceKey(reference)
      const index = existing.findIndex((entry) => referenceKey(entry) === key)
      const next =
        index < 0
          ? [...existing, reference]
          : existing.map((entry, i) => (i === index ? reference : entry))
      inactiveReferences.set(draftKey, next)
    },
    remove: (key) =>
      set((s) => ({
        references: s.references.filter((r) => referenceKey(r) !== key),
      })),
    arrange: (next) =>
      set((s) => {
        const references = next(s.references)
        return references === s.references ? s : { references }
      }),
    take: () => {
      const { references } = get()
      set({ references: [] })
      return references
    },
  }),
)

/** Adds a reference and puts the cursor in the thread's composer. */
export function askAbout(reference: ComposerReference) {
  useComposerReferences.getState().add(reference)
  focusComposer()
}

/**
 * Puts the cursor in the composer the person can see. The conversation
 * stays mounted, hidden, behind other modes, and a page can show it as a
 * module too, so the first composer in the document may not be on screen.
 * Returns whether one was focused.
 */
export function focusComposer(): boolean {
  const composers = document.querySelectorAll<HTMLElement>(
    '.aui-composer-input .ProseMirror',
  )
  for (const composer of composers) {
    const shown =
      typeof composer.checkVisibility === 'function'
        ? composer.checkVisibility()
        : composer.offsetParent !== null
    if (!shown) continue
    composer.focus()
    return true
  }
  return false
}

export function referenceLabel({ label, location }: ComposerReference): string {
  if (label) return label
  const { resource } = location
  switch (resource.kind) {
    case 'file':
    case 'delegation-change':
      return resource.path
    case 'delegation':
      return 'Delegated work'
    case 'artifact':
      return 'Artifact'
    case 'conversation':
      return 'Conversation'
    case 'message':
      return 'Message'
    case 'run':
      return 'Run'
    case 'graph-object':
      return resource.objectType ?? 'Graph object'
    case 'record':
      return resource.objectType
    case 'capability':
      return resource.selected.length
        ? `${resource.collectionKey} · ${resource.selected.length} selected`
        : resource.collectionKey
    case 'component':
      return resource.moduleId
  }
}

const TOOL =
  'flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:size-11'

/** What the person says about a thing they point at. It goes with that pick, wherever its chip is moved. */
function PickNote({ id, label, onDone }: { id: string; label: string; onDone: () => void }) {
  const note = usePicks((s) => s.byId[id]?.note ?? '')
  const [text, setText] = useState(note)
  // Taking the field away blurs it, which must not keep what Escape let go.
  const left = useRef(false)
  const save = () => {
    if (left.current) return
    patchPick(id, { note: text.trim() || undefined })
  }
  return (
    <input
      autoFocus
      aria-label={`Note on ${label}`}
      placeholder="Add a note"
      value={text}
      maxLength={MOST_NOTE}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (
          event.nativeEvent.isComposing ||
          event.keyCode === 229 ||
          (event.key !== 'Enter' && event.key !== 'Escape')
        )
          return
        // Neither sends the message this is in, nor leaves pointing.
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Enter') save()
        left.current = true
        onDone()
      }}
      className="h-5 w-40 min-w-0 rounded-sm bg-background px-1 text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11"
    />
  )
}

/** The references the next message carries, above the composer's input. */
export function ComposerReferences() {
  const references = useComposerReferences((s) => s.references)
  const remove = useComposerReferences((s) => s.remove)
  if (!references.length) return null
  return (
    <ul aria-label="Context" className="flex flex-wrap gap-1.5 px-1 pt-1">
      {references.map((reference) => (
        <ReferenceItem key={referenceKey(reference)} reference={reference} remove={remove} />
      ))}
    </ul>
  )
}

function ReferenceItem({ reference, remove }: { reference: ComposerReference; remove: (key: string) => void }) {
  const label = referenceLabel(reference)
  const pick = pickIdOf(reference)
  const note = usePicks((s) => (pick ? s.byId[pick]?.note : undefined))
  const [noting, setNoting] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <li className="inline-flex max-w-72 items-center gap-1.5 rounded-md border border-separator bg-raised py-1 ps-2 pe-1 text-xs text-ink-muted">
      <Icon.Link className="size-3 shrink-0" />
      <span className="truncate" title={note ? `${label}: ${note}` : label}>
        {label}
        {note && !noting && <span className="text-ink">: {note}</span>}
      </span>
      {pick && noting && (
        <PickNote
          id={pick}
          label={label}
          onDone={() => {
            setNoting(false)
            opener.current?.focus()
          }}
        />
      )}
      {pick && (
        <button
          ref={opener}
          type="button"
          aria-label={`${note ? 'Change the note' : 'Add a note'} on ${label}`}
          aria-expanded={noting}
          onClick={() => setNoting(!noting)}
          className={TOOL}
        >
          <Icon.Note className="size-3" />
        </button>
      )}
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={(event) => {
          // A pick is there while the message names it, so its words are what goes.
          if (!pick || !removePickInComposer(event.currentTarget, pick)) remove(referenceKey(reference))
        }}
        className={TOOL}
      >
        <Icon.X className="size-3" />
      </button>
    </li>
  )
}
