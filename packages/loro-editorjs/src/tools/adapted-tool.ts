import type {
  BlockTool,
  BlockToolConstructable,
  BlockToolConstructorOptions,
} from '@editorjs/editorjs'
import { computeMinimalTextDelta } from '../coordinates.ts'
import type { BlockId, Operation } from '../types.ts'

/** Comparable, schema-aware payload of one adapted block. */
export interface AdaptedPayload {
  /** `undefined` means the tool did not expose text intent (text is left alone). */
  readonly text?: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** A named, recoverable refusal or merge notice raised by an adapted capture. */
export interface AdaptedConflict {
  readonly block: BlockId | null
  readonly code: string
  readonly detail: Readonly<Record<string, unknown>>
  /** Local intent retained so the host can recover it. */
  readonly recoverable?: AdaptedPayload
}

/** Per-tool adaptation hooks. */
export interface AdaptedToolHooks {
  /** Data field holding the block's primary text (default `text`). */
  readonly textField?: string
  /** Custom payload normalization for tools with a non-flat data shape. */
  readonly normalize?: (data: unknown) => AdaptedPayload
  /**
   * Schema-aware minimal diff. Defaults to a contiguous UTF-16 text delta plus
   * one structured-field operation per changed field.
   */
  readonly toOperations?: (input: {
    readonly block: BlockId
    readonly baseline: AdaptedPayload
    readonly current: AdaptedPayload
  }) => Operation[]
}

export interface AdaptedToolOptions {
  readonly kind: string
  readonly hooks?: AdaptedToolHooks
}

export interface AdaptedToolRegistrationShape {
  readonly kind: string
  readonly tool: BlockToolConstructable
  readonly hooks?: AdaptedToolHooks
}

function asRecord(data: unknown): Record<string, unknown> {
  if (data === null || typeof data !== 'object') {
    throw new Error('adapted tool returned a payload that is not an object')
  }
  const record = data as Record<string, unknown>
  // Editor.js `BlockAPI.save()` wraps tool data as `{ id, tool, data, tunes }`.
  const inner = record.data
  if (inner !== null && typeof inner === 'object')
    return inner as Record<string, unknown>
  return record
}

/**
 * Normalize raw adapted-tool data into a comparable payload. Only the affected
 * block is ever read; unknown shapes are refused rather than treated as an
 * empty block (no last-writer-wins full-block replacement).
 */
export function normalizeAdaptedData(
  data: unknown,
  hooks?: AdaptedToolHooks,
): AdaptedPayload {
  if (hooks?.normalize !== undefined) return hooks.normalize(data)
  const record = asRecord(data)
  const textField = hooks?.textField ?? 'text'
  const fields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (key === textField) continue
    fields[key] = value
  }
  const rawText = record[textField]
  return typeof rawText === 'string' ? { text: rawText, fields } : { fields }
}

/**
 * Minimal operations from a captured adapted payload against its causal
 * baseline. The baseline is carried on the first operation so the session can
 * refuse a stale capture instead of overwriting a newer remote head.
 */
export function adaptedOperations(input: {
  readonly block: BlockId
  readonly baseline: AdaptedPayload
  readonly current: AdaptedPayload
  readonly modelText: string
  readonly hooks?: AdaptedToolHooks
}): Operation[] {
  if (input.hooks?.toOperations !== undefined) {
    return input.hooks.toOperations(input)
  }
  const operations: Operation[] = []
  const baselineText = input.baseline.text
  if (
    input.current.text !== undefined &&
    baselineText !== undefined &&
    input.current.text !== baselineText
  ) {
    const delta = computeMinimalTextDelta(baselineText, input.current.text)
    if (delta !== null) {
      if (delta.deleted > 0) {
        operations.push({
          type: 'text-delete',
          block: input.block,
          at: { index: delta.index, space: 'utf16' },
          length: { index: delta.deleted, space: 'utf16' },
        })
      }
      if (delta.inserted.length > 0) {
        operations.push({
          type: 'text-insert',
          block: input.block,
          at: { index: delta.index, space: 'utf16' },
          text: delta.inserted,
        })
      }
    }
  }
  for (const [field, value] of Object.entries(input.current.fields)) {
    if (JSON.stringify(input.baseline.fields[field]) === JSON.stringify(value))
      continue
    operations.push({
      type: 'structured-field',
      block: input.block,
      field,
      value,
    })
  }
  if (operations.length > 0 && baselineText !== undefined) {
    const [first, ...rest] = operations
    if (first !== undefined)
      operations.splice(
        0,
        operations.length,
        { ...first, base: { text: baselineText } } as Operation,
        ...rest,
      )
  }
  return operations
}

/**
 * Wrap an existing Editor.js block tool for compatibility adaptation.
 *
 * The wrapper keeps the original tool's presentation and only marks the tool as
 * adapted: capture, baseline and minimal diffing are owned by the bridge, which
 * reads `BlockAPI.save()` for the affected block only.
 */
export function adaptTool(
  original: BlockToolConstructable,
  options: AdaptedToolOptions,
): BlockToolConstructable {
  const Base = original as unknown as new (
    options: BlockToolConstructorOptions,
  ) => BlockTool
  class AdaptedTool extends Base {
    static readonly adapted = true
    static readonly kind = options.kind
    static readonly hooks = options.hooks
  }
  return AdaptedTool as unknown as BlockToolConstructable
}

/** Register an adapted tool in one step. */
export function defineAdaptedTool(
  original: BlockToolConstructable,
  options: AdaptedToolOptions,
): AdaptedToolRegistrationShape {
  return {
    kind: options.kind,
    tool: adaptTool(original, options),
    hooks: options.hooks,
  }
}
