// SOURCING: React context for testable link/suggestion resolution (formerly notes/editor/link-api.tsx,
// notes/editor/follow-link.ts, notes/blocks/link-query.ts, notes/blocks/link-view.tsx), Theorem's Files &
// Documents index routes (lib/theorem/notes-index/*), records/api createRecord, and editorjs-cn's
// defaultValidateLink.
import { createContext, use, useMemo } from 'react'
import { createPortal } from 'react-dom'
import type { QueryClient } from '@tanstack/react-query'
import { blockView, outline } from '@theorem/automerge-editorjs'
import { defaultValidateLink } from 'editorjs-cn/controller'
import type { LinkCheck } from 'editorjs-cn/controller'
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'
import {
  readProperties,
  splitFrontmatter,
} from '@/components/handlers/markdown/frontmatter'
import { createRecord } from '@/components/records/api'
import type { ObjectType } from '@/components/records/contract'
import { titleField } from '@/components/records/model'
import { menuItem, useChromeMenuGlass } from '@/components/shell/chrome-menu'
import { notesExtension } from '@/lib/objects/classes'
import type { ObjectClass } from '@/lib/objects/classes'
import type { EmbedRef } from '@/lib/theorem/embeds'
import {
  fetchOutline,
  referenceBlock,
  searchBlocks,
} from '@/lib/theorem/notes-index/blocks'
import type { BlockMatch, OutlineEntry } from '@/lib/theorem/notes-index/blocks'
import { fetchBacklinks } from '@/lib/theorem/notes-index/links'
import type { NoteLink } from '@/lib/theorem/notes-index/links'
import {
  createNoteForLink,
  documentIdOf,
  listTags,
  noteSettings,
  resolveLink,
  searchLinkTargets,
  vaultPathOf,
} from '@/lib/theorem/notes-index/resolve'
import type {
  LinkCandidate,
  LinkResolution,
} from '@/lib/theorem/notes-index/resolve'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { isTheoremWorkspace } from '@/lib/workspace/theorem-client'
import { useWorkspaces, workspaceClient } from '@/lib/workspace/workspaces'
import { useAnchors } from '../commands/anchors'
import { useNoteView } from '../note-view'
import { readPageNote } from './page-edit'

/** What typed text after `[[` asks for: a note, a heading/block of one note, or one anywhere in the vault. */
export type LinkQuery =
  | { kind: 'note'; search: string }
  | { kind: 'heading'; note: string; search: string }
  | { kind: 'block'; note: string; search: string }
  | { kind: 'all-headings'; search: string }
  | { kind: 'all-blocks'; search: string }

export function linkQuery(text: string): LinkQuery {
  const bar = text.indexOf('|')
  const typed = bar === -1 ? text : text.slice(0, bar)
  if (typed.startsWith('##'))
    return { kind: 'all-headings', search: typed.slice(2).trim() }
  if (typed.startsWith('^^'))
    return { kind: 'all-blocks', search: typed.slice(2).trim() }
  const hash = typed.indexOf('#')
  if (hash === -1) return { kind: 'note', search: typed.trim() }
  const note = typed.slice(0, hash).trim()
  const fragment = typed.slice(hash + 1)
  return fragment.startsWith('^')
    ? { kind: 'block', note, search: fragment.slice(1).trim() }
    : { kind: 'heading', note, search: fragment.trim() }
}

/** Splits `Target|Alias` into its target and optional display alias. */
export function parseLinkAlias(text: string): {
  target: string
  alias: string | null
} {
  const bar = text.indexOf('|')
  if (bar === -1) return { target: text.trim(), alias: null }
  const alias = text.slice(bar + 1).trim()
  return { target: text.slice(0, bar).trim(), alias: alias || null }
}

export type LinkView = 'inline' | 'card' | 'wide' | 'embed'

const LINK_VIEW_NAMES = new Set<LinkView>(['inline', 'card', 'wide', 'embed'])

const isLinkView = (value: unknown): value is LinkView =>
  typeof value === 'string' && LINK_VIEW_NAMES.has(value as LinkView)

