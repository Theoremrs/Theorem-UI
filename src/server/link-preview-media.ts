// SOURCING: Bounded preview-media acquisition and delivery (SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1
// M-01 through M-05, P-02). Reuses public-network-only DNS/IP-pinned transport on Bun/Node
// and strictly public platform fetch on Cloudflare Workers. Validates raster magic bytes and
// dimensions before full decode, enforces finite memory/queue/wire/output ceilings, and serves
// verified bytes only by opaque server-minted tokens without ever redirecting the browser to
// publisher origins.
//
// HONEST DEPLOYMENT BOUNDARY (M-03 / M-04):
// - Wire-byte limits, header pixel ceilings, format validation, concurrency/queue/aggregate
//   memory accounting, and finite LRU cache limits are enforced here.
// - True OS/process-level codec isolation (separate sandboxed worker/subprocess with hard
//   OS memory kill at 64 MiB) and persistent cross-request S3/Neon blob storage with tenant
//   authorization remain backend/deployment dependencies outside this in-process route.
import crypto from 'node:crypto'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { publicAddress, publicHttpUrl } from './link-preview'

export type PreviewMediaKind = 'card' | 'favicon'

export type PreviewMediaStatus =
  | 'pending'
  | 'ready'
  | 'absent'
  | 'denied'
  | 'failed'
  | 'overloaded'
  | 'expired'

export interface PreviewMediaDescriptor {
  /** Approved same-origin delivery route (`/api/link-preview/v1/media?token=...`). */
  url: string
  kind: PreviewMediaKind
  status: PreviewMediaStatus
  width?: number
  height?: number
  contentType?: string
}

export const MEDIA_POLICY = {
  maxInputBytes: 4 * 1024 * 1024,
  maxDecodedPixels: 8_000_000,
  maxSingleDimension: 16_384,
  jobMemoryReservationBytes: 64 * 1024 * 1024,
  maxConcurrentJobs: 2,
  maxAggregateMemoryBytes: 128 * 1024 * 1024,
  maxResidentCacheBytes: 32 * 1024 * 1024,
  maxResidentCacheItems: 256,
  maxPendingDescriptors: 16,
  maxRegisteredTokens: 512,
  maxPendingLookups: 16,
  maxAddresses: 8,
  maxRedirects: 3,
  timeoutMs: 10_000,
  successCacheTtlMs: 30 * 60_000,
  failureCacheTtlMs: 5 * 60_000,
  tokenTtlMs: 30 * 60_000,
  maxRetries: 1,
  cardMaxWidth: 768,
  cardMaxHeight: 432,
  cardMaxOutputBytes: 256 * 1024,
  faviconMaxWidth: 64,
  faviconMaxHeight: 64,
  faviconMaxOutputBytes: 16 * 1024,
} as const

export interface MediaBudgetSnapshot {
  activeJobs: number
  activeJobMemoryBytes: number
  pendingQueueLength: number
  residentCacheItems: number
  residentCacheBytes: number
  registeredTokens: number
  totalChargedMemoryBytes: number
  maxAggregateMemoryBytes: number
}

export interface InspectedRaster {
  format: 'png' | 'jpeg' | 'webp' | 'gif' | 'ico'
  contentType: string
  width: number
  height: number
}

export type RasterInspectionResult =
  | { ok: true; info: InspectedRaster }
  | {
      ok: false
      reason: 'unsupported_format' | 'animated_rejected' | 'pixel_limit_exceeded'
    }

export interface MediaTranscoderInput {
  bytes: Uint8Array
  kind: PreviewMediaKind
  maxWidth: number
  maxHeight: number
  maxOutputBytes: number
  maxDecodedPixels: number
  signal: AbortSignal
}

export type MediaTranscoder = (
  input: MediaTranscoderInput,
) => Promise<{ bytes: Uint8Array; contentType: string } | null>

export interface MediaAcquisitionOutcome {
  status: PreviewMediaStatus
  httpStatus: number
  bytes?: Uint8Array
  contentType?: string
  width?: number
  height?: number
  error?: string
}

const ASCII = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end))

