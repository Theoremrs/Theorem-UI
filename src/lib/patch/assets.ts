// SOURCING: the media route the earlier canvas already uses: uploads through
// createTrackerClient().uploadMediaAsset (POST /api/media/v1/assets/upload, which
// passes PNG/JPEG/WebP/GIF through untouched and converts other images to PNG), and
// display through GET /api/media/v1/assets/<id> (program-node.tsx, parameter-widgets.tsx).
// The one place the canvas turns an item reference into a URL, or a file into an item.
// Uploaded files become items on the node; nothing is added to a library.
import { createTrackerClient } from '@/lib/tracker/api'
import { cachedCsrfToken } from '@/lib/theorem/client'
import { ASSET_URI_PREFIX } from './types'
import type { Item } from './types'

const MEDIA_ASSETS = '/api/media/v1/assets'

/** A URL the browser can load for an item reference, or undefined when it cannot. */
export function assetUrl(
  uri: string,
  options: { preview?: number } = {},
): string | undefined {
  if (uri.startsWith(ASSET_URI_PREFIX)) {
    // The media route is keyed by the whole id, `asset:` included.
    const base = `${MEDIA_ASSETS}/${encodeURIComponent(uri)}`
    return options.preview
      ? `${base}?variant=preview&maxEdge=${options.preview}`
      : base
  }
  if (/^(https?:|data:|blob:)/i.test(uri)) return uri
  return undefined
}

const isImage = (file: File) =>
  file.type.startsWith('image/') ||
  /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?|heic|heif)$/i.test(file.name)

const isSmallText = (file: File) =>
  file.size <= 256 * 1024 &&
  (file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    /\.(txt|md|markdown|json|csv)$/i.test(file.name))

function textKind(file: File) {
  if (file.type) return file.type
  if (/\.json$/i.test(file.name)) return 'application/json'
  if (/\.(md|markdown)$/i.test(file.name)) return 'text/markdown'
  if (/\.csv$/i.test(file.name)) return 'text/csv'
  return 'text/plain'
}

type UploadAnswer = {
  asset: {
    assetId: string
    digest?: string
    mediaType?: string
    byteLength?: number
  }
}

/** POST raw bytes to the media route, for files that are not images. */
async function uploadRaw(file: File): Promise<UploadAnswer> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': file.type || 'application/octet-stream',
    'idempotency-key': `canvas-upload:${crypto.randomUUID()}`,
  }
  const csrf = cachedCsrfToken()
  if (csrf) headers['x-csrf-token'] = csrf
  const response = await fetch(
    `${MEDIA_ASSETS}/upload?filename=${encodeURIComponent(file.name)}`,
    { method: 'POST', credentials: 'include', headers, body: file },
  )
  if (!response.ok)
    throw new Error(`Could not upload ${file.name} (${response.status})`)
  return (await response.json()) as UploadAnswer
}

/**
 * Turn a file into an item. Small text and data files are kept inline; images and
 * other files are uploaded and referenced as `asset:<id>`.
 */
export async function uploadFile(file: File): Promise<Item> {
  if (isSmallText(file)) {
    const content = await file.text()
    const kind = textKind(file)
    if (kind === 'application/json') {
      try {
        return {
          kind,
          body: { at: 'inline', value: JSON.parse(content) },
          meta: { name: file.name },
        }
      } catch {
        // Not valid JSON: keep it as text.
      }
    }
    return {
      kind: kind === 'application/json' ? 'text/plain' : kind,
      body: { at: 'inline', value: content },
      meta: { name: file.name },
    }
  }
  const answer = isImage(file)
    ? await createTrackerClient().uploadMediaAsset(file, {
        filename: file.name,
      })
    : await uploadRaw(file)
  return itemFromAsset(answer.asset, file)
}

/** The item for a stored upload. The server's id already starts with `asset:`. */
export function itemFromAsset(
  asset: UploadAnswer['asset'],
  file: { name: string; type: string },
): Item {
  return {
    kind: asset.mediaType || file.type || 'application/octet-stream',
    body: {
      at: 'ref',
      uri: asset.assetId.startsWith(ASSET_URI_PREFIX)
        ? asset.assetId
        : `${ASSET_URI_PREFIX}${asset.assetId}`,
      ...(asset.digest ? { digest: asset.digest } : {}),
      ...(asset.byteLength ? { bytes: asset.byteLength } : {}),
    },
    meta: { name: file.name },
  }
}

/** Swap the uploader (tests, stories). Returns a function that restores it. */
let uploader: (file: File) => Promise<Item> = uploadFile
export function setUploader(next: (file: File) => Promise<Item>): () => void {
  const previous = uploader
  uploader = next
  return () => {
    uploader = previous
  }
}
export const upload = (file: File) => uploader(file)

/** A local stand-in uploader: files become `blob:` references in this browser only. */
export async function localUpload(file: File): Promise<Item> {
  if (isSmallText(file)) return uploadFile(file)
  return {
    kind: file.type || 'application/octet-stream',
    body: { at: 'ref', uri: URL.createObjectURL(file), bytes: file.size },
    meta: { name: file.name },
  }
}
