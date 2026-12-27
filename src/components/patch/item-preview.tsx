// SOURCING: react-markdown + remark-gfm (the app's markdown renderer) for markdown
// items; native <img>/<video>/<audio>; a small JSON tree of <details>. Shows one item
// by its kind, or several as a strip. Media URLs come only from lib/patch/assets.
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { assetUrl } from '@/lib/patch/assets'
import { itemName, itemText, kindLabel, previewKind } from '@/lib/patch/kinds'
import type { Item, JsonValue } from '@/lib/patch/types'
import { cn } from '@/lib/utils'

function JsonTree({
  value,
  name,
  depth = 0,
}: {
  value: JsonValue
  name?: string
  depth?: number
}) {
  const label =
    name !== undefined ? <span className="text-ink-muted">{name}: </span> : null
  if (value === null || typeof value !== 'object')
    return (
      <div className="truncate">
        {label}
        <span
          className={typeof value === 'string' ? 'text-ink' : 'text-ink-muted'}
        >
          {typeof value === 'string' ? `"${value}"` : String(value)}
        </span>
      </div>
    )
  const entries: Array<[string, JsonValue]> = Array.isArray(value)
    ? value.map((entry, index) => [String(index), entry])
    : Object.entries(value)
  return (
    <details open={depth < 1} className="[&>summary]:cursor-default">
      <summary className="truncate text-ink-muted">
        {label}
        {Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}
      </summary>
      <div className="ms-3 border-s border-separator ps-1.5">
        {entries.slice(0, 50).map(([key, entry]) => (
          <JsonTree key={key} name={key} value={entry} depth={depth + 1} />
        ))}
        {entries.length > 50 && (
          <div className="text-ink-faint">{entries.length - 50} more</div>
        )}
      </div>
    </details>
  )
}

function FileChip({ item }: { item: Item }) {
  const url = item.body.at === 'ref' ? assetUrl(item.body.uri) : undefined
  const name = itemName(item)
  const chip = (
    <span className="inline-flex max-w-full items-center gap-1 rounded border border-separator bg-artifact px-1.5 py-0.5 text-[11px] text-ink">
      <span className="truncate">{name}</span>
      <span className="shrink-0 text-ink-faint">{kindLabel(item.kind)}</span>
    </span>
  )
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="nodrag max-w-full"
    >
      {chip}
    </a>
  ) : (
    chip
  )
}

/** One item, shown by its kind. `compact` is the thumbnail used in strips and trays. */
export function ItemPreview({
  item,
  compact = false,
}: {
  item: Item
  compact?: boolean
}) {
  const kind = previewKind(item)
  const url =
    item.body.at === 'ref'
      ? assetUrl(
          item.body.uri,
          compact && kind === 'image' ? { preview: 256 } : {},
        )
      : undefined
  const posterUrl =
    kind === 'video'
      ? typeof item.meta?.posterAssetId === 'string'
        ? assetUrl(
            item.meta.posterAssetId,
            compact ? { preview: 256 } : {},
          )
        : typeof item.meta?.posterUrl === 'string'
          ? item.meta.posterUrl
          : undefined
      : undefined
  switch (kind) {
    case 'image':
      return url ? (
        <img
          src={url}
          alt={itemName(item)}
          draggable={false}
          className={cn(
            'block rounded-sm',
            // Alone, a picture keeps its own shape; among others it is a thumbnail.
            compact
              ? 'size-14 bg-artifact object-cover'
              : 'mx-auto max-h-96 max-w-full',
          )}
        />
      ) : (
        <FileChip item={item} />
      )
    case 'video':
      return url ? (
        <video
          src={url}
          poster={posterUrl}
          controls={!compact}
          muted={compact}
          playsInline
          preload="metadata"
          aria-label={itemName(item)}
          className={cn(
            'nodrag rounded-sm',
            compact ? 'size-14 object-cover' : 'max-h-56 w-full',
          )}
        />
      ) : (
        <FileChip item={item} />
      )
    case 'audio':
      return url && !compact ? (
        <audio src={url} controls className="nodrag w-full" />
      ) : (
        <FileChip item={item} />
      )
    case 'markdown':
      return (
        <div
          className={cn(
            'nowheel prose-sm overflow-auto text-xs text-ink [&_p]:my-1',
            compact ? 'line-clamp-3 w-28' : 'max-h-48',
          )}
        >
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {itemText(item)}
          </ReactMarkdown>
        </div>
      )
    case 'text':
      return (
        <p
          className={cn(
            'nowheel overflow-auto text-xs whitespace-pre-wrap text-ink',
            compact ? 'line-clamp-3 w-28' : 'max-h-48',
          )}
        >
          {itemText(item)}
        </p>
      )
    case 'json':
      return (
        <div
          className={cn(
            'nowheel overflow-auto font-mono text-[11px]',
            compact ? 'max-h-14 w-28' : 'max-h-48',
          )}
        >
          <JsonTree
            value={item.body.at === 'inline' ? item.body.value : null}
          />
        </div>
      )
    // A 3D model stands on the ground by itself (model-face.tsx); among other things
    // in a tile it is named, as a file is.
    case 'model':
    case 'file':
      return <FileChip item={item} />
  }
}

/** A result: one item large, several as a small strip. */
export function ItemsPreview({
  items,
  dim = false,
}: {
  items: ReadonlyArray<Item>
  dim?: boolean
}) {
  if (items.length === 0) return null
  return (
    <div
      data-slot="node-result"
      className={cn('transition-opacity', dim && 'opacity-55')}
    >
      {items.length === 1 ? (
        <ItemPreview item={items[0]!} />
      ) : (
        <div className="nowheel flex gap-1.5 overflow-x-auto pb-1">
          {items.map((item, index) => (
            <div key={index} className="shrink-0">
              <ItemPreview item={item} compact />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