function isAnimatedPng(bytes: Uint8Array): boolean {
  // Scan PNG chunks up to IDAT for the APNG `acTL` animation control chunk.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  const limit = Math.min(bytes.byteLength, 64 * 1024)
  while (offset + 8 <= limit) {
    const length = view.getUint32(offset, false)
    const type = ASCII(bytes, offset + 4, offset + 8)
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND') return false
    const next = offset + 12 + length
    if (next <= offset) return false
    offset = next
  }
  return false
}

function isAnimatedGif(bytes: Uint8Array): boolean {
  // Check for Netscape animation loop extension or multiple image descriptors.
  const limit = Math.min(bytes.byteLength, 64 * 1024)
  let images = 0
  let offset = 13
  // Skip Global Color Table if present.
  const packed = bytes[10] ?? 0
  if ((packed & 0x80) !== 0) {
    offset += 3 * (1 << ((packed & 0x07) + 1))
  }
  while (offset < limit) {
    const marker = bytes[offset]!
    if (marker === 0x3b) break
    if (marker === 0x2c) {
      images += 1
      if (images > 1) return true
      if (offset + 10 >= bytes.byteLength) break
      const imgPacked = bytes[offset + 9]!
      offset += 10
      if ((imgPacked & 0x80) !== 0) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1))
      }
      offset += 1 // LZW minimum code size
      while (offset < bytes.byteLength && bytes[offset]! > 0) {
        offset += 1 + bytes[offset]!
      }
      offset += 1
    } else if (marker === 0x21) {
      const label = bytes[offset + 1]
      if (label === 0xff && offset + 14 < bytes.byteLength) {
        const appId = ASCII(bytes, offset + 3, offset + 11)
        if (appId === 'NETSCAPE' || appId === 'ANIMEXTS') return true
      }
      offset += 2
      while (offset < bytes.byteLength && bytes[offset]! > 0) {
        offset += 1 + bytes[offset]!
      }
      offset += 1
    } else {
      break
    }
  }
  return false
}

function parseJpegDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 2
  while (offset + 4 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) return null
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++
    if (offset >= bytes.byteLength) return null
    const marker = bytes[offset++]!
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (offset + 2 > bytes.byteLength) return null
    const length = view.getUint16(offset, false)
    if (length < 2 || offset + length > bytes.byteLength) return null
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof) {
      if (length < 7) return null
      const height = view.getUint16(offset + 3, false)
      const width = view.getUint16(offset + 5, false)
      return { width, height }
    }
    offset += length
  }
  return null
}

function parseWebpDimensions(
  bytes: Uint8Array,
): { width: number; height: number; animated: boolean } | null {
  if (bytes.byteLength < 30) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunk = ASCII(bytes, 12, 16)
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null
    }
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
      animated: false,
    }
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null
    const bits = view.getUint32(21, true)
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
      animated: false,
    }
  }
  if (chunk === 'VP8X') {
    const flags = bytes[20] ?? 0
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16))
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16))
    return { width, height, animated: (flags & 0x02) !== 0 }
  }
  return null
}

function parseIcoDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.byteLength < 22) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint16(4, true)
  if (count === 0 || 6 + count * 16 > bytes.byteLength) return null
  let maxW = 0
  let maxH = 0
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16
    const w = bytes[entry] === 0 ? 256 : bytes[entry]!
    const h = bytes[entry + 1] === 0 ? 256 : bytes[entry + 1]!
    if (w * h > maxW * maxH) {
      maxW = w
      maxH = h
    }
  }
  return maxW > 0 && maxH > 0 ? { width: maxW, height: maxH } : null
}

/**
 * Inspect binary raster magic bytes and header dimensions BEFORE full pixel
 * allocation. Rejects SVG, HTML, unknown formats, remote animation, and decode
 * bombs exceeding `MEDIA_POLICY.maxDecodedPixels` (8 million pixels).
 */
