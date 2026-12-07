// SOURCING: lib/theorem/notes-index/resolve through the editor's LinkApi, parseWikiTarget for the target before its `#`.
//
// Following a link: where it leads, never a guess. A resolved link opens its
// note; a tie offers its candidates; an unresolved link makes its note.
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'
import type {
  LinkCandidate,
  LinkResolution,
} from '@/lib/theorem/notes-index/resolve'
import { useAnchors } from '../commands/anchors'
import type { LinkApi } from './link-api'

export type Followed =
  | { kind: 'opened'; documentId: string }
  | { kind: 'created'; documentId: string; target: string }
  | { kind: 'ambiguous'; candidates: LinkCandidate[] }
  /** Resolved to a file that is not a note, or to the note being edited. */
  | { kind: 'none' }

/** What `data-resolved` and `data-entry-id` say of a link, with its note. */
export type ResolvedLink = {
  resolution: LinkResolution
  documentId?: string
}

/** Where `value` (a link's target as written, with any `#heading`) leads from `source`. */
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
  const found = await lookUp(api, source, value)
  if (!found) return { kind: 'none' }
  const { resolution, documentId } = found
  if (documentId) {
    // `[[Note#Heading]]` opens the note at that heading, `[[Note#^id]]` at that block.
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

/** Opens one of an ambiguous link's candidates. */
export async function openCandidate(api: LinkApi, candidate: LinkCandidate) {
  const documentId = await api.documentIdOf(candidate)
  if (documentId) api.open(documentId)
}
