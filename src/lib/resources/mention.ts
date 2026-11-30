// SOURCING: none for the encoding, which is plain percent-encoded fields; the directive text assistant-ui's composer writes (`:type[Label]{name=id}`, components/chat/composer-mentions) and the Markdown link form every editor already round-trips, so a mention an editor cannot render is still a link that keeps its identity. LINK-01 and LINK-05.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { recordReference } from '@/components/crm/reference'
import type { RecordReference } from '@/components/crm/reference'
import { isResourceIdentity } from './types'
import type { ResourceIdentity } from './types'

/**
 * Inserting a mention changes authored content and its reference projection,
 * and nothing else. It does not grant access, invite anyone, notify anyone
 * outside the workspace or start an agent; an action that does is a named
 * operation with its own recipients and authority (LINK-05).
 */
export const MENTION_EFFECTS = {
  changesContent: true,
  grantsAccess: false,
  notifies: false,
  startsAgent: false,
} as const

/** The scheme of the Markdown link a mention is written as. */
export const MENTION_SCHEME = 'theorem-resource:'

const enc = encodeURIComponent
const dec = decodeURIComponent

/** The identity as one token with no braces, brackets or spaces, so a directive or link keeps it intact. */
export function encodeIdentity(resource: ResourceIdentity): string {
  switch (resource.kind) {
    case 'file':
      return ['file', enc(resource.workspaceId), enc(resource.path)].join('|')
    case 'artifact':
      return [
        'artifact',
        enc(resource.artifactId),
        enc(String(resource.revision ?? '')),
      ].join('|')
    case 'message':
      return ['message', enc(resource.threadId), enc(resource.messageId)].join(
        '|',
      )
    case 'run':
      return ['run', enc(resource.runId)].join('|')
    case 'graph-object':
      return [
        'graph-object',
        enc(resource.objectId),
        enc(resource.objectType ?? ''),
      ].join('|')
    case 'record':
      return ['record', enc(resource.objectType), enc(resource.objectId)].join(
        '|',
      )
    case 'document':
      return ['document', enc(resource.documentId)].join('|')
    case 'work-item':
      return ['work-item', enc(resource.itemId)].join('|')
    case 'work-project':
      return ['work-project', enc(resource.projectId)].join('|')
    case 'thread':
      return ['thread', enc(resource.threadId)].join('|')
    case 'extension':
      return ['ext', enc(resource.extensionKind), enc(resource.id)].join('|')
  }
}

/** What a token names: a known identity, or a kind this client does not know, kept verbatim. */
export type DecodedMention =
  | { known: true; resource: ResourceIdentity }
  | { known: false; kind: string; token: string }

export function decodeIdentity(token: string): DecodedMention {
  const [kind = '', ...parts] = token.split('|')
  let fields: string[]
  try {
    fields = parts.map(dec)
  } catch {
    return { known: false, kind, token }
  }
  const [a = '', b = ''] = fields
  const candidate: unknown =
    kind === 'file'
      ? { kind, workspaceId: a, path: b }
      : kind === 'artifact'
        ? { kind, artifactId: a, ...(b && { revision: b }) }
        : kind === 'message'
          ? { kind, threadId: a, messageId: b }
          : kind === 'run'
            ? { kind, runId: a }
            : kind === 'graph-object'
              ? { kind, objectId: a, ...(b && { objectType: b }) }
              : kind === 'record'
                ? { kind, objectType: a, objectId: b }
                : kind === 'document'
                  ? { kind, documentId: a }
                  : kind === 'work-item'
                    ? { kind, itemId: a }
                    : kind === 'work-project'
                      ? { kind, projectId: a }
                      : kind === 'thread'
                        ? { kind, threadId: a }
                        : kind === 'ext'
                          ? { kind: 'extension', extensionKind: a, id: b }
                          : undefined
  return isResourceIdentity(candidate)
    ? { known: true, resource: candidate }
    : { known: false, kind, token }
}

/** Markdown escapes inside a link label. */
const escapeLabel = (label: string) => label.replace(/[\\[\]]/g, '\\$&')

