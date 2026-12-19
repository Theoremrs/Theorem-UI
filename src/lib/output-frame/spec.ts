// SOURCING: adapts Pages anywidget/module view compilation and code-vs-data plan
// diffing from nteract/nteract apps/pages/shared/{anywidget-spec,module-view,view-spec}.ts
// and viewer/anywidget-view.ts (commit 29fbe1dd35157de90f42d44e840a5c17353dc021,
// BSD-3-Clause) onto Theorem's canonical source references (AppDocument,
// ArtifactStore ResultRef/Blob, WorkspaceClient). Reuses @nteract/output-frame/schema's
// checkAnywidgetSpec directly so validation never drifts.
import type { AnywidgetSpec, WidgetDefinition } from '@nteract/output-frame'
import { checkAnywidgetSpec } from '@nteract/output-frame/schema'
import { isDigest } from '@/lib/blocks/artifact-runtime/digest'
import type { Digest, IntegerText } from '@/lib/blocks/artifact-runtime/types'

/** Standard Anywidget Front-End Module (AFM) portable component MIME type. */
export const AFM_MEDIA_TYPE = 'application/vnd.anywidget.afm+json' as const
/** Pages source-bound Anywidget v2 specification MIME type. */
export const PAGES_ANYWIDGET_MEDIA_TYPE =
  'application/vnd.nteract.anywidget.v2+json' as const
/** Pages source-bound ES module view specification MIME type. */
export const PAGES_MODULE_VIEW_MEDIA_TYPE =
  'application/vnd.nteract.module-view.v1+json' as const

export const OUTPUT_VIEW_MEDIA_TYPES = [
  AFM_MEDIA_TYPE,
  PAGES_ANYWIDGET_MEDIA_TYPE,
  PAGES_MODULE_VIEW_MEDIA_TYPE,
] as const

export type OutputViewMediaType = (typeof OUTPUT_VIEW_MEDIA_TYPES)[number]

/** Maximum JSON spec envelope size (matches Pages 64 KiB cap). */
export const MAX_OUTPUT_SPEC_BYTES = 64 * 1024
/** Maximum distinct source bindings per view (matches @nteract/output-frame). */
export const MAX_OUTPUT_SOURCES = 32
/** Maximum module helper imports per view (matches @nteract/output-frame). */
export const MAX_OUTPUT_IMPORTS = 16
/** Maximum data/ files per module view (matches @nteract/output-frame). */
export const MAX_OUTPUT_DATA_FILES = 32

export const ESM_MEDIA_TYPE = 'text/javascript'
export const CSS_MEDIA_TYPE = 'text/css'

/**
 * Execution models supported by Theorem's shared interactive output frame:
 * - `local-afm`: standalone/Pages/pinned Anywidget or Module View (`save_changes()`
 *   is a viewer-local no-op and `send()` refuses — never pretending kernel comms exist).
 * - `live-kernel-comm`: live kernel-backed Anywidget AFM bound to an authorized,
 *   lease-fenced notebook session (`save_changes()` -> `CommsDoc` + Python widget
 *   update; `send()` -> bidirectional custom message + binary buffers).
 */
export type OutputExecutionModel = 'local-afm' | 'live-kernel-comm'

export interface OutputKernelCommSpec {
  notebookId: string
  sessionId: string
  commId: string
  leaseEpoch: number
}

export type BindingMode = 'follow' | 'pin'

/**
 * Canonical Theorem source binding: maps directly onto existing Theorem owners
 * (`AppDocument`, `ArtifactStore`, `WorkspaceClient`, or digest-pinned inline
 * bytes) without introducing a parallel source catalog or document store.
 */
export type TheoremSourceBinding =
  | {
      kind: 'document'
      documentId: string
      mode: BindingMode
      position?: IntegerText
      contentDigest?: string
      mediaType?: string
    }
  | {
      kind: 'workspace-file'
      workspaceId: string
      path: string
      mode: BindingMode
      /** Lowercase 64-hex SHA-256 hash when pinned. */
      hash?: string
      mediaType?: string
    }
  | {
      kind: 'result'
      resultId: Digest
      contentDigest?: Digest
      runId?: string
      /** Immutable ArtifactStore results support `pin` only (no backend head/SSE). */
      mode: 'pin'
      mediaType?: string
    }
  | {
      kind: 'blob'
      digest: Digest
      /** Immutable ArtifactStore blobs support `pin` only. */
      mode: 'pin'
      mediaType: string
    }
  | {
      kind: 'source-head'
      headId: string
      mode: BindingMode
      revision?: IntegerText
      contentDigest?: Digest
      mediaType?: string
    }
  | {
      kind: 'inline'
      text?: string
      base64?: string
      mediaType: string
      /** Mandatory SHA-256 content pin even for self-contained AFM imports. */
      digest: Digest
    }

