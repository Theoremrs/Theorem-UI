// SOURCING: @theorem/automerge-editorjs (`blockView`, `marksOf`, `outline`, the session's text and mark
// writes), lib/theorem/embeds (`EMBED_LANGUAGE`) and ./page-editors (`PageEditor.edit`, the one undo step).
//
// Find and replace over a page, with no screen in it: what matches, and what a replacement writes. The
// bar in ./page-find-bar only draws and asks.
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type { BlockView, PageDocument, PageSession } from '@theorem/automerge-editorjs'
import { defaultMarkExpand } from '@/lib/pages/write-specs'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import type { PageEditor } from './page-editors'

export interface FindOptions {
  readonly caseSensitive: boolean
  readonly regexp: boolean
}

/** What the regular expression captured, kept so a replacement's `$1` and `$<name>` mean what they meant. */
export interface FindHit {
  readonly captures: readonly (string | undefined)[]
  readonly groups: Readonly<Record<string, string | undefined>> | undefined
  /** The whole block text the match was found in, for `` $` `` and `$'`. */
  readonly input: string
}

export interface PageFindMatch {
  readonly blockId: string
  readonly start: number
  readonly end: number
  readonly text: string
  readonly hit?: FindHit
}

export function buildFindRegex(
  search: string,
  options: FindOptions,
): RegExp | null {
  if (!search) return null
  const pattern = options.regexp
    ? search
    : search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const flags = options.caseSensitive ? 'g' : 'gi'
  try {
    return new RegExp(pattern, flags)
  } catch {
    return null
  }
}

/** A block whose text is for reading and editing; an embed's hidden JSON is not. */
function isSearchable(view: BlockView): boolean {
  if (view.text === '') return false
  return !(view.kind === 'code' && view.attrs.language === EMBED_LANGUAGE)
}

/** Every match in `text`, an empty match skipped, in order. */
function matchesInText(
  regex: RegExp,
  blockId: string,
  text: string,
  keepHit: boolean,
): PageFindMatch[] {
  const found: PageFindMatch[] = []
  regex.lastIndex = 0
  for (;;) {
    const hit = regex.exec(text)
    if (!hit) break
    if (hit[0].length === 0) {
      regex.lastIndex += 1
      if (regex.lastIndex > text.length) break
      continue
    }
    found.push({
      blockId,
      start: hit.index,
      end: hit.index + hit[0].length,
      text: hit[0],
      ...(keepHit
        ? { hit: { captures: hit.slice(1), groups: hit.groups, input: text } }
        : {}),
    })
  }
  return found
}

/** Finds every match across the readable text of `page` in reading order. */
export function findMatchesInPage(
  page: PageDocument,
  search: string,
  options: FindOptions,
): PageFindMatch[] {
  const regex = buildFindRegex(search, options)
  if (!regex) return []
  return outline(page).ordered.flatMap(([blockId]) => {
    const view = blockView(page, blockId)
    return isSearchable(view)
      ? matchesInText(regex, blockId, view.text, options.regexp)
      : []
  })
}

/** `template` with `$&`, `$1`, `$<name>`, `` $` ``, `$'` and `$$` read against what `match` captured. */
export function expandTemplate(template: string, match: PageFindMatch): string {
  const { hit } = match
  if (!hit) return template
  return template.replace(
    /\$(\$|&|`|'|\d{1,2}|<[^>]*>)/g,
    (whole, token: string) => {
      if (token === '$') return '$'
      if (token === '&') return match.text
      if (token === '`') return hit.input.slice(0, match.start)
      if (token === "'") return hit.input.slice(match.end)
      if (token.startsWith('<')) {
        return hit.groups ? (hit.groups[token.slice(1, -1)] ?? '') : whole
      }
      const index = Number(token)
      return index >= 1 && index <= hit.captures.length
        ? (hit.captures[index - 1] ?? '')
        : whole
    },
  )
}

/**
 * Replaces `[start, end)` of a block with `next`, keeping what covered the old text: a mark over the match
 * (a link, bold) now covers the new text, and a mark that reached past it still does.
 */
export function replaceKeepingMarks(
  session: PageSession,
  blockId: string,
  start: number,
  end: number,
  next: string,
): void {
  const covering = marksOf(session.doc, blockId).filter(
    (mark) => mark.end > start && mark.start < end,
  )
  session.deleteText(blockId, start, end - start)
  if (next.length > 0) session.insertText(blockId, start, next)
  const delta = next.length - (end - start)
  for (const mark of covering) {
    const from = Math.min(mark.start, start)
    const to = mark.end >= end ? mark.end + delta : start + next.length
    if (to > from) {
      session.setMark(blockId, from, to, mark.name, mark.value, defaultMarkExpand(mark.name))
    }
  }
}

/** Replaces `match` in `session` when the text there is still what was found; true when it did. */
function replaceMatch(
  session: PageSession,
  match: PageFindMatch,
  replaceWith: string,
  options: FindOptions,
): boolean {
  const current = blockView(session.doc, match.blockId).text
  if (current.slice(match.start, match.end) !== match.text) return false
  const next = options.regexp ? expandTemplate(replaceWith, match) : replaceWith
  replaceKeepingMarks(session, match.blockId, match.start, match.end, next)
  return true
}

/** Replaces a single match as one undo step on `editor`. */
export function replaceOneMatch(
  editor: PageEditor,
  match: PageFindMatch,
  replaceWith: string,
  options: FindOptions,
): void {
  editor.edit('replace', (session) => {
    replaceMatch(session, match, replaceWith, options)
  })
}

/** Replaces every match across the page in one undo step; each block from its end, so offsets hold. */
export function replaceAllMatches(
  editor: PageEditor,
  matches: readonly PageFindMatch[],
  replaceWith: string,
  options: FindOptions,
): number {
  let replaced = 0
  const latestFirst = [...matches].sort(
    (a, b) => (a.blockId < b.blockId ? -1 : a.blockId > b.blockId ? 1 : 0) || b.start - a.start,
  )
  if (latestFirst.length === 0) return 0
  editor.edit('replace all', (session) => {
    for (const match of latestFirst) {
      if (replaceMatch(session, match, replaceWith, options)) replaced += 1
    }
  })
  return replaced
}