/**
 * The directive kinds Theorem reads in authored text, and the name each
 * writes (`theorem-surface-contracts::resource_api::mention_directive`, the
 * contract every frontend shares). A file or an extension kind has none.
 */
type DirectiveKind =
  | 'record'
  | 'document'
  | 'work-item'
  | 'work-project'
  | 'artifact'
  | 'run'
  | 'conversation'
  | 'message'

const DIRECTIVE_KINDS: ReadonlySet<string> = new Set<DirectiveKind>([
  'record',
  'document',
  'work-item',
  'work-project',
  'artifact',
  'run',
  'conversation',
  'message',
])

/** The directive kind and name Theorem reads for `resource`, or none for a file or an extension kind. */
export function directiveName(
  resource: ResourceIdentity,
): { kind: DirectiveKind; name: string } | undefined {
  const named = (kind: DirectiveKind, id: string) => ({
    kind,
    name: `${kind}:${id}`,
  })
  switch (resource.kind) {
    case 'record':
      return named('record', `${resource.objectType}/${resource.objectId}`)
    case 'document':
      return named('document', resource.documentId)
    case 'graph-object':
      return named('document', resource.objectId)
    case 'work-item':
      return named('work-item', resource.itemId)
    case 'work-project':
      return named('work-project', resource.projectId)
    case 'artifact':
      return named('artifact', resource.artifactId)
    case 'run':
      return named('run', resource.runId)
    case 'thread':
      return named('conversation', resource.threadId)
    case 'message':
      return named('message', `${resource.threadId}/${resource.messageId}`)
    case 'file':
    case 'extension':
      return undefined
  }
}

/**
 * What a directive names, in this client's vocabulary; the inverse of
 * `directiveName`, with Theorem's rules: the name's prefix is the directive
 * kind, and a record or message id is `a/b`. Anything else names nothing.
 */
export function resourceFromDirective(
  kind: string,
  name: string,
): ResourceIdentity | undefined {
  const colon = name.indexOf(':')
  if (colon < 0 || name.slice(0, colon) !== kind) return undefined
  const id = name.slice(colon + 1)
  if (!id.trim()) return undefined
  const pair = () => {
    const slash = id.indexOf('/')
    const a = id.slice(0, slash)
    const b = id.slice(slash + 1)
    return slash > 0 && b ? ([a, b] as const) : undefined
  }
  let candidate: unknown
  switch (kind) {
    case 'record': {
      const ids = pair()
      candidate = ids && { kind, objectType: ids[0], objectId: ids[1] }
      break
    }
    case 'document':
      candidate = { kind, documentId: id }
      break
    case 'work-item':
      candidate = { kind, itemId: id }
      break
    case 'work-project':
      candidate = { kind, projectId: id }
      break
    case 'artifact':
      candidate = { kind, artifactId: id }
      break
    case 'run':
      candidate = { kind, runId: id }
      break
    case 'conversation':
      candidate = { kind: 'thread', threadId: id }
      break
    case 'message': {
      const ids = pair()
      candidate = ids && { kind, threadId: ids[0], messageId: ids[1] }
      break
    }
  }
  return isResourceIdentity(candidate) ? candidate : undefined
}

/**
 * The directive Theorem reads for a mention, as assistant-ui's composer
 * writes it: `:work-item[Label]{name=work-item:wi_1}`, or the quoted form
 * `:work-item{label="A]B" name="work-item:wi_1"}` when the label cannot sit
 * in brackets. None for a file or an extension kind.
 */
export function mentionDirective(
  resource: ResourceIdentity,
  label: string,
): string | undefined {
  const named = directiveName(resource)
  if (!named) return undefined
  const text = label || 'Untitled'
  return text.includes(']') || text.includes('\n') || named.name.includes('}')
    ? `:${named.kind}{label=${JSON.stringify(text)} name=${JSON.stringify(named.name)}}`
    : `:${named.kind}[${text}]{name=${named.name}}`
}

/**
 * A mention as authored text: Theorem's directive where the kind has one,
 * otherwise the Markdown link `[Label](theorem-resource:TOKEN)`, which any
 * editor keeps as a link. The label is a display hint; the identity is the name.
 */