/** The view a new link to a note starts in, from its frontmatter class or the Page class default. */
export function classLinkView(
  classes: readonly ObjectClass[],
  markdown: string | undefined,
): LinkView | undefined {
  const properties = markdown
    ? (readProperties(splitFrontmatter(markdown).yaml) ?? {})
    : {}
  const named = [properties.class, properties.type].find(
    (value): value is string => typeof value === 'string',
  )
  const key = named?.trim().toLowerCase()
  const cls =
    (key &&
      classes.find((c) =>
        [c.label, c.plural, c.type.name_singular].some(
          (name) => name.toLowerCase() === key,
        ),
      )) ||
    classes.find((c) => c.native === 'documents' || c.native === 'page')
  const view = cls && notesExtension(cls.type).linkView
  return isLinkView(view) ? view : undefined
}

export const linkBlockRef = (
  target: {
    documentId: string
    title: string
    heading?: string
    block?: string
  },
  view: Exclude<LinkView, 'inline'>,
): EmbedRef => ({
  kind: 'document',
  id: target.documentId,
  title: target.title,
  settings: {
    view,
    ...(target.heading ? { heading: target.heading } : {}),
    ...(target.block ? { block: target.block } : {}),
  },
})

function useVault(): WorkspaceClient | undefined {
  const vault = useWorkspaces().workspaces.find(isTheoremWorkspace)
  return useMemo(() => vault && workspaceClient(vault), [vault])
}

async function readPageOutline(documentId: string): Promise<OutlineEntry[]> {
  try {
    return await readPageNote(documentId, (page) =>
      outline(page).ordered.map(([id]) => {
        const view = blockView(page, id)
        const rawLevel = Number(view.attrs.level)
        return {
          blockId: id,
          kind: view.kind,
          text: view.text,
          level:
            view.kind === 'heading'
              ? Number.isFinite(rawLevel) && rawLevel > 0
                ? rawLevel
                : 2
              : undefined,
        }
      }),
    )
  } catch {
    return fetchOutline(documentId)
  }
}

async function readPageBlockId(
  queryClient: QueryClient | undefined,
  documentId: string,
  match: BlockMatch,
): Promise<string> {
  try {
    const found = await readPageNote(documentId, (page) => {
      const live = outline(page).ordered.map(([id]) => blockView(page, id))
      const wanted = match.text.trim()
      return (
        (match.id ? live.find((block) => block.id === match.id) : undefined) ??
        live.find((block) => block.text.trim() === wanted) ??
        live.find((block) => wanted !== '' && block.text.includes(wanted))
      )?.id
    })
    if (!found) throw new Error('That block is no longer in the note.')
    return found
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'That block is no longer in the note.'
    ) {
      throw error
    }
    return referenceBlock(queryClient, documentId, match)
  }
}

export type LinkApi = {
  useVault: () => WorkspaceClient | undefined
  resolve: typeof resolveLink
  vaultPathOf: typeof vaultPathOf
  documentIdOf: typeof documentIdOf
  createNote: typeof createNoteForLink
  open: (documentId: string) => void
  search: typeof searchLinkTargets
  tags: typeof listTags
  settings: typeof noteSettings
  outline: (documentId: string) => Promise<OutlineEntry[]>
  searchBlocks: typeof searchBlocks
  referenceBlock: (
    queryClient: QueryClient | undefined,
    documentId: string,
    match: BlockMatch,
  ) => Promise<string>
  backlinks: (documentId: string) => Promise<NoteLink[]>
  createObject: (type: ObjectType, title: string) => Promise<void>
}

export const theoremLinkApi: LinkApi = {
  useVault,
  resolve: resolveLink,
  vaultPathOf,
  documentIdOf,
  createNote: createNoteForLink,
  open: (documentId) => useNoteView.getState().open(documentId),
  search: searchLinkTargets,
  tags: listTags,
  settings: noteSettings,
  outline: readPageOutline,
  searchBlocks,
  referenceBlock: readPageBlockId,
  backlinks: async (documentId) => {
    const path = await vaultPathOf(documentId)
    return path ? fetchBacklinks(path) : []
  },
  createObject: async (type, title) => {
    await createRecord(type.object_type_id, { [titleField(type)]: title })
  },
}

export type NoteLinksContextValue = {
  documentId?: string
  api: LinkApi
}

export const NoteLinksContext = createContext<NoteLinksContextValue>({
  api: theoremLinkApi,
})