export function inspectRasterImage(
  bytes: Uint8Array,
  kind: PreviewMediaKind,
): RasterInspectionResult {
  if (bytes.byteLength < 10) {
    return { ok: false, reason: 'unsupported_format' }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let parsed: InspectedRaster | null = null

  // PNG
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a &&
    ASCII(bytes, 12, 16) === 'IHDR'
  ) {
    if (isAnimatedPng(bytes)) return { ok: false, reason: 'animated_rejected' }
    parsed = {
      format: 'png',
      contentType: 'image/png',
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
    }
  }
  // JPEG
  else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const dims = parseJpegDimensions(bytes)
    if (dims) {
      parsed = {
        format: 'jpeg',
        contentType: 'image/jpeg',
        width: dims.width,
        height: dims.height,
      }
    }
  }
  // WebP
  else if (
    bytes.byteLength >= 30 &&
    ASCII(bytes, 0, 4) === 'RIFF' &&
    ASCII(bytes, 8, 12) === 'WEBP'
  ) {
    const dims = parseWebpDimensions(bytes)
    if (!dims) return { ok: false, reason: 'unsupported_format' }
    if (dims.animated) return { ok: false, reason: 'animated_rejected' }
    parsed = {
      format: 'webp',
      contentType: 'image/webp',
      width: dims.width,
      height: dims.height,
    }
  }
  // GIF (static only)
  else if (ASCII(bytes, 0, 6) === 'GIF87a' || ASCII(bytes, 0, 6) === 'GIF89a') {
    if (isAnimatedGif(bytes)) return { ok: false, reason: 'animated_rejected' }
    parsed = {
      format: 'gif',
      contentType: 'image/gif',
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
    }
  }
  // ICO (favicon only)
  else if (
    kind === 'favicon' &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    bytes[3] === 0x00
  ) {
    const dims = parseIcoDimensions(bytes)
    if (dims) {
      parsed = {
        format: 'ico',
        contentType: 'image/x-icon',
        width: dims.width,
        height: dims.height,
      }
    }
  }

  if (!parsed) return { ok: false, reason: 'unsupported_format' }
  if (
    parsed.width <= 0 ||
    parsed.height <= 0 ||
    parsed.width > MEDIA_POLICY.maxSingleDimension ||
    parsed.height > MEDIA_POLICY.maxSingleDimension ||
    parsed.width * parsed.height > MEDIA_POLICY.maxDecodedPixels
  ) {
    return { ok: false, reason: 'pixel_limit_exceeded' }
  }
  return { ok: true, info: parsed }
}

function outputCeilings(kind: PreviewMediaKind) {
  return kind === 'favicon'
    ? {
        maxWidth: MEDIA_POLICY.faviconMaxWidth,
        maxHeight: MEDIA_POLICY.faviconMaxHeight,
        maxOutputBytes: MEDIA_POLICY.faviconMaxOutputBytes,
      }
    : {
        maxWidth: MEDIA_POLICY.cardMaxWidth,
        maxHeight: MEDIA_POLICY.cardMaxHeight,
        maxOutputBytes: MEDIA_POLICY.cardMaxOutputBytes,
      }
}

function fitsOutputCeilings(
  info: InspectedRaster,
  byteLength: number,
  kind: PreviewMediaKind,
): boolean {
  const { maxWidth, maxHeight, maxOutputBytes } = outputCeilings(kind)
  return (
    info.width <= maxWidth &&
    info.height <= maxHeight &&
    byteLength <= maxOutputBytes
  )
}

/** Optional in-process sharp resize/re-encode when sharp is installed (Bun/Node).
 *  Fails closed if sharp is absent (e.g. Workers) or output exceeds caps. */