export type DependencyRole =
  | 'module'
  | 'stylesheet'
  | 'import'
  | 'buffer'
  | 'file'

export interface OutputDependency {
  /** Private transfer name inside this mount (`asset_0`, `entry`, `import/x`, `data/y`). */
  name: string
  role: DependencyRole
  /** Code assets govern frame identity; data assets stream via `handle.setData`. */
  channel: 'code' | 'data'
  binding: TheoremSourceBinding
  location: string
  expectedMediaType?: string
}

export interface CompiledOutputView {
  format: 'afm' | 'pages-anywidget' | 'pages-module'
  mediaType: OutputViewMediaType
  executionModel: OutputExecutionModel
  title: string
  allowCodeReload: boolean
  /** Canonical JSON fingerprint of the authored spec structure. */
  specFingerprint: string
  dependencies: ReadonlyArray<OutputDependency>
  /** Compiled `@nteract/output-frame` AnywidgetSpec (absent for `pages-module`). */
  anywidgetSpec?: AnywidgetSpec
  /** Optional provenance run ID carried from an artifact/result envelope. */
  runId?: string
  /** Optional live kernel comm session binding (ignored on pinned revisions). */
  kernelComm?: OutputKernelCommSpec
}

export type CompileOutputResult =
  | { ok: true; compiled: CompiledOutputView }
  | { ok: false; error: string }

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const IMPORT_NAME = /^[a-z][a-z0-9-]{0,63}$/
const DATA_ALIAS = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const MODEL_ID = /^[A-Za-z0-9_-]{1,128}$/
const SOURCE_HEAD_ID = /^[A-Za-z0-9._:/-]{1,128}$/
const HEX_64 = /^[0-9a-f]{64}$/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function hasForbiddenKeysDeep(value: unknown, depth = 0): boolean {
  if (depth > 32 || value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeysDeep(item, depth + 1))
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true
    if (
      hasForbiddenKeysDeep(
        (value as Record<string, unknown>)[key],
        depth + 1,
      )
    )
      return true
  }
  return false
}

function nonEmptyString(value: unknown, max = 512): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

function normalizeMime(mime: string): string {
  return (mime.split(';')[0] ?? mime).trim().toLowerCase()
}

export function canonicalSourceId(binding: TheoremSourceBinding): string {
  switch (binding.kind) {
    case 'document':
      return `document:${binding.documentId}`
    case 'workspace-file':
      return `workspace-file:${binding.workspaceId}:${binding.path}`
    case 'result':
      return `result:${binding.resultId}`
    case 'blob':
      return `blob:${binding.digest}`
    case 'source-head':
      return `source-head:${binding.headId}`
    case 'inline':
      return `inline:${binding.digest}`
  }
}

export function bindingModeOf(binding: TheoremSourceBinding): BindingMode {
  return binding.kind === 'inline' ? 'pin' : binding.mode
}

