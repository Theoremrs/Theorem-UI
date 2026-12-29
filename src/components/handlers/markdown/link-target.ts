// SOURCING: pathe (basename, extname) and fuzzysort (the quick switcher's matching),
// server/desktop/workspace/markdown (parseWikiTarget), and lib/handlers/actions (openFileAt).
// Obsidian's "Shortest path when possible" for new links, as plain functions
// over the workspace's paths.
import fuzzysort from 'fuzzysort'
import { basename, extname } from 'pathe'
import { openFileAt } from '@/lib/handlers/actions'
import type { FileViewProps } from '@/lib/handlers/types'
import { WorkspaceConflictError } from '@/lib/workspace/types'
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'

/**
 * Opens a wikilink's target at its heading or block. A link to a note that
 * does not exist yet creates it, at the target's path, as Obsidian does.
 */
export async function followWikiLink(
  file: Pick<FileViewProps, 'client' | 'path'>,
  value: string,
) {
  const { target, heading, block } = parseWikiTarget(value)
  const subpath = block ? `#^${block}` : heading ? `#${heading}` : undefined
  const { client } = file
  const path = target ? await client.resolve(target, file.path) : file.path
  if (path) {
    openFileAt({ client, path }, subpath)
    return
  }
  const created = extname(target) ? target : `${target}.md`
  try {
    await client.write(created, '', { expectedHash: null })
  } catch (error) {
    if (!(error instanceof WorkspaceConflictError)) throw error
  }
  openFileAt({ client, path: created })
}

/**
 * The key a link and its file share: the base name, lowercased, without
 * `.md`, as the workspace resolver keys names.
 */
const nameKey = (path: string) =>
  basename(path).toLowerCase().replace(/\.md$/, '')

/**
 * How a new link should name `path`: the base name when no other file in
 * `paths` shares it, else the path. Notes leave out `.md`; other files keep
 * their extension.
 */
export function linkTarget(path: string, paths: Iterable<string>): string {
  const target = path.replace(/\.md$/, '')
  const key = nameKey(path)
  for (const other of paths)
    if (other !== path && nameKey(other) === key) return target
  return basename(target)
}

/**
 * The files whose name or path matches `query`, best first, matched fuzzily
 * as the quick switcher matches. An empty query lists every file, shallow
 * ones first.
 */
export function rankFiles(
  paths: Array<string>,
  query: string,
  limit = 50,
): Array<string> {
  const want = query.trim()
  if (!want) return paths.toSorted(shallowFirst).slice(0, limit)
  return fuzzysort
    .go(want, paths, {
      keys: [(path: string) => basename(path, '.md'), (path: string) => path],
      limit,
      threshold: 0,
    })
    .toSorted((a, b) => b.score - a.score || shallowFirst(a.obj, b.obj))
    .map((result) => result.obj)
}

const shallowFirst = (a: string, b: string) =>
  a.split('/').length - b.split('/').length || a.localeCompare(b)