async function defaultSharpTranscoder(
  input: MediaTranscoderInput,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  try {
    const mod = await import('sharp')
    const sharpFn = mod.default
    if (typeof sharpFn !== 'function') return null
    input.signal.throwIfAborted()
    const output = await sharpFn(Buffer.from(input.bytes), {
      limitInputPixels: input.maxDecodedPixels,
      failOn: 'error',
      animated: false,
    })
      .resize(input.maxWidth, input.maxHeight, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer()
    input.signal.throwIfAborted()
    return { bytes: new Uint8Array(output), contentType: 'image/webp' }
  } catch {
    return null
  }
}

let activeTranscoder: MediaTranscoder = defaultSharpTranscoder

/** Test seam for injecting deterministic transcode or decoder-fault behavior. */
export function setPreviewMediaTranscoder(transcoder?: MediaTranscoder): void {
  activeTranscoder = transcoder ?? defaultSharpTranscoder
}

class MediaOverloadedError extends Error {
  constructor() {
    super('Preview media capacity is temporarily full. Try again shortly.')
    this.name = 'MediaOverloadedError'
  }
}

class MediaTooLargeError extends Error {
  constructor() {
    super('Preview media exceeded the 4 MiB streaming byte limit.')
    this.name = 'MediaTooLargeError'
  }
}

class MediaDeniedError extends Error {
  constructor(message = 'Preview media origin refused.') {
    super(message)
    this.name = 'MediaDeniedError'
  }
}

interface MediaTokenRecord {
  token: string
  url: string
  kind: PreviewMediaKind
  sourceHref: string
  createdAt: number
}

interface CachedMediaEntry {
  at: number
  outcome: MediaAcquisitionOutcome
  chargedBytes: number
}

interface PendingWaiter {
  resolve: () => void
  reject: (error: unknown) => void
  signal?: AbortSignal
}

const tokensById = new Map<string, MediaTokenRecord>()
const tokenIdByKey = new Map<string, string>()
const mediaCache = new Map<string, CachedMediaEntry>()
const inFlightMedia = new Map<string, Promise<MediaAcquisitionOutcome>>()
const pendingQueue: PendingWaiter[] = []

let activeJobs = 0
let activeJobMemoryBytes = 0
let residentCacheBytes = 0
let pendingMediaLookups = 0

let policyOverrides: {
  jobMemoryReservationBytes?: number
  maxAggregateMemoryBytes?: number
  maxConcurrentJobs?: number
  maxPendingDescriptors?: number
  maxResidentCacheBytes?: number
  maxResidentCacheItems?: number
  timeoutMs?: number
  tokenTtlMs?: number
} = {}

const effective = <TKey extends keyof typeof policyOverrides>(
  key: TKey,
): number => policyOverrides[key] ?? MEDIA_POLICY[key]

/** Test seam to reset in-memory media tables and configure bounded ceilings. */
export function resetPreviewMediaState(
  overrides: typeof policyOverrides = {},
): void {
  tokensById.clear()
  tokenIdByKey.clear()
  mediaCache.clear()
  inFlightMedia.clear()
  pendingQueue.length = 0
  activeJobs = 0
  activeJobMemoryBytes = 0
  residentCacheBytes = 0
  pendingMediaLookups = 0
  policyOverrides = { ...overrides }
  activeTranscoder = defaultSharpTranscoder
}

export function getMediaBudgetSnapshot(): MediaBudgetSnapshot {
  const queueBytes = pendingQueue.length * 256
  return {
    activeJobs,
    activeJobMemoryBytes,
    pendingQueueLength: pendingQueue.length,
    residentCacheItems: mediaCache.size,
    residentCacheBytes,
    registeredTokens: tokensById.size,
    totalChargedMemoryBytes:
      activeJobMemoryBytes + residentCacheBytes + queueBytes,
    maxAggregateMemoryBytes: effective('maxAggregateMemoryBytes'),
  }
}

const mediaCacheKey = (url: string, kind: PreviewMediaKind) =>
  `${kind}:${url}`

function deleteCacheEntry(key: string): void {
  const existing = mediaCache.get(key)
  if (!existing) return
  residentCacheBytes = Math.max(0, residentCacheBytes - existing.chargedBytes)
  mediaCache.delete(key)
}

function evictCacheToFit(neededBytes: number): void {
  const maxAggregate = effective('maxAggregateMemoryBytes')
  const maxCacheBytes = effective('maxResidentCacheBytes')
  const maxCacheItems = effective('maxResidentCacheItems')
  while (
    mediaCache.size > 0 &&
    (residentCacheBytes > maxCacheBytes ||
      mediaCache.size > maxCacheItems ||
      activeJobMemoryBytes + residentCacheBytes + neededBytes > maxAggregate)
  ) {
    const oldestKey = mediaCache.keys().next().value
    if (!oldestKey) break
    deleteCacheEntry(oldestKey)
  }
}

function storeCacheEntry(key: string, outcome: MediaAcquisitionOutcome): void {
  deleteCacheEntry(key)
  const chargedBytes = (outcome.bytes?.byteLength ?? 0) + 256
  const maxCacheBytes = effective('maxResidentCacheBytes')
  if (chargedBytes > maxCacheBytes) return
  evictCacheToFit(chargedBytes)
  if (
    activeJobMemoryBytes + residentCacheBytes + chargedBytes >
    effective('maxAggregateMemoryBytes')
  ) {
    return
  }
  mediaCache.set(key, { at: Date.now(), outcome, chargedBytes })
  residentCacheBytes += chargedBytes
}

function readFreshCache(key: string): MediaAcquisitionOutcome | undefined {
  const entry = mediaCache.get(key)
  if (!entry) return undefined
  const ttl =
    entry.outcome.status === 'ready'
      ? MEDIA_POLICY.successCacheTtlMs
      : MEDIA_POLICY.failureCacheTtlMs
  if (Date.now() - entry.at >= ttl) {
    deleteCacheEntry(key)
    return undefined
  }
  // Touch LRU order.
  mediaCache.delete(key)
  mediaCache.set(key, entry)
  return entry.outcome
}

/**
 * Register a candidate publisher media URL discovered during HTML metadata
 * extraction without downloading any image bytes (M-02 / P-02). Returns an
 * approved same-origin descriptor pointing to `/api/link-preview/v1/media?token=...`,
 * or `undefined` when the candidate fails public-URL validation.
 */
export function registerPreviewMedia(
  candidateUrl: string | undefined,
  kind: PreviewMediaKind,
  sourceHref: string,
): PreviewMediaDescriptor | undefined {
  if (!candidateUrl) return undefined
  const parsed = publicHttpUrl(candidateUrl)
  if (!parsed) return undefined
  parsed.hash = ''
  const normalizedUrl = parsed.href
  const key = mediaCacheKey(normalizedUrl, kind)
  const now = Date.now()

  const existingToken = tokenIdByKey.get(key)
  const existingRecord = existingToken ? tokensById.get(existingToken) : undefined
  let token: string
  if (existingRecord && now - existingRecord.createdAt < effective('tokenTtlMs')) {
    token = existingRecord.token
    // Refresh LRU position.
    tokensById.delete(token)
    tokensById.set(token, existingRecord)
  } else {
    if (existingRecord) {
      tokensById.delete(existingRecord.token)
      tokenIdByKey.delete(key)
    }
    token = crypto.randomBytes(18).toString('base64url')
    while (tokensById.size >= MEDIA_POLICY.maxRegisteredTokens) {
      const oldest = tokensById.keys().next().value
      if (!oldest) break
      const removed = tokensById.get(oldest)
      tokensById.delete(oldest)
      if (removed) tokenIdByKey.delete(mediaCacheKey(removed.url, removed.kind))
    }
    tokensById.set(token, {
      token,
      url: normalizedUrl,
      kind,
      sourceHref,
      createdAt: now,
    })
    tokenIdByKey.set(key, token)
  }

  const cached = readFreshCache(key)
  return {
    url: `/api/link-preview/v1/media?token=${encodeURIComponent(token)}`,
    kind,
    status: cached ? cached.status : 'pending',
    ...(cached?.width ? { width: cached.width } : {}),
    ...(cached?.height ? { height: cached.height } : {}),
    ...(cached?.contentType ? { contentType: cached.contentType } : {}),
  }
}

function workersRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    navigator.userAgent === 'Cloudflare-Workers'
  )
}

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