function parseSourceBinding(
  raw: unknown,
  location: string,
  expectedMediaType?: string,
): TheoremSourceBinding {
  if (!isPlainRecord(raw)) {
    throw new Error(`${location} must be a canonical Theorem source binding object.`)
  }
  const kind = raw.kind
  if (typeof kind !== 'string') {
    throw new Error(`${location}.kind is required.`)
  }

  let parsed: TheoremSourceBinding
  switch (kind) {
    case 'document': {
      if (!nonEmptyString(raw.documentId, 256)) {
        throw new Error(`${location}.documentId must be a non-empty string.`)
      }
      const mode = raw.mode
      if (mode !== 'follow' && mode !== 'pin') {
        throw new Error(`${location}.mode must be "follow" or "pin".`)
      }
      if (
        mode === 'pin' &&
        !nonEmptyString(raw.position, 64) &&
        !nonEmptyString(raw.contentDigest, 128)
      ) {
        throw new Error(
          `${location} pinned document binding requires position or contentDigest.`,
        )
      }
      parsed = {
        kind: 'document',
        documentId: raw.documentId,
        mode,
        ...(nonEmptyString(raw.position, 64) && { position: raw.position }),
        ...(nonEmptyString(raw.contentDigest, 128) && {
          contentDigest: raw.contentDigest,
        }),
        ...(nonEmptyString(raw.mediaType, 128) && {
          mediaType: normalizeMime(raw.mediaType),
        }),
      }
      break
    }
    case 'workspace-file': {
      if (!nonEmptyString(raw.workspaceId, 128)) {
        throw new Error(`${location}.workspaceId must be a non-empty string.`)
      }
      if (
        !nonEmptyString(raw.path, 512) ||
        raw.path.startsWith('/') ||
        raw.path.includes('..') ||
        raw.path.includes('\\')
      ) {
        throw new Error(
          `${location}.path must be a clean workspace-relative POSIX path.`,
        )
      }
      const mode = raw.mode
      if (mode !== 'follow' && mode !== 'pin') {
        throw new Error(`${location}.mode must be "follow" or "pin".`)
      }
      if (mode === 'pin') {
        if (typeof raw.hash !== 'string' || !HEX_64.test(raw.hash)) {
          throw new Error(
            `${location} pinned workspace-file binding requires a 64-hex SHA-256 hash.`,
          )
        }
      }
      parsed = {
        kind: 'workspace-file',
        workspaceId: raw.workspaceId,
        path: raw.path,
        mode,
        ...(typeof raw.hash === 'string' &&
          HEX_64.test(raw.hash) && { hash: raw.hash }),
        ...(nonEmptyString(raw.mediaType, 128) && {
          mediaType: normalizeMime(raw.mediaType),
        }),
      }
      break
    }
    case 'result': {
      if (!isDigest(raw.resultId)) {
        throw new Error(`${location}.resultId must be a sha256:<64-hex> digest.`)
      }
      if (raw.mode !== 'pin') {
        throw new Error(
          `${location}: ArtifactStore results are immutable and support mode "pin" only (backend has no mutable result head/SSE route).`,
        )
      }
      if (raw.contentDigest !== undefined && !isDigest(raw.contentDigest)) {
        throw new Error(`${location}.contentDigest must be a sha256 digest.`)
      }
      parsed = {
        kind: 'result',
        resultId: raw.resultId,
        mode: 'pin',
        ...(raw.contentDigest !== undefined && {
          contentDigest: raw.contentDigest,
        }),
        ...(nonEmptyString(raw.runId, 128) && { runId: raw.runId }),
        ...(nonEmptyString(raw.mediaType, 128) && {
          mediaType: normalizeMime(raw.mediaType),
        }),
      }
      break
    }
    case 'blob': {
      if (!isDigest(raw.digest)) {
        throw new Error(`${location}.digest must be a sha256:<64-hex> digest.`)
      }
      if (raw.mode !== 'pin') {
        throw new Error(
          `${location}: ArtifactStore blobs are immutable and support mode "pin" only.`,
        )
      }
      if (!nonEmptyString(raw.mediaType, 128)) {
        throw new Error(`${location}.mediaType is required for blob bindings.`)
      }
      parsed = {
        kind: 'blob',
        digest: raw.digest,
        mode: 'pin',
        mediaType: normalizeMime(raw.mediaType),
      }
      break
    }
    case 'source-head': {
      if (
        typeof raw.headId !== 'string' ||
        !SOURCE_HEAD_ID.test(raw.headId) ||
        raw.headId.includes('..')
      ) {
        throw new Error(
          `${location}.headId must be 1..=128 ASCII [A-Za-z0-9._:/-] characters without "..".`,
        )
      }
      const mode = raw.mode
      if (mode !== 'follow' && mode !== 'pin') {
        throw new Error(`${location}.mode must be "follow" or "pin".`)
      }
      if (raw.contentDigest !== undefined && !isDigest(raw.contentDigest)) {
        throw new Error(`${location}.contentDigest must be a sha256 digest.`)
      }
      if (
        mode === 'pin' &&
        !nonEmptyString(raw.revision, 64) &&
        raw.contentDigest === undefined
      ) {
        throw new Error(
          `${location} pinned source-head binding requires revision or contentDigest.`,
        )
      }
      parsed = {
        kind: 'source-head',
        headId: raw.headId,
        mode,
        ...(nonEmptyString(raw.revision, 64) && { revision: raw.revision }),
        ...(raw.contentDigest !== undefined && {
          contentDigest: raw.contentDigest,
        }),
        ...(nonEmptyString(raw.mediaType, 128) && {
          mediaType: normalizeMime(raw.mediaType),
        }),
      }
      break
    }
    case 'inline': {
      if (!isDigest(raw.digest)) {
        throw new Error(
          `${location}.digest must pin the SHA-256 digest of inline bytes.`,
        )
      }
      if (!nonEmptyString(raw.mediaType, 128)) {
        throw new Error(`${location}.mediaType is required for inline bindings.`)
      }
      const hasText = typeof raw.text === 'string'
      const hasBase64 = typeof raw.base64 === 'string'
      if (hasText === hasBase64) {
        throw new Error(
          `${location} inline binding must provide exactly one of text or base64.`,
        )
      }
      parsed = {
        kind: 'inline',
        ...(hasText ? { text: raw.text as string } : { base64: raw.base64 as string }),
        mediaType: normalizeMime(raw.mediaType),
        digest: raw.digest,
      }
      break
    }
    default:
      throw new Error(`${location}: unsupported source binding kind "${kind}".`)
  }

  if (
    expectedMediaType &&
    parsed.mediaType &&
    normalizeMime(parsed.mediaType) !== normalizeMime(expectedMediaType)
  ) {
    throw new Error(
      `${location} requires mediaType "${expectedMediaType}", got "${parsed.mediaType}".`,
    )
  }
  return parsed
}

