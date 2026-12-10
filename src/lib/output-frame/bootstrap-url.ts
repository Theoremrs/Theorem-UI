// SOURCING: resolves the separate-origin credential-free @nteract/output-frame
// bootstrap URL from explicit configuration, <meta name="theorem:output-frame-url">,
// VITE_THEOREM_OUTPUT_FRAME_URL, or the desktop loopback block listener
// (src/lib/blocks/frames.ts blockOrigin()). Never falls back to same-origin.
import { blockOrigin } from '@/lib/blocks/frames'

export const OUTPUT_FRAME_BOOTSTRAP_PATH = '/__output-frame/v2/'
export const OUTPUT_FRAME_META_NAME = 'theorem:output-frame-url'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost'])

/**
 * Validates that `candidate` is an absolute URL on a strictly separate origin
 * from `pageOrigin`, carries no embedded credentials, and uses `https:` (or
 * `http:` strictly on loopback `127.0.0.1` / `localhost`).
 */
export function assertSeparateOutputOrigin(
  candidate: string,
  pageOrigin: string,
): string {
  const trimmed = candidate.trim()
  if (!trimmed) {
    throw new Error('An isolated separate-origin output-frame bootstrap URL is required.')
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error(`Invalid output-frame bootstrap URL: ${trimmed.slice(0, 120)}`)
  }
  if (url.username || url.password) {
    throw new Error('Output-frame bootstrap URL must not embed credentials.')
  }
  const allowedScheme =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  if (!allowedScheme) {
    throw new Error(
      `Output-frame bootstrap URL must use HTTPS (or loopback HTTP), got ${url.origin}.`,
    )
  }
  if (pageOrigin && pageOrigin !== 'null' && url.origin === pageOrigin) {
    throw new Error(
      `Output-frame bootstrap URL (${url.origin}) must be on a separate origin from the host page (${pageOrigin}).`,
    )
  }
  return url.href
}

export interface ResolveOutputFrameUrlOptions {
  explicitUrl?: string
  pageOrigin?: string
  doc?: Document
  envUrl?: string
  resolveBlockOrigin?: () => Promise<string>
}

/**
 * Resolves the separate-origin bootstrap document URL for `@nteract/output-frame`.
 * Fails visibly when neither explicit/meta/env config nor the desktop loopback
 * block listener provides a separate origin.
 */
export async function resolveOutputFrameUrl(
  options: ResolveOutputFrameUrlOptions = {},
): Promise<string> {
  const doc =
    options.doc ?? (typeof document !== 'undefined' ? document : undefined)
  const pageOrigin =
    options.pageOrigin ??
    (typeof window !== 'undefined' ? window.location.origin : '')

  const metaUrl = doc
    ?.querySelector<HTMLMetaElement>(`meta[name="${OUTPUT_FRAME_META_NAME}"]`)
    ?.content.trim()

  const envUrl =
    options.envUrl !== undefined
      ? options.envUrl.trim()
      : typeof import.meta !== 'undefined' &&
          typeof import.meta.env !== 'undefined' &&
          typeof import.meta.env.VITE_THEOREM_OUTPUT_FRAME_URL === 'string'
        ? import.meta.env.VITE_THEOREM_OUTPUT_FRAME_URL.trim()
        : ''

  const configured = options.explicitUrl?.trim() || metaUrl || envUrl
  if (configured) {
    return assertSeparateOutputOrigin(configured, pageOrigin)
  }

  const getOrigin = options.resolveBlockOrigin ?? blockOrigin
  try {
    const origin = await getOrigin()
    return assertSeparateOutputOrigin(
      `${origin.replace(/\/+$/, '')}${OUTPUT_FRAME_BOOTSTRAP_PATH}`,
      pageOrigin,
    )
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(
      `No separate-origin output-frame bootstrap is configured for this environment (${detail}). Configure <meta name="${OUTPUT_FRAME_META_NAME}">, VITE_THEOREM_OUTPUT_FRAME_URL, or start the desktop block listener.`,
      { cause: error },
    )
  }
}