async function approvedMediaAddresses(
  hostname: string,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted()
  const name = hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(name)) {
    if (!publicAddress(name)) throw new MediaDeniedError('address refused')
    return [name]
  }
  if (pendingMediaLookups >= MEDIA_POLICY.maxPendingLookups) {
    throw new MediaOverloadedError()
  }
  pendingMediaLookups++
  const lookup = (async () => {
    try {
      return await dns.lookup(name, { all: true, verbatim: true })
    } finally {
      pendingMediaLookups--
    }
  })()
  const records = await abortable(lookup, signal)
  const addresses = records
    .map((record) => record.address)
    .filter(publicAddress)
    .slice(0, MEDIA_POLICY.maxAddresses)
  if (addresses.length === 0) throw new MediaDeniedError('no public address')
  return addresses
}

interface BinaryResponse {
  status: number
  headers: Record<string, string>
  body: Uint8Array
}

function fetchPinnedBinary(
  url: URL,
  address: string,
  signal: AbortSignal,
): Promise<BinaryResponse> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const secure = url.protocol === 'https:'
    const mod = secure ? https : http
    let request: http.ClientRequest | undefined
    let response: http.IncomingMessage | undefined
    let settled = false
    let releaseListeners: (() => void) | undefined
    const cleanup = () => {
      signal.removeEventListener('abort', abort)
      releaseListeners?.()
      releaseListeners = undefined
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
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
            accept: 'image/webp,image/png,image/jpeg,image/gif,image/x-icon;q=0.8',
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
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (typeof value === 'string') headers[name.toLowerCase()] = value
          }
          const status = incoming.statusCode ?? 0
          if (status >= 300 && status < 400 && headers.location) {
            settled = true
            cleanup()
            resolve({ status, headers, body: new Uint8Array(0) })
            incoming.destroy()
            request?.destroy()
            return
          }
          const chunks: Buffer[] = []
          let bytes = 0
          const finish = () => {
            if (settled) return
            settled = true
            cleanup()
            resolve({
              status,
              headers,
              body: new Uint8Array(Buffer.concat(chunks)),
            })
          }
          const onData = (chunk: Buffer) => {
            bytes += chunk.byteLength
            // Streaming byte ceiling: never trust Content-Length alone.
            if (bytes > MEDIA_POLICY.maxInputBytes) {
              fail(new MediaTooLargeError())
              return
            }
            chunks.push(chunk)
          }
          const onClose = () =>
            fail(new Error('media response closed before completion'))
          releaseListeners = () => {
            incoming.off('data', onData)
            incoming.off('end', finish)
            incoming.off('close', onClose)
          }
          incoming.on('data', onData)
          incoming.on('end', finish)
          incoming.on('close', onClose)
        },
      )
      request.on('error', fail)
      request.end()
    } catch (error) {
      fail(error)
    }
  })
}

