// SOURCING: Bun/Node resolve and dial an approved IP via node:http(s),
// preserving Host and SNI. Bun's fetch ignores undici's connect.lookup, so
// hostname checks alone cannot prevent DNS rebinding into a private network.
// Workers instead use their strictly public platform egress boundary; their
// node:http(s) shim cannot dial IP URLs with a separate SNI name.
//
// Every redirect is manually re-approved, and DNS/connect/body work shares a
// bounded deadline. Only bounded, extracted Open Graph fields are returned
// to the citation renderer, with a bounded in-memory cache.
import dns from 'node:dns/promises'
import https from 'node:https'
import http from 'node:http'
import net from 'node:net'
import {
  decodeHtmlEntities,
  normalizeHtmlMetadataText,
  truncateCodePoints,
} from '../lib/theorem/preview-text'
import {
  linkPreviewMediaHandler,
  registerPreviewMedia,
} from './link-preview-media'
import type { PreviewMediaDescriptor } from './link-preview-media'

export interface LinkMetadata {
  href: string
  title?: string
  description?: string
  image?: string
  siteName?: string
  favicon?: string
  /** Owner-validated same-origin media delivery descriptors (M-01/M-04).
   *  Registered without eager download during metadata discovery (M-02/P-02). */
  media?: {
    image?: PreviewMediaDescriptor
    favicon?: PreviewMediaDescriptor
  }
}

const CACHE_MS = 30 * 60_000
const FAILURE_MS = 5 * 60_000
const MAX_BYTES = 512 * 1024
const TIMEOUT_MS = 6_000
const MAX_REDIRECTS = 3
const MAX_ADDRESSES = 8
// Per process/Worker isolate: serve cached/shared work first, never queue new
// distinct work. Native DNS has its own budget because lookup cannot abort.
const MAX_CONCURRENT_PREVIEWS = 16
const MAX_PENDING_LOOKUPS = 16

const cache = new Map<string, { at: number; value: LinkMetadata | null }>()
const inFlight = new Map<string, Promise<LinkMetadata | null>>()
let pendingLookups = 0

class PreviewOverloadedError extends Error {
  constructor() {
    super('Link preview capacity is temporarily full. Try again shortly.')
    this.name = 'PreviewOverloadedError'
  }
}

/** A hostname this server refuses to dial: loopback, private, link-local. */
function blockedHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '')
  if (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name.endsWith('.local') ||
    name.endsWith('.internal') ||
    name === 'metadata.google.internal'
  )
    return true
  // IPv4 literals in the private/loopback/link-local ranges.
  const v4 = name.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b, c, d] = [
      Number(v4[1]),
      Number(v4[2]),
      Number(v4[3]),
      Number(v4[4]),
    ]
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      // Non-global protocol, documentation and benchmarking allocations.
      // 192.0.0.9/.10 are explicitly public anycast exceptions.
      // https://www.iana.org/assignments/iana-ipv4-special-registry/
      (a === 192 && b === 0 && (c === 2 || (c === 0 && d !== 9 && d !== 10))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    )
      return true
  }
  if (name.includes(':')) {
    // Normalize expanded/mapped IPv6 and cover the whole link-local prefix,
    // not just addresses whose first hextet happens to be exactly fe80.
    let bare: string
    try {
      bare = new URL(
        `http://[${name.replace(/^\[|\]$/g, '')}]/`,
      ).hostname.replace(/^\[|\]$/g, '')
    } catch {
      return true
    }
    const first = parseInt(bare.split(':')[0] || '0', 16)
    if (
      bare === '::1' ||
      bare === '::' ||
      (first & 0xffc0) === 0xfe80 ||
      (first & 0xffc0) === 0xfec0 ||
      (first & 0xfe00) === 0xfc00 ||
      (first & 0xff00) === 0xff00 ||
      bare.startsWith('::ffff:')
    )
      return true
  }
  return false
}

export function publicHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) return undefined
    if (blockedHost(url.hostname)) return undefined
    return url
  } catch {
    return undefined
  }
}