function assertCodePinning(
  binding: TheoremSourceBinding,
  location: string,
  allowCodeReload: boolean,
) {
  if (!allowCodeReload && bindingModeOf(binding) === 'follow') {
    throw new Error(
      `${location}: code/style/library assets must be pinned to an accepted revision (set allowCodeReload: true only when explicit remount on code updates is authorized).`,
    )
  }
}

/**
 * Compiles either:
 * - Standard AFM (`application/vnd.anywidget.afm+json`)
 * - Pages Anywidget v2 (`application/vnd.nteract.anywidget.v2+json`)
 * - Pages Module View (`application/vnd.nteract.module-view.v1+json`)
 * into a bounded, validated `CompiledOutputView` with explicit code vs data channels.
 */
export function compileOutputViewSpec(
  rawInput: unknown,
  options: { defaultMediaType?: OutputViewMediaType } = {},
): CompileOutputResult {
  try {
    let parsedInput: unknown = rawInput
    if (typeof rawInput === 'string') {
      if (new TextEncoder().encode(rawInput).byteLength > MAX_OUTPUT_SPEC_BYTES) {
        return {
          ok: false,
          error: `Output spec exceeds the ${MAX_OUTPUT_SPEC_BYTES / 1024} KiB limit.`,
        }
      }
      parsedInput = JSON.parse(rawInput)
    }
    if (!isPlainRecord(parsedInput)) {
      return { ok: false, error: 'Output view spec must be a plain JSON object.' }
    }
    if (hasForbiddenKeysDeep(parsedInput)) {
      return {
        ok: false,
        error: 'Output view spec contains a forbidden prototype property name.',
      }
    }
    const serialized = JSON.stringify(parsedInput)
    if (new TextEncoder().encode(serialized).byteLength > MAX_OUTPUT_SPEC_BYTES) {
      return {
        ok: false,
        error: `Output spec exceeds the ${MAX_OUTPUT_SPEC_BYTES / 1024} KiB limit.`,
      }
    }

    const declaredMedia =
      typeof parsedInput.mediaType === 'string'
        ? normalizeMime(parsedInput.mediaType)
        : options.defaultMediaType ??
          (typeof parsedInput._esm === 'string'
            ? AFM_MEDIA_TYPE
            : 'files' in parsedInput
              ? PAGES_MODULE_VIEW_MEDIA_TYPE
              : PAGES_ANYWIDGET_MEDIA_TYPE)

    if (
      declaredMedia !== AFM_MEDIA_TYPE &&
      declaredMedia !== PAGES_ANYWIDGET_MEDIA_TYPE &&
      declaredMedia !== PAGES_MODULE_VIEW_MEDIA_TYPE
    ) {
      return {
        ok: false,
        error: `Unsupported output media type "${declaredMedia}".`,
      }
    }

    const title =
      typeof parsedInput.title === 'string' && parsedInput.title.trim()
        ? parsedInput.title.trim().slice(0, 200)
        : 'Interactive output'
    const allowCodeReload = parsedInput.allowCodeReload === true
    const runId = nonEmptyString(parsedInput.runId, 128)
      ? parsedInput.runId
      : undefined

    if (declaredMedia === AFM_MEDIA_TYPE) {
      return compileStandardAfm(parsedInput, {
        title,
        allowCodeReload,
        specFingerprint: serialized,
        runId,
      })
    }
    if (declaredMedia === PAGES_MODULE_VIEW_MEDIA_TYPE) {
      return compilePagesModule(parsedInput, {
        title,
        allowCodeReload,
        specFingerprint: serialized,
        runId,
      })
    }
    return compilePagesAnywidget(parsedInput, {
      title,
      allowCodeReload,
      specFingerprint: serialized,
      runId,
    })
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function parseKernelCommSpec(
  raw: unknown,
  location: string,
): OutputKernelCommSpec | undefined {
  if (raw === undefined) return undefined
  if (!isPlainRecord(raw)) {
    throw new Error(`${location} must be { notebookId, sessionId, commId, leaseEpoch }.`)
  }
  const allowed = new Set(['notebookId', 'sessionId', 'commId', 'leaseEpoch'])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown field "${key}" in ${location}.`)
    }
  }
  if (!nonEmptyString(raw.notebookId, 128) || !SOURCE_HEAD_ID.test(raw.notebookId) || raw.notebookId.includes('..')) {
    throw new Error(`${location}.notebookId must be 1..=128 ASCII [A-Za-z0-9._:/-] characters without "..".`)
  }
  if (!nonEmptyString(raw.sessionId, 128) || !SOURCE_HEAD_ID.test(raw.sessionId) || raw.sessionId.includes('..')) {
    throw new Error(`${location}.sessionId must be 1..=128 ASCII [A-Za-z0-9._:/-] characters without "..".`)
  }
  if (!nonEmptyString(raw.commId, 128) || !SOURCE_HEAD_ID.test(raw.commId) || raw.commId.includes('..')) {
    throw new Error(`${location}.commId must be 1..=128 ASCII [A-Za-z0-9._:/-] characters without "..".`)
  }
  if (
    typeof raw.leaseEpoch !== 'number' ||
    !Number.isSafeInteger(raw.leaseEpoch) ||
    raw.leaseEpoch < 1
  ) {
    throw new Error(`${location}.leaseEpoch must be a positive safe integer.`)
  }
  return {
    notebookId: raw.notebookId,
    sessionId: raw.sessionId,
    commId: raw.commId,
    leaseEpoch: raw.leaseEpoch,
  }
}

function compileStandardAfm(
  raw: Record<string, unknown>,
  meta: {
    title: string
    allowCodeReload: boolean
    specFingerprint: string
    runId?: string
  },
): CompileOutputResult {
  if (typeof raw._esm !== 'string' || !raw._esm.trim()) {
    throw new Error('Standard AFM component requires a non-empty _esm module string.')
  }
  if (!isDigest(raw._esmDigest)) {
    throw new Error(
      'Standard AFM component requires _esmDigest (sha256:<64-hex>) to pin executable code.',
    )
  }
  const dependencies: Array<OutputDependency> = [
    {
      name: 'asset_0',
      role: 'module',
      channel: 'code',
      location: 'afm._esm',
      expectedMediaType: ESM_MEDIA_TYPE,
      binding: {
        kind: 'inline',
        text: raw._esm,
        mediaType: ESM_MEDIA_TYPE,
        digest: raw._esmDigest,
      },
    },
  ]

  let cssName: string | undefined
  if (raw._css !== undefined) {
    if (typeof raw._css !== 'string') {
      throw new Error('Standard AFM _css must be a string.')
    }
    if (!isDigest(raw._cssDigest)) {
      throw new Error(
        'Standard AFM component with _css requires _cssDigest (sha256:<64-hex>).',
      )
    }
    cssName = 'asset_1'
    dependencies.push({
      name: cssName,
      role: 'stylesheet',
      channel: 'code',
      location: 'afm._css',
      expectedMediaType: CSS_MEDIA_TYPE,
      binding: {
        kind: 'inline',
        text: raw._css,
        mediaType: CSS_MEDIA_TYPE,
        digest: raw._cssDigest,
      },
    })
  }

  const state = raw.state === undefined ? {} : raw.state
  if (!isPlainRecord(state)) {
    throw new Error('Standard AFM state must be a plain JSON object.')
  }

  const buffers: Array<string> = []
  const bufferPaths: Array<Array<string | number>> = []
  if (raw.buffers !== undefined) {
    if (!Array.isArray(raw.buffers) || raw.buffers.length > MAX_OUTPUT_SOURCES) {
      throw new Error(`AFM buffers must list at most ${MAX_OUTPUT_SOURCES} entries.`)
    }
    for (const [index, entry] of raw.buffers.entries()) {
      const at = `afm.buffers[${index}]`
      if (!isPlainRecord(entry) || !Array.isArray(entry.path)) {
        throw new Error(`${at} must be { source, path }.`)
      }
      const binding = parseSourceBinding(entry.source, `${at}.source`)
      const name = `asset_${dependencies.length}`
      dependencies.push({
        name,
        role: 'buffer',
        channel: 'data',
        location: `${at}.source`,
        expectedMediaType: binding.mediaType,
        binding,
      })
      buffers.push(name)
      bufferPaths.push(entry.path as Array<string | number>)
    }
  }

  const spec: AnywidgetSpec = {
    _esm: 'asset_0',
    ...(cssName && { _css: cssName }),
    state,
    ...(buffers.length > 0 && { buffers, buffer_paths: bufferPaths }),
  }
  const checked = checkAnywidgetSpec(spec)
  if (!checked.ok) throw new Error(`afm: ${checked.error}`)

  const kernelComm = parseKernelCommSpec(raw.kernelComm, 'afm.kernelComm')

  return {
    ok: true,
    compiled: {
      format: 'afm',
      mediaType: AFM_MEDIA_TYPE,
      executionModel: kernelComm ? 'live-kernel-comm' : 'local-afm',
      title: meta.title,
      allowCodeReload: meta.allowCodeReload,
      specFingerprint: meta.specFingerprint,
      dependencies,
      anywidgetSpec: spec,
      runId: meta.runId,
      ...(kernelComm && { kernelComm }),
    },
  }
}

function compilePagesAnywidget(
  raw: Record<string, unknown>,
  meta: {
    title: string
    allowCodeReload: boolean
    specFingerprint: string
    runId?: string
  },
): CompileOutputResult {
  const dependencies: Array<OutputDependency> = []
  const namesByKey = new Map<string, string>()

  const registerDep = (
    rawBinding: unknown,
    role: DependencyRole,
    location: string,
  ): string => {
    const expectedMediaType =
      role === 'module' || role === 'import'
        ? ESM_MEDIA_TYPE
        : role === 'stylesheet'
          ? CSS_MEDIA_TYPE
          : undefined
    const binding = parseSourceBinding(rawBinding, location, expectedMediaType)
    const channel: 'code' | 'data' = role === 'buffer' ? 'data' : 'code'
    if (channel === 'code') {
      assertCodePinning(binding, location, meta.allowCodeReload)
    }
    const key = `${channel}:${JSON.stringify(binding)}`
    let name = namesByKey.get(key)
    if (!name) {
      if (namesByKey.size >= MAX_OUTPUT_SOURCES) {
        throw new Error(
          `A widget view can reference at most ${MAX_OUTPUT_SOURCES} distinct sources.`,
        )
      }
      name = `asset_${namesByKey.size}`
      namesByKey.set(key, name)
    }
    dependencies.push({
      name,
      role,
      channel,
      binding,
      location,
      expectedMediaType: expectedMediaType ?? binding.mediaType,
    })
    return name
  }

  const buildDef = (
    node: unknown,
    location: string,
    isRoot: boolean,
  ): WidgetDefinition => {
    if (!isPlainRecord(node)) {
      throw new Error(`${location} must be a widget definition object.`)
    }
    const allowed = new Set([
      'module',
      'stylesheet',
      'state',
      'buffers',
      ...(isRoot
        ? ['mediaType', 'title', 'models', 'imports', 'allowCodeReload', 'runId', 'kernelComm']
        : []),
    ])
    for (const key of Object.keys(node)) {
      if (!allowed.has(key)) {
        throw new Error(`Unknown field "${key}" in ${location}.`)
      }
    }
    const esmName = registerDep(node.module, 'module', `${location}.module`)
    const cssName =
      node.stylesheet !== undefined
        ? registerDep(node.stylesheet, 'stylesheet', `${location}.stylesheet`)
        : undefined
    const def: WidgetDefinition = {
      _esm: esmName,
      ...(cssName && { _css: cssName }),
      ...(node.state !== undefined && {
        state: node.state as Record<string, unknown>,
      }),
    }
    if (node.buffers !== undefined) {
      if (
        !Array.isArray(node.buffers) ||
        node.buffers.length > MAX_OUTPUT_SOURCES
      ) {
        throw new Error(
          `${location}.buffers must list at most ${MAX_OUTPUT_SOURCES} { source, path } pairs.`,
        )
      }
      def.buffers = []
      def.buffer_paths = []
      for (const [index, entry] of node.buffers.entries()) {
        const at = `${location}.buffers[${index}]`
        if (!isPlainRecord(entry) || !Array.isArray(entry.path)) {
          throw new Error(`${at} must be a { source, path } pair.`)
        }
        def.buffers.push(registerDep(entry.source, 'buffer', `${at}.source`))
        def.buffer_paths.push(entry.path as Array<string | number>)
      }
    }
    return def
  }

  const rootDef = buildDef(raw, 'spec', true)
  const spec: AnywidgetSpec = { ...rootDef }

  if (raw.models !== undefined) {
    if (!isPlainRecord(raw.models)) {
      throw new Error('spec.models must map model IDs to widget definitions.')
    }
    const entries = Object.entries(raw.models)
    if (entries.length >= MAX_OUTPUT_SOURCES) {
      throw new Error(`At most ${MAX_OUTPUT_SOURCES} widget models are allowed.`)
    }
    spec.models = {}
    for (const [id, child] of entries) {
      if (!MODEL_ID.test(id) || id === 'root' || FORBIDDEN_KEYS.has(id)) {
        throw new Error(`Invalid child model ID "${id}".`)
      }
      spec.models[id] = buildDef(child, `spec.models.${id}`, false)
    }
  }

  if (raw.imports !== undefined) {
    appendImports(raw.imports, dependencies, meta.allowCodeReload)
  }

  const checked = checkAnywidgetSpec(spec)
  if (!checked.ok) throw new Error(`spec: ${checked.error}`)

  const kernelComm = parseKernelCommSpec(raw.kernelComm, 'spec.kernelComm')

  return {
    ok: true,
    compiled: {
      format: 'pages-anywidget',
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      executionModel: kernelComm ? 'live-kernel-comm' : 'local-afm',
      title: meta.title,
      allowCodeReload: meta.allowCodeReload,
      specFingerprint: meta.specFingerprint,
      dependencies,
      anywidgetSpec: spec,
      runId: meta.runId,
      ...(kernelComm && { kernelComm }),
    },
  }
}

function compilePagesModule(
  raw: Record<string, unknown>,
  meta: {
    title: string
    allowCodeReload: boolean
    specFingerprint: string
    runId?: string
  },
): CompileOutputResult {
  const allowed = new Set([
    'mediaType',
    'title',
    'module',
    'files',
    'imports',
    'allowCodeReload',
    'runId',
  ])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown field "${key}" in module view spec.`)
    }
  }
  const entryBinding = parseSourceBinding(
    raw.module,
    'spec.module',
    ESM_MEDIA_TYPE,
  )
  assertCodePinning(entryBinding, 'spec.module', meta.allowCodeReload)

  const dependencies: Array<OutputDependency> = [
    {
      name: 'entry',
      role: 'module',
      channel: 'code',
      binding: entryBinding,
      location: 'spec.module',
      expectedMediaType: ESM_MEDIA_TYPE,
    },
  ]

  if (raw.files !== undefined) {
    if (!isPlainRecord(raw.files)) {
      throw new Error('spec.files must map data aliases to source bindings.')
    }
    const entries = Object.entries(raw.files)
    if (entries.length > MAX_OUTPUT_DATA_FILES) {
      throw new Error(
        `A module view may bind at most ${MAX_OUTPUT_DATA_FILES} data files.`,
      )
    }
    for (const [alias, source] of entries) {
      if (!DATA_ALIAS.test(alias) || FORBIDDEN_KEYS.has(alias)) {
        throw new Error(`Invalid module data file alias "${alias}".`)
      }
      const binding = parseSourceBinding(source, `spec.files.${alias}`)
      dependencies.push({
        name: `data/${alias}`,
        role: 'file',
        channel: 'data',
        binding,
        location: `spec.files.${alias}`,
        expectedMediaType: binding.mediaType,
      })
    }
  }

  if (raw.imports !== undefined) {
    appendImports(raw.imports, dependencies, meta.allowCodeReload)
  }

  return {
    ok: true,
    compiled: {
      format: 'pages-module',
      mediaType: PAGES_MODULE_VIEW_MEDIA_TYPE,
      executionModel: 'local-afm',
      title: meta.title,
      allowCodeReload: meta.allowCodeReload,
      specFingerprint: meta.specFingerprint,
      dependencies,
      runId: meta.runId,
    },
  }
}