async function fetchWorkerBinary(
  url: URL,
  signal: AbortSignal,
): Promise<BinaryResponse> {
  signal.throwIfAborted()
  const response = await fetch(url.href, {
    redirect: 'manual',
    credentials: 'omit',
    signal,
    headers: {
      accept: 'image/webp,image/png,image/jpeg,image/gif,image/x-icon;q=0.8',
      'user-agent':
        'Mozilla/5.0 (compatible; TheoremLinkPreview/1.0; +https://theorem.dev)',
    },
  })
  const headers = Object.fromEntries(response.headers)
  if (response.status >= 300 && response.status < 400 && headers.location) {
    void response.body?.cancel().catch(() => {})
    signal.throwIfAborted()
    return { status: response.status, headers, body: new Uint8Array(0) }
  }
  const reader = response.body?.getReader()
  const cancel = () => {
    void reader?.cancel(signal.reason).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const chunks: Uint8Array[] = []
    let bytes = 0
    if (reader) {
      for (;;) {
        const { done, value } = await abortable(reader.read(), signal)
        signal.throwIfAborted()
        if (done) break
        bytes += value.byteLength
        if (bytes > MEDIA_POLICY.maxInputBytes) {
          throw new MediaTooLargeError()
        }
        chunks.push(value)
      }
    }
    return {
      status: response.status,
      headers,
      body: new Uint8Array(Buffer.concat(chunks)),
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader?.releaseLock()
  }
}

async function fetchCheckedMedia(
  url: URL,
  signal: AbortSignal,
): Promise<BinaryResponse> {
  let current = url
  for (let hop = 0; hop <= MEDIA_POLICY.maxRedirects; hop++) {
    const addresses = await approvedMediaAddresses(current.hostname, signal)
    let response: BinaryResponse | undefined
    let lastError: unknown
    if (workersRuntime()) {
      response = await fetchWorkerBinary(current, signal)
    } else {
      for (const address of addresses) {
        try {
          response = await fetchPinnedBinary(current, address, signal)
          break
        } catch (error) {
          if (
            error instanceof MediaTooLargeError ||
            error instanceof MediaDeniedError ||
            signal.aborted
          ) {
            throw error
          }
          lastError = error
        }
      }
    }
    if (!response) throw lastError ?? new Error('media connect failed')
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.location
    ) {
      const next = publicHttpUrl(
        new URL(response.headers.location, current).href,
      )
      if (!next) throw new MediaDeniedError('media redirect refused')
      current = next
      continue
    }
    return response
  }
  throw new Error('too many media redirects')
}