/** Whether one resolved address is public (not loopback/private/link-local). */
export function publicAddress(address: string): boolean {
  const family = net.isIP(address)
  if (family === 0) return false
  // Reuse the literal guard by feeding the address as a URL host.
  const host = family === 6 ? `[${address}]` : address
  return !blockedHost(host)
}

/** Stop waiting for DNS at the shared deadline. Native lookup cannot be
 *  cancelled, so discard any late answer without opening a connection. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
    if (signal.aborted) abort()
  })
}

/** Resolve a host and return its public addresses; throws if none are public. */
async function approvedAddresses(
  hostname: string,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted()
  // URL.hostname includes brackets around IPv6 literals; DNS does not.
  const name = hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(name)) {
    if (!publicAddress(name)) throw new Error('address refused')
    return [name]
  }
  if (pendingLookups >= MAX_PENDING_LOOKUPS) throw new PreviewOverloadedError()
  pendingLookups++
  // Retain the reservation until native work settles, even when abortable
  // stops waiting. The async try/finally also releases a synchronous throw.
  const lookup = (async () => {
    try {
      return await dns.lookup(name, { all: true, verbatim: true })
    } finally {
      pendingLookups--
    }
  })()
  const records = await abortable(lookup, signal)
  const addresses = records
    .map((record) => record.address)
    .filter(publicAddress)
    .slice(0, MAX_ADDRESSES)
  if (addresses.length === 0) throw new Error('no public address')
  return addresses
}

interface PinnedResponse {
  status: number
  headers: Record<string, string>
  body: string
  url: string
}

/** GET one URL by connecting to an approved IP, with the name kept for Host
 *  and SNI. Reads at most MAX_BYTES. Redirects are not followed here. */
function fetchPinned(
  url: URL,
  address: string,
  signal: AbortSignal,
): Promise<PinnedResponse> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const secure = url.protocol === 'https:'
    const mod = secure ? https : http
    let request: http.ClientRequest | undefined
    let response: http.IncomingMessage | undefined
    let settled = false
    let releaseResponseListeners: (() => void) | undefined
    const cleanup = () => {
      signal.removeEventListener('abort', abort)
      releaseResponseListeners?.()
      releaseResponseListeners = undefined
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
      // A deadline rejects the promise AND releases its active connection.
      // Keep error handlers attached for errors emitted during destruction.
      response?.destroy()
      request?.destroy()
    }
    const abort = () => fail(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      request = mod.request(
        {
          host: address,
          port: url.port || (secure ? 443 : 80),
          servername: net.isIP(url.hostname.replace(/^\[|\]$/g, ''))
            ? undefined
            : url.hostname,
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          headers: {
            host: url.host,
            accept: 'text/html,application/xhtml+xml',
            'user-agent':
              'Mozilla/5.0 (compatible; TheoremLinkPreview/1.0; +https://theorem.dev)',
          },
        },
        (incoming) => {
          response = incoming
          incoming.on('error', fail)
          if (settled) {
            incoming.destroy()
            return
          }
          const headers: Record<string, string> = {}
          for (const [name, value] of Object.entries(incoming.headers))
            if (typeof value === 'string') headers[name] = value
          const status = incoming.statusCode ?? 0
          const chunks: Buffer[] = []
          let bytes = 0
          const finish = () => {
            if (settled) return
            settled = true
            cleanup()
            resolve({
              status,
              headers,
              body: Buffer.concat(chunks).toString('utf8'),
              url: url.href,
            })
          }
          if (status >= 300 && status < 400 && headers.location) {
            // A redirect needs only its headers. Release the connection now;
            // its body must not consume the next destination's time budget.
            finish()
            incoming.destroy()
            request?.destroy()
            return
          }
          const data = (chunk: Buffer) => {
            const bounded = chunk.subarray(0, MAX_BYTES - bytes)
            chunks.push(bounded)
            bytes += bounded.byteLength
            if (bytes >= MAX_BYTES) {
              finish()
              incoming.destroy()
              request?.destroy()
            }
          }
          const close = () =>
            fail(new Error('response closed before completion'))
          releaseResponseListeners = () => {
            incoming.off('data', data)
            incoming.off('end', finish)
            incoming.off('close', close)
          }
          incoming.on('data', data)
          incoming.on('end', finish)
          incoming.on('close', close)
        },
      )
      request.on('error', fail)
      request.end()
    } catch (error) {
      fail(error)
    }
  })
}