function appendImports(
  rawImports: unknown,
  dependencies: Array<OutputDependency>,
  allowCodeReload: boolean,
) {
  if (!isPlainRecord(rawImports)) {
    throw new Error('spec.imports must map bare import names to source bindings.')
  }
  const entries = Object.entries(rawImports)
  if (entries.length > MAX_OUTPUT_IMPORTS) {
    throw new Error(
      `At most ${MAX_OUTPUT_IMPORTS} module helper imports are supported.`,
    )
  }
  for (const [name, source] of entries) {
    if (!IMPORT_NAME.test(name) || FORBIDDEN_KEYS.has(name)) {
      throw new Error(`Invalid helper import bare name "${name}".`)
    }
    const binding = parseSourceBinding(
      source,
      `spec.imports.${name}`,
      ESM_MEDIA_TYPE,
    )
    assertCodePinning(binding, `spec.imports.${name}`, allowCodeReload)
    dependencies.push({
      name: `import/${name}`,
      role: 'import',
      channel: 'code',
      binding,
      location: `spec.imports.${name}`,
      expectedMediaType: ESM_MEDIA_TYPE,
    })
  }
}

export interface ResolvedAssetIdentity {
  digest: Digest
  mediaType: string
  revision: string
}

export interface OutputRenderPlan {
  title: string
  codeKey: string
  codeAssets: Readonly<Record<string, ResolvedAssetIdentity>>
  dataAssets: Readonly<Record<string, ResolvedAssetIdentity>>
}