function canAdmitJob(): boolean {
  const reservation = effective('jobMemoryReservationBytes')
  const maxConcurrent = effective('maxConcurrentJobs')
  if (activeJobs >= maxConcurrent) return false
  evictCacheToFit(reservation)
  return (
    activeJobMemoryBytes + residentCacheBytes + reservation <=
    effective('maxAggregateMemoryBytes')
  )
}

function pumpPendingQueue(): void {
  while (pendingQueue.length > 0 && canAdmitJob()) {
    const waiter = pendingQueue.shift()!
    if (waiter.signal?.aborted) continue
    activeJobs++
    activeJobMemoryBytes += effective('jobMemoryReservationBytes')
    waiter.resolve()
  }
}

async function acquireJobSlot(signal: AbortSignal): Promise<() => void> {
  signal.throwIfAborted()
  const reservation = effective('jobMemoryReservationBytes')
  let released = false
  const release = () => {
    if (released) return
    released = true
    activeJobs = Math.max(0, activeJobs - 1)
    activeJobMemoryBytes = Math.max(0, activeJobMemoryBytes - reservation)
    pumpPendingQueue()
  }

  if (canAdmitJob()) {
    activeJobs++
    activeJobMemoryBytes += reservation
    return release
  }

  if (pendingQueue.length >= effective('maxPendingDescriptors')) {
    throw new MediaOverloadedError()
  }

  // Wait in the bounded descriptor queue until capacity frees or deadline hits.
  await new Promise<void>((resolve, reject) => {
    const waiter: PendingWaiter = { resolve, reject, signal }
    const onAbort = () => {
      const index = pendingQueue.indexOf(waiter)
      if (index !== -1) pendingQueue.splice(index, 1)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    waiter.resolve = () => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }
    pendingQueue.push(waiter)
  })
  return release
}

async function acquireUncachedMedia(
  url: URL,
  kind: PreviewMediaKind,
): Promise<MediaAcquisitionOutcome> {
  const controller = new AbortController()
  const deadline = setTimeout(
    () => controller.abort(new Error('preview media timed out')),
    effective('timeoutMs'),
  )
  let release: (() => void) | undefined
  try {
    release = await acquireJobSlot(controller.signal)
    const response = await fetchCheckedMedia(url, controller.signal)
    if (response.status < 200 || response.status >= 300) {
      return {
        status: 'failed',
        httpStatus: 404,
        error: 'Preview media could not be retrieved.',
      }
    }
    const inspected = inspectRasterImage(response.body, kind)
    if (!inspected.ok) {
      if (inspected.reason === 'pixel_limit_exceeded') {
        return {
          status: 'failed',
          httpStatus: 422,
          error: 'Preview media exceeded decoded pixel ceiling.',
        }
      }
      return {
        status: 'denied',
        httpStatus: 415,
        error: 'Preview media format is not an approved static raster.',
      }
    }

    if (fitsOutputCeilings(inspected.info, response.body.byteLength, kind)) {
      return {
        status: 'ready',
        httpStatus: 200,
        bytes: response.body,
        contentType: inspected.info.contentType,
        width: inspected.info.width,
        height: inspected.info.height,
      }
    }

    const { maxWidth, maxHeight, maxOutputBytes } = outputCeilings(kind)
    const transcoded = await activeTranscoder({
      bytes: response.body,
      kind,
      maxWidth,
      maxHeight,
      maxOutputBytes,
      maxDecodedPixels: MEDIA_POLICY.maxDecodedPixels,
      signal: controller.signal,
    })
    if (!transcoded) {
      return {
        status: 'failed',
        httpStatus: 422,
        error:
          'Preview media exceeds derivative ceilings and bounded transcoding is unavailable.',
      }
    }
    const verifiedOutput = inspectRasterImage(transcoded.bytes, kind)
    if (
      !verifiedOutput.ok ||
      !fitsOutputCeilings(verifiedOutput.info, transcoded.bytes.byteLength, kind)
    ) {
      return {
        status: 'failed',
        httpStatus: 422,
        error: 'Preview media derivative failed output validation.',
      }
    }
    return {
      status: 'ready',
      httpStatus: 200,
      bytes: transcoded.bytes,
      contentType: verifiedOutput.info.contentType,
      width: verifiedOutput.info.width,
      height: verifiedOutput.info.height,
    }
  } catch (error) {
    if (error instanceof MediaOverloadedError) {
      return {
        status: 'overloaded',
        httpStatus: 503,
        error: error.message,
      }
    }
    if (error instanceof MediaTooLargeError) {
      return {
        status: 'failed',
        httpStatus: 413,
        error: error.message,
      }
    }
    if (error instanceof MediaDeniedError) {
      return {
        status: 'denied',
        httpStatus: 403,
        error: error.message,
      }
    }
    return {
      status: 'failed',
      httpStatus: 502,
      error: 'Preview media could not be loaded.',
    }
  } finally {
    clearTimeout(deadline)
    // Reservation releases only after underlying network/transcode settles.
    release?.()
  }
}