/** Workers cannot dial arbitrary IP URLs through node:http(s), and their
 *  HTTPS shim does not support a separate SNI name. Use the platform's public
 *  egress boundary instead: vite.config.ts enables global_fetch_strictly_public.
 *  This is selected only by the documented Workers runtime identity, never as
 *  a fallback when a pinned Bun/Node connection fails.
 *
 *  https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public
 *  https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-navigator
 */
function workersRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    navigator.userAgent === 'Cloudflare-Workers'
  )
}

async function fetchPublicWorker(
  url: URL,
  signal: AbortSignal,
): Promise<PinnedResponse> {
  signal.throwIfAborted()
  const response = await fetch(url.href, {
    redirect: 'manual',
    credentials: 'omit',
    signal,
    headers: {
      accept: 'text/html,application/xhtml+xml',
      'user-agent':
        'Mozilla/5.0 (compatible; TheoremLinkPreview/1.0; +https://theorem.dev)',
    },
  })
  const headers = Object.fromEntries(response.headers)
  if (response.status >= 300 && response.status < 400 && headers.location) {
    // Cancellation itself may be slow; following the redirect must not wait
    // for an unused body, while the shared signal still bounds the next hop.
    void response.body?.cancel().catch(() => {})
    signal.throwIfAborted()
    return { status: response.status, headers, body: '', url: url.href }
  }
  const reader = response.body?.getReader()
  const cancel = () => {
    // Cancelling a reader also releases the platform's active fetch connection.
    // Do not let a slow cancellation extend the request deadline.
    void reader?.cancel(signal.reason).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const chunks: Uint8Array[] = []
    let bytes = 0
    if (reader) {
      while (bytes < MAX_BYTES) {
        const { done, value } = await abortable(reader.read(), signal)
        signal.throwIfAborted()
        if (done) break
        const bounded = value.subarray(0, MAX_BYTES - bytes)
        chunks.push(bounded)
        bytes += bounded.byteLength
      }
    }
    return {
      status: response.status,
      headers,
      body: Buffer.concat(chunks).toString('utf8'),
      url: url.href,
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader?.releaseLock()
  }
}

/** Find a tag's closing angle bracket with a forward-only attribute scan.
 *  Quotes delimit quoted values, but remain literal in unquoted values/names. */
function tagEnd(html: string, cursor: number): number {
  let state: 'beforeName' | 'name' | 'afterName' | 'beforeValue' | 'value' =
    'beforeName'
  let quote = ''
  while (cursor < html.length) {
    const character = html.charAt(cursor)
    if (quote) {
      if (character === quote) {
        quote = ''
        state = 'beforeName'
      }
    } else if (character === '>') {
      return cursor
    } else if (state === 'value') {
      if (/[\t\n\f\r ]/.test(character)) state = 'beforeName'
    } else if (state === 'beforeValue') {
      if (character === '"' || character === "'") quote = character
      else if (!/[\t\n\f\r ]/.test(character)) state = 'value'
    } else if (/[\t\n\f\r ]/.test(character)) {
      if (state === 'name') state = 'afterName'
    } else if (character === '/') {
      state = 'beforeName'
    } else if (character === '=' && state !== 'beforeName') {
      state = 'beforeValue'
    } else {
      state = 'name'
    }
    cursor++
  }
  return cursor
}

/** Read a tag's attributes with matching quotes and a monotonic cursor.
 *  Only HTML ASCII whitespace delimits names/values; NBSP stays content. */
function tagAttributes(
  html: string,
  start: number,
  end: number,
): Map<string, string> {
  const attributes = new Map<string, string>()
  let cursor = start
  while (cursor < end) {
    while (cursor < end && /[\t\n\f\r /]/.test(html.charAt(cursor))) cursor++
    const nameStart = cursor
    while (cursor < end && !/[\t\n\f\r /="'<>]/.test(html.charAt(cursor)))
      cursor++
    if (cursor === nameStart) {
      cursor++
      continue
    }
    const name = html.slice(nameStart, cursor).toLowerCase()
    while (cursor < end && /[\t\n\f\r ]/.test(html.charAt(cursor))) cursor++
    let value = ''
    if (html.charAt(cursor) === '=') {
      cursor++
      while (cursor < end && /[\t\n\f\r ]/.test(html.charAt(cursor))) cursor++
      const quote = html.charAt(cursor)
      if (quote === '"' || quote === "'") {
        const valueStart = ++cursor
        while (cursor < end && html.charAt(cursor) !== quote) cursor++
        value = html.slice(valueStart, cursor)
        cursor++
      } else {
        const valueStart = cursor
        while (cursor < end && !/[\t\n\f\r ]/.test(html.charAt(cursor)))
          cursor++
        value = html.slice(valueStart, cursor)
      }
    }
    // HTML keeps the first occurrence of a duplicate attribute.
    if (!attributes.has(name)) attributes.set(name, value)
  }
  return attributes
}

/** Scan the bounded head once. Tag boundaries and attribute values each visit
 *  a character at most once; an unterminated tag cannot restart a suffix scan.
 *  A timer cannot interrupt synchronous parsing, so this bound matters even
 *  though network work already has an elapsed-time deadline. */
function headFields(head: string): {
  metadata: Map<string, string>
  links: Map<string, string>
  title: string | undefined
} {
  const metadata = new Map<string, string>()
  const links = new Map<string, string>()
  let title: string | undefined
  let cursor = 0
  let templateDepth = 0
  const rawTextEnd = /<\/(title|script|style|textarea)(?=[\t\n\f\r />])/gi
  while (cursor < head.length) {
    const opening = head.indexOf('<', cursor)
    if (opening === -1) break
    if (head.startsWith('<!--', opening)) {
      const end = head.indexOf('-->', opening + 4)
      if (end === -1) break
      cursor = end + 3
      continue
    }
    cursor = opening + 1
    const closing = head.charAt(cursor) === '/'
    if (closing) cursor++
    const nameStart = cursor
    while (cursor < head.length && /[^\t\n\f\r />]/.test(head.charAt(cursor)))
      cursor++
    // HTML folds ASCII capitals only; Unicode lookalikes are different tags.
    const name = head
      .slice(nameStart, cursor)
      .replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    const attributesStart = cursor
    cursor = tagEnd(head, cursor)
    if (cursor === head.length) break
    const end = cursor++
    // Template contents belong to a separate document fragment, including
    // nested templates. An unclosed template keeps the remaining input inert.
    if (name === 'template') {
      templateDepth = closing
        ? Math.max(0, templateDepth - 1)
        : templateDepth + 1
      continue
    }
    if (closing) continue

    // These elements contain text, not metadata tags. Skip their contents
    // without searching the same suffix again for every apparent opening tag.
    if (['title', 'script', 'style', 'textarea'].includes(name)) {
      rawTextEnd.lastIndex = cursor
      let match: RegExpExecArray | null
      do {
        match = rawTextEnd.exec(head)
      } while (match && match[1]?.toLowerCase() !== name)
      if (!match) break
      const closingEnd = tagEnd(head, rawTextEnd.lastIndex)
      if (closingEnd === head.length) break
      if (name === 'title' && title === undefined && templateDepth === 0)
        title = head.slice(cursor, match.index)
      cursor = closingEnd + 1
      continue
    }
    if (templateDepth > 0 || (name !== 'meta' && name !== 'link')) continue
    const attributes = tagAttributes(head, attributesStart, end)
    if (name === 'meta') {
      const rawContent = attributes.get('content') ?? ''
      if (!rawContent) continue
      const decodedUrl = decodeHtmlEntities(rawContent).trim()
      let normalizedText: string | undefined
      for (const attribute of ['property', 'name']) {
        const key = attributes.get(attribute)?.toLowerCase()
        if (!key || metadata.has(key)) continue
        const isUrlKey =
          key === 'og:image' ||
          key === 'og:image:secure_url' ||
          key === 'twitter:image'
        const value = isUrlKey
          ? decodedUrl
          : (normalizedText ??= normalizeHtmlMetadataText(rawContent))
        if (value) metadata.set(key, value)
      }
    } else {
      const href = decodeHtmlEntities(attributes.get('href') ?? '').trim()
      if (!href) continue
      for (const rel of (attributes.get('rel') ?? '')
        .toLowerCase()
        .split(/[\t\n\f\r ]+/))
        if (rel && !links.has(rel)) links.set(rel, href)
    }
  }
  return { metadata, links, title }
}

function firstField(
  fields: Map<string, string>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = fields.get(key)
    if (value) return value
  }
  return undefined
}

const absolute = (base: URL, value: string | undefined): string | undefined => {
  if (!value) return undefined
  try {
    const url = new URL(value, base)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

/** The metadata one HTML document carries, against the URL it came from. */
export function extractMetadata(html: string, base: URL): LinkMetadata {
  const {
    metadata,
    links,
    title: documentTitle,
  } = headFields(html.slice(0, 200_000))
  const title =
    firstField(metadata, 'og:title', 'twitter:title') ??
    (normalizeHtmlMetadataText(documentTitle ?? '') || undefined)
  const description = firstField(
    metadata,
    'og:description',
    'twitter:description',
    'description',
  )
  const image = absolute(
    base,
    firstField(metadata, 'og:image:secure_url', 'og:image', 'twitter:image'),
  )
  const siteName = firstField(metadata, 'og:site_name', 'application-name')
  const favicon =
    absolute(base, firstField(links, 'icon', 'shortcut', 'apple-touch-icon')) ??
    absolute(base, '/favicon.ico')
  return {
    href: base.href,
    ...(title && { title: truncateCodePoints(title, 300) }),
    ...(description && { description: truncateCodePoints(description, 500) }),
    ...(image && { image }),
    ...(siteName && { siteName: truncateCodePoints(siteName, 120) }),
    ...(favicon && { favicon }),
  }
}

/** Re-approve every redirect. Bun/Node pin each dial to an approved address;
 *  Workers enforce public-only egress at the platform network boundary. */
async function fetchChecked(url: URL): Promise<PinnedResponse> {
  const controller = new AbortController()
  // One elapsed-time budget includes DNS, address retries, every redirect,
  // TLS connection and body. A socket idle timeout alone permits slow drips.
  const deadline = setTimeout(
    () => controller.abort(new Error('link preview timed out')),
    TIMEOUT_MS,
  )
  const { signal } = controller
  try {
    let current = url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const addresses = await approvedAddresses(current.hostname, signal)
      let response: PinnedResponse | undefined
      let lastError: unknown
      if (workersRuntime()) {
        response = await fetchPublicWorker(current, signal)
      } else {
        for (const address of addresses) {
          try {
            response = await fetchPinned(current, address, signal)
            break
          } catch (error) {
            signal.throwIfAborted()
            lastError = error
          }
        }
      }
      if (!response) throw lastError ?? new Error('connect failed')
      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.location
      ) {
        const next = publicHttpUrl(
          new URL(response.headers.location, current).href,
        )
        if (!next) throw new Error('redirect refused')
        current = next
        continue
      }
      return response
    }
    throw new Error('too many redirects')
  } finally {
    clearTimeout(deadline)
  }
}

/** Resolve one URL's preview metadata; null when it cannot be read.
 *  Temporary capacity exhaustion throws instead of caching a missing result. */
export async function resolveLinkMetadata(
  href: string,
): Promise<LinkMetadata | null> {
  const url = publicHttpUrl(href)
  if (!url) return null
  // Fragments identify passages in the UI, but never reach the HTTP server.
  // Share document metadata without changing the original citation link.
  url.hash = ''
  const cached = cache.get(url.href)
  if (cached && Date.now() - cached.at < (cached.value ? CACHE_MS : FAILURE_MS))
    return cached.value
  const pending = inFlight.get(url.href)
  if (pending) return pending
  if (inFlight.size >= MAX_CONCURRENT_PREVIEWS)
    throw new PreviewOverloadedError()
  // One request per URL prevents a late duplicate failure from replacing a
  // successful cache entry. Release the entry on both success and failure.
  const result = resolveUncachedMetadata(url)
  inFlight.set(url.href, result)
  try {
    return await result
  } finally {
    inFlight.delete(url.href)
  }
}

async function resolveUncachedMetadata(url: URL): Promise<LinkMetadata | null> {
  let value: LinkMetadata | null = null
  try {
    const response = await fetchChecked(url)
    const type = response.headers['content-type'] ?? ''
    if (
      response.status >= 200 &&
      response.status < 300 &&
      type.includes('html')
    ) {
      const finalUrl = publicHttpUrl(response.url) ?? url
      finalUrl.hash = ''
      const meta = extractMetadata(response.body, finalUrl)
      // A page with no title at all is not a preview worth drawing.
      if (meta.title || meta.description || meta.image) {
        // Register approved same-origin media tokens without downloading image
        // payloads eagerly; actual media fetches happen on visible demand (P-02).
        const imageDescriptor = registerPreviewMedia(
          meta.image,
          'card',
          finalUrl.href,
        )
        const faviconDescriptor = registerPreviewMedia(
          meta.favicon,
          'favicon',
          finalUrl.href,
        )
        value = {
          ...meta,
          ...(imageDescriptor || faviconDescriptor
            ? {
                media: {
                  ...(imageDescriptor && { image: imageDescriptor }),
                  ...(faviconDescriptor && { favicon: faviconDescriptor }),
                },
              }
            : {}),
        }
      }
    }
  } catch (error) {
    // Admission is temporary, not evidence that the page lacks metadata.
    if (error instanceof PreviewOverloadedError) throw error
    value = null
  }
  cache.set(url.href, { at: Date.now(), value })
  if (cache.size > 500) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) cache.delete(oldest[0])
  }
  return value
}

