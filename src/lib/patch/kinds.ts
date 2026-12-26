// SOURCING: none. Kind matching from theorem-patch/src/item.rs (`kind_matches`,
// `patterns_overlap`, `kind_label`), for palette filtering and previews. Kinds are open
// MIME-shaped strings; nothing here lists them.
import type { Item, JsonValue, NodeStatus, Patch, Wire } from './types'

const isWildcard = (pattern: string) =>
  pattern === '' || pattern === '*' || pattern === '*/*'

const familyOf = (kind: string) => kind.split('/')[0] ?? kind

export function kindMatches(kind: string, pattern: string): boolean {
  const p = pattern.trim()
  if (isWildcard(p)) return true
  if (p.endsWith('/*'))
    return familyOf(kind).toLowerCase() === p.slice(0, -2).toLowerCase()
  return kind.toLowerCase() === p.toLowerCase()
}

export function patternsOverlap(left: string, right: string): boolean {
  const a = left.trim()
  const b = right.trim()
  if (isWildcard(a) || isWildcard(b)) return true
  const fa = a.endsWith('/*') ? a.slice(0, -2) : undefined
  const fb = b.endsWith('/*') ? b.slice(0, -2) : undefined
  if (fa !== undefined && fb !== undefined)
    return fa.toLowerCase() === fb.toLowerCase()
  if (fa !== undefined) return familyOf(b).toLowerCase() === fa.toLowerCase()
  if (fb !== undefined) return familyOf(a).toLowerCase() === fb.toLowerCase()
  return a.toLowerCase() === b.toLowerCase()
}

/** Does `kind` satisfy any of `patterns`? An empty list accepts everything. */
export function accepts(
  patterns: ReadonlyArray<string>,
  kind: string,
): boolean {
  return (
    patterns.length === 0 ||
    patterns.some((pattern) => kindMatches(kind, pattern))
  )
}

/** A plain word for a kind or pattern, for copy people read. */
export function kindLabel(pattern: string): string {
  const p = pattern.trim()
  if (isWildcard(p)) return 'anything'
  if (p === 'text/plain' || p === 'text/markdown') return 'text'
  if (p === 'application/json') return 'data'
  if (p === 'application/pdf') return 'PDF'
  switch (familyOf(p)) {
    case 'image':
      return 'image'
    case 'video':
      return 'video'
    case 'audio':
      return 'audio'
    case 'model':
      return '3D model'
    case 'text':
      return 'text'
    default:
      return p
  }
}

/** How an item should be shown. */
export type PreviewKind =
  'image' | 'video' | 'audio' | 'model' | 'markdown' | 'text' | 'json' | 'file'

export function previewKind(item: Item): PreviewKind {
  const family = familyOf(item.kind)
  if (family === 'image') return 'image'
  if (family === 'video') return 'video'
  if (family === 'audio') return 'audio'
  if (family === 'model') return 'model'
  if (item.body.at === 'ref') return 'file'
  if (item.kind === 'text/markdown') return 'markdown'
  if (family === 'text')
    return typeof item.body.value === 'string' ? 'text' : 'json'
  return typeof item.body.value === 'string' ? 'text' : 'json'
}

/** Text for any item: the string itself, compact JSON, or the reference. */
export function itemText(item: Item): string {
  if (item.body.at === 'ref') return item.body.uri
  const value = item.body.value
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** A display name for an item: its `meta.name`, or the last part of its reference. */
export function itemName(item: Item): string {
  const name = item.meta?.name
  if (typeof name === 'string' && name) return name
  if (item.body.at === 'ref') {
    const uri = item.body.uri
    if (uri.startsWith('data:')) return kindLabel(item.kind)
    const tail = uri.split(/[/?#]/).filter(Boolean).pop()
    return tail ?? uri
  }
  return kindLabel(item.kind)
}

/** Read the `items` parameter the way the crate's `items_param` does. */
export function itemsOf(value: JsonValue | undefined): Array<Item> {
  if (value === undefined || value === null) return []
  const entries = Array.isArray(value) ? value : [value]
  return entries.map((entry): Item => {
    if (typeof entry === 'string')
      return { kind: 'text/plain', body: { at: 'inline', value: entry } }
    if (
      entry &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      typeof entry.kind === 'string' &&
      entry.body &&
      typeof entry.body === 'object' &&
      !Array.isArray(entry.body) &&
      (entry.body.at === 'inline' || entry.body.at === 'ref')
    )
      return entry as unknown as Item
    return { kind: 'application/json', body: { at: 'inline', value: entry } }
  })
}

const EXTENSION_KINDS: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  pdf: 'application/pdf',
  json: 'application/json',
  md: 'text/markdown',
  txt: 'text/plain',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  stl: 'model/stl',
  obj: 'model/obj',
  ply: 'model/ply',
  step: 'model/step',
  stp: 'model/step',
}

/** The kind a file's name says it is, or undefined when the name says nothing. */
export function kindForName(name: string): string | undefined {
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return name.includes('.') ? EXTENSION_KINDS[extension] : undefined
}

/** A kind for a pasted address, guessed from its extension; a page when unknown. */
export function kindForUrl(url: string): string {
  if (url.startsWith('data:')) {
    const mime = url.slice(5).split(/[;,]/)[0]
    return mime || 'application/octet-stream'
  }
  const path = url.split(/[?#]/)[0] ?? url
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return EXTENSION_KINDS[extension] ?? 'text/uri-list'
}

export function looksLikeUrl(text: string): boolean {
  return /^(https?:\/\/|data:)\S+$/i.test(text.trim())
}

/**
 * What a wire carries into its target: an input is what it holds now (its items), not the
 * result it last gave, so pictures added after it last ran count at once. Any other block
 * gives its latest result, current or the stale one it still shows, else what it holds.
 */
export function wireItems(
  patch: Patch,
  status: Record<string, NodeStatus> | undefined,
  wire: Wire,
): Array<Item> {
  const from = patch.nodes.find((node) => node.id === wire.from.node)
  if (!from) return []
  if (from.op === 'input') return itemsOf(from.params?.items)
  const outputs = status?.[from.id]?.outputs
  if (outputs) {
    const port = wire.from.port || Object.keys(outputs)[0] || 'out'
    const found = outputs[port]
    if (found && found.length > 0) return found
  }
  return itemsOf(from.params?.items)
}
