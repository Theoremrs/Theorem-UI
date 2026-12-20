// SOURCING: the native block registration (`GET /api/documents/v2/blocks` -> `client.documents.blocks`,
// `theorem-surface-contracts::blocks::DocumentBlocks` over `theorem-block-registry`'s `BlockRegistration`;
// captured in `packages/document-engine/fixtures/blocks-registration.json`) and the page's admission
// (`theorem-doc-session` `page/admission.rs`): a kind write must name a registered kind, an attribute write
// must name a field the block's accepted or new kind declares `editable`.
//
// What a page editor may do, derived from that one registration and this package's own Editor.js tools.
// Nothing here spells a kind, mark, field or conversion: the registration says what the page admits, and
// `toolFor`/`html.ts` say what this browser binding can edit. A controller reads its actions from here.

import { MARK_KEYS } from './html.ts'
import { toolFor } from './tools.ts'

/**
 * What a declared field holds, as the SDK's `BlockFieldType` has it: a type name, or a reference field with
 * the targets it accepts.
 */
export type FieldValue = string | { reference: { target: string } }

/**
 * The parts of the registration this package reads: a structural subset of the SDK's `DocumentBlocks`,
 * so the package takes no SDK dependency.
 */
export interface RegistrationLike {
  blocks: ReadonlyArray<{
    kind: string
    textBearing: boolean
    inlineTools: ReadonlyArray<{ markKey: string; expand: string }>
    conversion: ReadonlyArray<{ to: string; keeps_marks?: boolean; keepsMarks?: boolean }>
    dataSchema: { fields: ReadonlyArray<{ name: string; class: string; value: FieldValue; required?: boolean }> }
  }>
}

export interface KindConversion {
  to: string
  /** False when the target is literal (code): the block's marks are cleared, and undo puts them back. */
  keepsMarks: boolean
  /** Whether this binding can edit the target kind; a block of any other kind is shown read-only. */
  toEditable: boolean
}

export interface KindField {
  name: string
  /** `editable` fields only may be written by an editor (admission). */
  class: string
  value: FieldValue
  required: boolean
}

export interface KindCapability {
  kind: string
  /** This binding has an Editor.js tool for the kind. */
  editable: boolean
  /** The kind keeps prose in the block's text (a divider, an image or an embed does not). */
  textBearing: boolean
  /** Marks the registration declares for the kind and this binding renders, with their expansion. */
  marks: Array<{ key: string; expand: string }>
  conversions: KindConversion[]
  /** Declared attribute fields (the prose field is the block's text, not an attribute). */
  fields: KindField[]
}

export interface PageCapabilities {
  kinds: Map<string, KindCapability>
  /** The kinds the host draws with its own kind tools, as `pageCapabilities` was told. */
  hosted?: ReadonlySet<string>
}

/** The prose a text-bearing kind keeps in the page's `richText`, not in `attrs` (page/project.rs). */
const PROSE_FIELDS = new Set(['text', 'items'])

/**
 * What this browser binding can edit of each registered kind. `hosted` names the kinds a host draws with its
 * own kind tool (`mountPage`'s `kindTools`): editable through their attributes, as the text kinds are through
 * their text.
 */
export function pageCapabilities(registration: RegistrationLike, hosted?: ReadonlySet<string>): PageCapabilities {
  const registered = new Set(registration.blocks.map((block) => block.kind))
  const kinds = new Map<string, KindCapability>()
  for (const block of registration.blocks) {
    kinds.set(block.kind, {
      kind: block.kind,
      editable: toolFor(block.kind, hosted) !== 'pageUnknown',
      textBearing: block.textBearing,
      marks: block.inlineTools
        .filter((tool) => MARK_KEYS.has(tool.markKey))
        .map((tool) => ({ key: tool.markKey, expand: tool.expand })),
      conversions: block.textBearing
        ? block.conversion
            .filter((rule) => registered.has(rule.to))
            .map((rule) => ({
              to: rule.to,
              keepsMarks: rule.keepsMarks ?? rule.keeps_marks ?? true,
              toEditable: toolFor(rule.to, hosted) !== 'pageUnknown',
            }))
        : [],
      fields: block.dataSchema.fields
        .filter((field) => !(block.textBearing && PROSE_FIELDS.has(field.name)))
        .map((field) => ({
          name: field.name,
          class: field.class,
          value: field.value,
          required: field.required ?? false,
        })),
    })
  }
  return hosted === undefined ? { kinds } : { kinds, hosted }
}