/** GET /api/link-preview/v1?url=… or /api/link-preview/v1/media?token=… —
 *  metadata, approved same-origin media delivery, 404 when unavailable, or an
 *  uncached 503 when temporary preview capacity is exhausted. */
export async function linkPreviewHandler({
  request,
}: {
  request: Request
}): Promise<Response> {
  const parsedUrl = new URL(request.url)
  if (parsedUrl.pathname.replace(/\/+$/, '').endsWith('/media')) {
    return linkPreviewMediaHandler({ request })
  }
  const href = parsedUrl.searchParams.get('url')
  if (!href || !publicHttpUrl(href))
    return Response.json(
      { error: 'A public http(s) url query parameter is required.' },
      { status: 400 },
    )
  let metadata: LinkMetadata | null
  try {
    metadata = await resolveLinkMetadata(href)
  } catch (error) {
    if (!(error instanceof PreviewOverloadedError)) throw error
    return Response.json(
      { error: error.message },
      {
        status: 503,
        headers: { 'retry-after': '1', 'cache-control': 'no-store' },
      },
    )
  }
  if (!metadata)
    return Response.json(
      { error: 'No preview metadata could be read for this URL.' },
      { status: 404 },
    )
  return Response.json(metadata, {
    headers: { 'cache-control': 'private, max-age=1800' },
  })
}