export const mentionMarkdown = (resource: ResourceIdentity, label: string) =>
  mentionDirective(resource, label) ??
  `[${escapeLabel(label || 'Untitled')}](${MENTION_SCHEME}${encodeIdentity(resource)})`

export interface ParsedMention {
  token: string
  label: string
  decoded: DecodedMention
  /** The exact source text, so an unknown or unavailable mention is written back unchanged. */
  raw: string
  start: number
  end: number
}

const LINK = /\[((?:\\.|[^\\\]])*)\]\(theorem-resource:([^)\s]+)\)/g

/** A JSON string literal at the start of `text`, with its length; mirrors Theorem's parser. */
function quoted(text: string): [string, number] | undefined {
  if (!text.startsWith('"')) return undefined
  for (let index = 1; index < text.length; index++) {
    const char = text[index]
    if (char === '\\') index++
    else if (char === '\n') return undefined
    else if (char === '"') {
      try {
        const value: unknown = JSON.parse(text.slice(0, index + 1))
        if (typeof value !== 'string' || !value || [...value].length > 1024)
          return undefined
        return [value, index + 1]
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

const KIND_CHAR = /[A-Za-z0-9_-]/

/** The directive starting at the `:` at `start`, as Theorem reads it (`resource_api::directive_at`). */
function directiveAt(text: string, start: number) {
  let cursor = start + 1
  while (
    cursor < text.length &&
    cursor - start - 1 < 64 &&
    KIND_CHAR.test(text[cursor]!)
  )
    cursor++
  if (cursor === start + 1 || cursor >= text.length) return undefined
  const kind = text.slice(start + 1, cursor)
  let label: string
  let name: string
  let end: number
  if (text[cursor] === '[') {
    const labelStart = cursor + 1
    const close = text.slice(labelStart).search(/[\]\n]/)
    if (close <= 0 || close > 1024 || text[labelStart + close] !== ']')
      return undefined
    label = text.slice(labelStart, labelStart + close)
    const after = labelStart + close + 1
    if (!text.startsWith('{name=', after))
      return { kind, label, name: label, end: after, named: false }
    const nameStart = after + '{name='.length
    const nameEnd = text.slice(nameStart).search(/[}\n]/)
    if (nameEnd <= 0 || nameEnd > 1024 || text[nameStart + nameEnd] !== '}')
      return undefined
    name = text.slice(nameStart, nameStart + nameEnd)
    end = nameStart + nameEnd + 1
  } else if (text.startsWith('{label=', cursor)) {
    let at = cursor + '{label='.length
    const labelPart = quoted(text.slice(at))
    if (!labelPart) return undefined
    label = labelPart[0]
    at += labelPart[1]
    let named = false
    if (text.startsWith(' name=', at)) {
      at += ' name='.length
      const namePart = quoted(text.slice(at))
      if (!namePart) return undefined
      name = namePart[0]
      at += namePart[1]
      named = true
    } else name = label
    if (text[at] !== '}') return undefined
    return { kind, label, name, end: at + 1, named }
  } else return undefined
  return { kind, label, name, end, named: true }
}

/**
 * Every mention directive in `text`, with where it sits. Only Theorem's
 * mention kinds count: another directive (`:tool[...]`) or text that only
 * looks like one is left alone. A mention kind whose name does not decode is
 * returned as unknown, never skipped; one with no name counts only when its
 * label is itself a name that decodes, as Theorem reads it.
 */
export function parseDirectiveMentions(text: string): ParsedMention[] {
  const found: ParsedMention[] = []
  let at = 0
  for (;;) {
    const start = text.indexOf(':', at)
    if (start < 0) break
    const directive = directiveAt(text, start)
    if (!directive || !DIRECTIVE_KINDS.has(directive.kind)) {
      at = start + 1
      continue
    }
    const resource = resourceFromDirective(directive.kind, directive.name)
    // Without a name, the label is the name: it counts only when it names something.
    if (!resource && !directive.named) {
      at = start + 1
      continue
    }
    const raw = text.slice(start, directive.end)
    found.push({
      token: resource ? encodeIdentity(resource) : raw,
      label: directive.label,
      decoded: resource
        ? { known: true, resource }
        : { known: false, kind: directive.kind, token: raw },
      raw,
      start,
      end: directive.end,
    })
    at = directive.end
  }
  return found
}

/** Every `theorem-resource:` link in Markdown, the form mentions were written in before directives. */
function parseLinkMentions(markdown: string): ParsedMention[] {
  const found: ParsedMention[] = []
  for (const match of markdown.matchAll(LINK)) {
    const [raw, label = '', token = ''] = match
    found.push({
      token,
      label: label.replace(/\\(.)/g, '$1'),
      decoded: decodeIdentity(token),
      raw,
      start: match.index,
      end: match.index + raw.length,
    })
  }
  return found
}

/** Every mention in Markdown, directive or link, in order. Unknown kinds are returned, never skipped. */
export function parseMentions(markdown: string): ParsedMention[] {
  const links = parseLinkMentions(markdown)
  const inLink = (at: number) =>
    links.some((link) => at >= link.start && at < link.end)
  const directives = parseDirectiveMentions(markdown).filter(
    (one) => !inLink(one.start),
  )
  return [...links, ...directives].sort((a, b) => a.start - b.start)
}

/**
 * Writes mentions back for a save. A known mention is re-serialized from its
 * identity, as the directive Theorem reads where its kind has one, so an
 * older link becomes a directive; an unknown or unavailable one keeps its raw
 * text, so save never drops a reference it could not render.
 */
export function serializeMentions(markdown: string): string {
  let out = ''
  let at = 0
  for (const one of parseMentions(markdown)) {
    out += markdown.slice(at, one.start)
    out += one.decoded.known
      ? mentionMarkdown(one.decoded.resource, one.label)
      : one.raw
    at = one.end
  }
  return out + markdown.slice(at)
}

/**
 * The ProseMirror node an editor adds for a mention: an inline atom that
 * holds the token and the label hint. The editor keeps its own rendering.
 */
export const MENTION_NODE_SPEC = {
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  attrs: { token: { default: '' }, label: { default: '' } },
  parseDOM: [
    {
      tag: 'span[data-resource-mention]',
      getAttrs: (dom: HTMLElement) => ({
        token: dom.getAttribute('data-resource-mention') ?? '',
        label: dom.textContent,
      }),
    },
  ],
  toDOM: (node: { attrs: { token: string; label: string } }) =>
    [
      'span',
      { 'data-resource-mention': node.attrs.token, class: 'resource-mention' },
      node.attrs.label || 'Untitled',
    ] as const,
}

/**
 * The text for the node's attrs: the directive Theorem reads for a known
 * kind that has one, otherwise a link that keeps the token verbatim.
 */
export const mentionNodeMarkdown = (attrs: {
  token: string
  label: string
}) => {
  const decoded = decodeIdentity(attrs.token)
  const directive = decoded.known
    ? mentionDirective(decoded.resource, attrs.label)
    : undefined
  return (
    directive ??
    `[${escapeLabel(attrs.label || 'Untitled')}](${MENTION_SCHEME}${attrs.token})`
  )
}

/**
 * The context reference a turn carries for a mention, in a shape the chat
 * request already takes. A kind the request has no wire form for (a Work
 * item, a conversation, an extension kind) gives none: the mention stays in
 * the text with its identity, and nothing else is sent.
 */
export function toContextReference(
  resource: ResourceIdentity,
  label: string,
): TheoremContextReference | RecordReference | undefined {
  switch (resource.kind) {
    case 'file':
    case 'artifact':
    case 'message':
    case 'run':
    case 'graph-object':
      return { location: { resource }, label }
    case 'record':
      return recordReference(resource.objectType, resource.objectId, label)
    case 'document':
      // An Index document is read as a graph object, at whatever revision it has when the turn is sent.
      return {
        location: {
          resource: {
            kind: 'graph-object',
            objectId: resource.documentId,
            objectType: 'document',
          },
        },
        label,
      }
    default:
      return undefined
  }
}