/** A refusal of a kind or attribute write, named so a controller can say why. */
export class PageEditError extends Error {
  constructor(
    readonly code:
      | 'kind_unregistered'
      | 'kind_not_editable'
      | 'conversion_not_allowed'
      | 'field_not_editable'
      | 'field_required'
      | 'field_type'
      | 'block_not_text'
      | 'block_trashed'
      | 'join_into_own_subtree'
      | 'offset_out_of_range',
    message: string,
  ) {
    super(message)
    this.name = 'PageEditError'
  }
}

/** Checks an attribute value against the field's declared type, as far as the page can hold it. */
function checkValue(kind: string, field: KindField, value: unknown): void {
  const type = field.value
  // A reference field, or a type this binding does not model, is left to the page's admission.
  if (typeof type !== 'string') return
  const ok =
    value === null ||
    (type === 'integer' && Number.isInteger(value)) ||
    (type === 'boolean' && typeof value === 'boolean') ||
    ((type === 'text' || type === 'url') && typeof value === 'string') ||
    !['integer', 'boolean', 'text', 'url'].includes(type)
  if (!ok) {
    throw new PageEditError('field_type', `${kind}.${field.name} is ${type}, not ${JSON.stringify(value)}`)
  }
}

/**
 * The attribute writes `attrs` may make on a block of `kind` (accepted as `from`): each must be an
 * `editable` field one of the two kinds declares, of its declared type. `null` clears a field.
 */
export function checkAttrs(
  capabilities: PageCapabilities,
  from: string,
  kind: string,
  attrs: Record<string, unknown>,
): void {
  const declared = [capabilities.kinds.get(kind), capabilities.kinds.get(from)]
  for (const [name, value] of Object.entries(attrs)) {
    const field = declared.flatMap((spec) => spec?.fields ?? []).find((f) => f.name === name)
    if (field === undefined || field.class !== 'editable') {
      throw new PageEditError('field_not_editable', `${kind} has no editable field ${name}`)
    }
    checkValue(kind, field, value)
  }
}

/**
 * The attributes a new block of `kind` may be created with: an `editable` field, or an `immutable` one
 * (admission takes it only in the change that creates the block, such as a transclusion's `source`), of its
 * declared type. A `derived` field is the server's to write, and refused.
 */
export function checkNewAttrs(capabilities: PageCapabilities, kind: string, attrs: Record<string, unknown>): void {
  const fields = capabilities.kinds.get(kind)?.fields ?? []
  for (const [name, value] of Object.entries(attrs)) {
    const field = fields.find((f) => f.name === name)
    if (field === undefined || (field.class !== 'editable' && field.class !== 'immutable')) {
      throw new PageEditError('field_not_editable', `${kind} cannot be created with ${name}`)
    }
    checkValue(kind, field, value)
  }
}

/** The conversion `from` -> `to`, or a named refusal. */
export function conversionFor(capabilities: PageCapabilities, from: string, to: string): KindConversion {
  const target = capabilities.kinds.get(to)
  if (target === undefined) throw new PageEditError('kind_unregistered', `the registry does not declare ${to}`)
  const rule = capabilities.kinds.get(from)?.conversions.find((conversion) => conversion.to === to)
  if (rule === undefined) {
    throw new PageEditError('conversion_not_allowed', `the registry does not convert ${from} to ${to}`)
  }
  return rule
}