/** Resolve one opaque media token into verified raster bytes or an honest status. */
export async function resolvePreviewMediaByToken(
  token: string,
): Promise<MediaAcquisitionOutcome> {
  const record = tokensById.get(token)
  if (!record) {
    return {
      status: 'absent',
      httpStatus: 404,
      error: 'Unknown preview media token.',
    }
  }
  if (Date.now() - record.createdAt >= effective('tokenTtlMs')) {
    tokensById.delete(token)
    tokenIdByKey.delete(mediaCacheKey(record.url, record.kind))
    return {
      status: 'expired',
      httpStatus: 410,
      error: 'Preview media token has expired.',
    }
  }
  const url = publicHttpUrl(record.url)
  if (!url) {
    return {
      status: 'denied',
      httpStatus: 403,
      error: 'Preview media origin refused.',
    }
  }
  const key = mediaCacheKey(record.url, record.kind)
  const cached = readFreshCache(key)
  if (cached) return cached

  const pending = inFlightMedia.get(key)
  if (pending) return pending

  const work = (async () => {
    const outcome = await acquireUncachedMedia(url, record.kind)
    // Never cache temporary capacity overload so retries can recover cleanly.
    if (outcome.status !== 'overloaded') {
      storeCacheEntry(key, outcome)
    }
    return outcome
  })()
  inFlightMedia.set(key, work)
  try {
    return await work
  } finally {
    inFlightMedia.delete(key)
  }
}

/**
 * GET /api/link-preview/v1/media?token=<opaque-token>
 * Delivers owner-validated raster derivatives from this origin without ever
 * accepting arbitrary publisher URLs or redirecting the browser off-origin.
 */
export async function linkPreviewMediaHandler({
  request,
}: {
  request: Request
}): Promise<Response> {
  const params = new URL(request.url).searchParams
  if (params.has('url')) {
    return Response.json(
      { error: 'Arbitrary media URLs are not accepted; use an approved token.' },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    )
  }
  const token = params.get('token')
  if (!token || !/^[A-Za-z0-9_-]{8,128}$/.test(token)) {
    return Response.json(
      { error: 'A valid preview media token is required.' },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    )
  }
  const outcome = await resolvePreviewMediaByToken(token)
  if (outcome.status === 'ready' && outcome.bytes && outcome.contentType) {
    return new Response(new Uint8Array(outcome.bytes), {
      status: 200,
      headers: {
        'content-type': outcome.contentType,
        'content-length': String(outcome.bytes.byteLength),
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'referrer-policy': 'no-referrer',
        'cache-control': 'private, max-age=1800',
      },
    })
  }
  if (outcome.status === 'overloaded') {
    return Response.json(
      { status: outcome.status, error: outcome.error },
      {
        status: 503,
        headers: { 'retry-after': '1', 'cache-control': 'no-store' },
      },
    )
  }
  return Response.json(
    { status: outcome.status, error: outcome.error },
    {
      status: outcome.httpStatus,
      headers: {
        'cache-control':
          outcome.status === 'expired' || outcome.status === 'absent'
            ? 'no-store'
            : 'private, max-age=300',
      },
    },
  )
}