/**
 * Separates resolved dependencies into immutable code identity (`codeKey`) vs
 * live-updatable data inputs (`dataAssets`). Frame lifetime follows `codeKey`;
 * data-only updates stream via `handle.setData(...)` without re-running code.
 */
export function planOutputView(
  compiled: CompiledOutputView,
  identities: Readonly<Record<string, ResolvedAssetIdentity>>,
): OutputRenderPlan {
  const codeAssets: Record<string, ResolvedAssetIdentity> = {}
  const dataAssets: Record<string, ResolvedAssetIdentity> = {}

  for (const dep of compiled.dependencies) {
    const identity = identities[dep.name]
    if (!identity) {
      throw new Error(`Missing resolved asset for dependency "${dep.name}".`)
    }
    if (dep.channel === 'code') {
      codeAssets[dep.name] = identity
    } else if (!(dep.name in codeAssets)) {
      dataAssets[dep.name] = identity
    }
  }

  const sortedCode = Object.entries(codeAssets)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, id]) => [name, id.digest, id.mediaType])

  const codeKey = JSON.stringify([
    compiled.mediaType,
    compiled.specFingerprint,
    sortedCode,
  ])

  return {
    title: compiled.title,
    codeKey,
    codeAssets,
    dataAssets,
  }
}

export interface OutputPlanDiff {
  kind: 'none' | 'title' | 'data' | 'code-changed'
  changedData: ReadonlyArray<string>
  titleChanged: boolean
}

export function diffOutputPlan(
  previous: OutputRenderPlan,
  next: OutputRenderPlan,
): OutputPlanDiff {
  if (previous.codeKey !== next.codeKey) {
    return {
      kind: 'code-changed',
      changedData: [],
      titleChanged: previous.title !== next.title,
    }
  }
  const changedData: Array<string> = []
  const allDataNames = new Set([
    ...Object.keys(previous.dataAssets),
    ...Object.keys(next.dataAssets),
  ])
  for (const name of allDataNames) {
    const a = previous.dataAssets[name]
    const b = next.dataAssets[name]
    if (a?.digest !== b?.digest || a?.mediaType !== b?.mediaType) {
      changedData.push(name)
    }
  }
  const titleChanged = previous.title !== next.title
  if (changedData.length > 0) {
    return { kind: 'data', changedData, titleChanged }
  }
  return {
    kind: titleChanged ? 'title' : 'none',
    changedData: [],
    titleChanged,
  }
}
