// SOURCING: the media route the earlier canvas already uses: uploads through
// createTrackerClient().uploadMediaAsset (POST /api/media/v1/assets/upload, which
// passes PNG/JPEG/WebP/GIF through untouched and converts other images to PNG), and
// display through GET /api/media/v1/assets/<id> (program-node.tsx, parameter-widgets.tsx).
// The one place the canvas turns an item reference into a URL, or a file into an item.
// Adding a file to a canvas does not save it: it is uploaded as a working file
// (`library=false`) unless the person turned on "Save what I add" (lib/patch/prefs).
// Saving one to the library is its own action (`setInLibrary`).
import { create } from 'zustand'
import { createTrackerClient } from '@/lib/tracker/api'
import { cachedCsrfToken } from '@/lib/theorem/client'
import { kindForName } from './kinds'
import { useCanvasPrefs } from './prefs'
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

/**
 * What a file is. A browser names few 3D formats, so for those the file's own name is
 * believed first; for everything else the browser's word is.
 */
function fileKind(file: { name: string; type: string }): string {
  const named = kindForName(file.name)
  return named?.startsWith('model/') ? named : file.type
}

type UploadAnswer = {
  asset: {
    assetId: string
    digest?: string
    mediaType?: string
    byteLength?: number
    /** Whether the file is in the person's library, not only used on a canvas. */
    inLibrary?: boolean
  }
}

function writeHeaders(purpose: string): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'idempotency-key': `${purpose}:${crypto.randomUUID()}`,
  }
  const csrf = cachedCsrfToken()
  if (csrf) headers['x-csrf-token'] = csrf
  return headers
}

/** POST raw bytes to the media route, for files that are not images. */
async function uploadRaw(file: File, library: boolean): Promise<UploadAnswer> {
  const response = await fetch(
    `${MEDIA_ASSETS}/upload?filename=${encodeURIComponent(file.name)}&library=${library}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...writeHeaders('canvas-upload'),
        'content-type': fileKind(file) || 'application/octet-stream',
      },
      body: file,
    },
  )
  if (!response.ok)
    throw new Error(`Could not upload ${file.name} (${response.status})`)
  return (await response.json()) as UploadAnswer
}

/**
 * What this session has learned about which stored files are in the library, so every
 * place a file is shown agrees. A file it has not heard about counts as not saved.
 */
export const useSavedAssets = create<{ saved: Record<string, boolean> }>(
  () => ({ saved: {} }),
)

function noteSaved(uri: string, saved: boolean) {
  useSavedAssets.setState((state) => ({
    saved: { ...state.saved, [uri]: saved },
  }))
}

/**
 * Learn which stored files are already in the library, so a file saved on another day
 * shows as saved. The server lists the newest 200 at most; anything older stays unknown
 * until it is clicked. Quiet on failure: unknown is the same as before asking.
 */
export async function loadSavedAssets(): Promise<void> {
  try {
    const response = await fetch(`${MEDIA_ASSETS}?limit=200`, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return
    const answer = (await response.json()) as {
      assets?: Array<{ assetId?: string; inLibrary?: boolean }>
    }
    const found: Record<string, boolean> = {}
    for (const asset of answer.assets ?? [])
      if (asset.assetId && asset.inLibrary !== false) found[asset.assetId] = true
    // What this session already learned (a save, a take-out) is newer than the list.
    useSavedAssets.setState((state) => ({ saved: { ...found, ...state.saved } }))
  } catch {
    // Offline or refused: saved state stays unknown.
  }
}

/** Is this reference a stored file that can be saved to the library? */
export const isStoredAsset = (uri: string) => uri.startsWith(ASSET_URI_PREFIX)

/**
 * Save a stored file to the library, or take it out. Taking it out does not remove it
 * from any canvas that uses it. Answers whether it is in the library now.
 */
export async function setInLibrary(
  uri: string,
  saved: boolean,
): Promise<boolean> {
  const response = await fetch(
    `${MEDIA_ASSETS}/${encodeURIComponent(uri)}/library`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: {
        ...writeHeaders('canvas-library'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ saved }),
    },
  )
  if (!response.ok)
    throw new Error(
      saved
        ? `Could not save this to your library (${response.status})`
        : `Could not take this out of your library (${response.status})`,
    )
  const answer = (await response.json()) as UploadAnswer
  const now = answer.asset.inLibrary ?? saved
  noteSaved(uri, now)
  return now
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
  const library = useCanvasPrefs.getState().saveWhatIAdd
  const answer: UploadAnswer = isImage(file)
    ? await createTrackerClient().uploadMediaAsset(file, {
        filename: file.name,
        library,
      })
    : await uploadRaw(file, library)
  const item = itemFromAsset(answer.asset, file)
  // The same file may already be saved from before; the server says which.
  if (item.body.at === 'ref' && answer.asset.inLibrary !== undefined)
    noteSaved(item.body.uri, answer.asset.inLibrary)
  return item
}

/** The item for a stored upload. The server's id already starts with `asset:`. */
export function itemFromAsset(
  asset: UploadAnswer['asset'],
  file: { name: string; type: string },
): Item {
  const named = fileKind(file)
  return {
    // A 3D file keeps the kind its name gives it: a store that does not know the
    // format answers with a kind that says nothing.
    kind:
      (named.startsWith('model/') ? named : asset.mediaType || named) ||
      'application/octet-stream',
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
    kind: fileKind(file) || 'application/octet-stream',
    body: { at: 'ref', uri: URL.createObjectURL(file), bytes: file.size },
    meta: { name: file.name },
  }
}