export const useNoteLinks = () => use(NoteLinksContext)

export type Followed =
  | { kind: 'opened'; documentId: string }
  | { kind: 'created'; documentId: string; target: string }
  | { kind: 'ambiguous'; candidates: LinkCandidate[] }
  | { kind: 'none' }

export type ResolvedLink = {
  resolution: LinkResolution
  documentId?: string
}

export async function lookUp(
  api: LinkApi,
  source: string | undefined,
  value: string,
): Promise<ResolvedLink | undefined> {
  const { target } = parseWikiTarget(value)
  if (!target) return undefined
  const from = source ? await api.vaultPathOf(source) : undefined
  const resolution = await api.resolve(target, from)
  return {
    resolution,
    documentId: resolution.path
      ? await api.documentIdOf(resolution)
      : undefined,
  }
}

export async function followLink(
  api: LinkApi,
  source: string | undefined,
  value: string,
): Promise<Followed> {
  const { target, heading, block } = parseWikiTarget(value)
  if (!target) {
    if (source) {
      const fragment = block ? `^${block}` : heading
      if (fragment) useAnchors.getState().request(source, fragment)
      api.open(source)
      return { kind: 'opened', documentId: source }
    }
    return { kind: 'none' }
  }
  const found = await lookUp(api, source, value)
  if (!found) return { kind: 'none' }
  const { resolution, documentId } = found
  if (documentId) {
    const fragment = block ? `^${block}` : heading
    if (fragment) useAnchors.getState().request(documentId, fragment)
    api.open(documentId)
    return { kind: 'opened', documentId }
  }
  if (resolution.path) return { kind: 'none' }
  if (resolution.candidates.length > 1)
    return { kind: 'ambiguous', candidates: resolution.candidates }
  const from = source ? await api.vaultPathOf(source) : undefined
  const made = await api.createNote(target, from)
  api.open(made)
  return { kind: 'created', documentId: made, target }
}

export async function openCandidate(api: LinkApi, candidate: LinkCandidate) {
  const documentId = await api.documentIdOf(candidate)
  if (documentId) api.open(documentId)
}

/** Validates external addresses and internal `/notes/...` or `/records/...` routes. */
export function noteValidateLink(input: string): LinkCheck {
  const trimmed = input.trim()
  if (trimmed.startsWith('/notes/') || trimmed.startsWith('/notes?')) {
    return { ok: true, href: trimmed }
  }
  return defaultValidateLink(input)
}

export function noteHrefForDocument(
  documentId: string,
  fragment?: string,
): string {
  return `/notes/${encodeURIComponent(documentId)}${
    fragment ? `#${encodeURIComponent(fragment)}` : ''
  }`
}

export function noteHrefForTarget(targetValue: string): string {
  return `/notes?target=${encodeURIComponent(targetValue)}`
}

export function noteHrefForRecord(recordRef: string): string {
  return `/notes?record=${encodeURIComponent(recordRef)}`
}

export function noteHrefForTag(tag: string): string {
  return `/notes?tag=${encodeURIComponent(tag)}`
}

export function CandidatePicker({
  candidates,
  anchor,
  onPick,
  onClose,
}: {
  candidates: LinkCandidate[]
  anchor: DOMRect
  onPick: (candidate: LinkCandidate) => void
  onClose: () => void
}) {
  const { attach, className } = useChromeMenuGlass()
  return createPortal(
    <div
      ref={attach}
      role="listbox"
      aria-label="Which note"
      data-slot="note-link-candidates"
      className={`fixed z-50 max-h-72 w-72 overflow-y-auto ${className}`}
      style={{ left: anchor.left, top: anchor.bottom + 4 }}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
    >
      {candidates.map((candidate) => (
        <div
          key={candidate.path}
          role="option"
          aria-selected={false}
          tabIndex={0}
          className={menuItem}
          onClick={() => onPick(candidate)}
          onKeyDown={(event) => event.key === 'Enter' && onPick(candidate)}
        >
          <span className="min-w-0 flex-1 truncate">{candidate.title}</span>
          <span className="max-w-[60%] shrink-0 truncate text-xs text-ink-faint">
            {candidate.path}
          </span>
        </div>
      ))}
    </div>,
    document.body,
  )
}
