// SOURCING: theorem-doc-session's `blocks::save` (blocks.rs:143-190) -- the
// block-to-Editor.js-data projection -- over the canonical outline this package
// reads (`./canonical.ts`) and the registry's declared fields (`./registry.ts`).
//
// One thing `blocks::save` does not do, and this projection must: a kind the
// registry does not declare comes back with an empty `data` map there, because
// it has no fields to read the block by (blocks.rs:145). The block's text and
// payload are still in the document, so dropping them loses a document the
// editor could not have written but must still be able to show. Here such a kind
// is projected opaquely -- its text and every attribute it carries, marked
// read-only -- so it is inspectable and survives a round trip untouched.
import type { LoroDoc, TreeID } from 'loro-crdt/base64'
import { canonicalOutline } from './canonical.ts'
import type { BlockOutline } from './canonical.ts'
import { CHECKED_ATTR } from './registry.ts'
import type { BlockDescriptor } from './registry.ts'
import type { TheoremSchemaAdapter } from './schema.ts'
import { ATTRS_PREFIX, DEFAULT_KIND, TEXT_PREFIX } from './schema.ts'
import { checkedFlags, itemsValue, typedAttribute } from './values.ts'

/** One block as Editor.js takes it. */
export interface EditorJsBlock {
  /** The durable block identity (a `TreeID`), never a presentation id. */
  readonly id: string
  /** The canonical kind, which is Editor.js's `type` discriminator. */
  readonly type: string
  readonly data: Record<string, unknown>
  /**
   * True when no registration declares this kind.
   *
   * The block is shown, not edited: this build cannot say what its fields mean,
   * and an edit through a shape it guessed would write a document the canonical
   * engine reads differently.
   */
  readonly readOnly: boolean
}

/**
 * One block's Editor.js data, from its kind, text and stored attributes.
 *
 * The field rules are `blocks::save`'s: prose comes from the text container, a
 * list's items are the text's lines, and every other declared field is read from
 * its attribute as its declared type.
 */
function dataFor(
  descriptor: BlockDescriptor,
  text: string,
  attrs: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const field of descriptor.dataSchema.fields) {
    if (field.value === 'items') {
      data[field.name] = itemsValue(
        text,
        checkedFlags(attrs[CHECKED_ATTR]),
        descriptor.kind,
      )
      continue
    }
    if (field.name === 'text' && descriptor.textBearing) {
      data[field.name] = text
      continue
    }
    const value = typedAttribute(attrs[field.name], field.value)
    if (value !== undefined) data[field.name] = value
  }
  return data
}

/**
 * The data of a block whose kind this build does not declare.
 *
 * Opaque on purpose: the text the block carries and every attribute beside it,
 * under the names the document stored them, with no interpretation. Nothing is
 * reshaped, so nothing can be lost -- a later build that declares the kind reads
 * the same document and finds its payload where it left it.
 */
function opaqueData(
  text: string,
  attrs: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return { text, ...attrs }
}

/** Project one outline block. */
function projectOutline(
  adapter: TheoremSchemaAdapter,
  block: BlockOutline,
): EditorJsBlock {
  const kind =
    typeof block.attrs.kind === 'string' && block.attrs.kind.length > 0
      ? block.attrs.kind
      : DEFAULT_KIND
  const descriptor = adapter.descriptorFor(kind)
  if (descriptor === undefined)
    return {
      id: block.id,
      type: kind,
      data: opaqueData(block.text, omitBookkeeping(block.attrs)),
      readOnly: true,
    }
  return {
    id: block.id,
    type: kind,
    data: dataFor(descriptor, block.text, block.attrs),
    readOnly: false,
  }
}

/** Everything but the two attributes that are not block data. */
function omitBookkeeping(
  attrs: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'kind' || key === 'theorem.trash') continue
    out[key] = value
  }
  return out
}

/**
 * Every visible block of a document, in document order, as Editor.js blocks.
 *
 * Parked blocks and the parking node are out, exactly as the canonical walk has
 * them out, so this projection and the session's visible index agree.
 */
export function projectDocument(
  adapter: TheoremSchemaAdapter,
  doc: LoroDoc,
): EditorJsBlock[] {
  return canonicalOutline(doc).map((block) => projectOutline(adapter, block))
}

/**
 * One block as Editor.js takes it, read straight from the document.
 *
 * For a projection patch, which addresses one block rather than the document.
 */
export function projectBlock(
  adapter: TheoremSchemaAdapter,
  doc: LoroDoc,
  tree: TreeID,
): EditorJsBlock {
  const text = doc.getText(`${TEXT_PREFIX}${tree}`).toString()
  const attrs = doc.getMap(`${ATTRS_PREFIX}${tree}`).toJSON() as Record<
    string,
    unknown
  >
  const kind = adapter.kindOf(doc, tree)
  const descriptor = adapter.descriptorFor(kind)
  if (descriptor === undefined)
    return {
      id: tree,
      type: kind,
      data: opaqueData(text, omitBookkeeping(attrs)),
      readOnly: true,
    }
  return {
    id: tree,
    type: kind,
    data: dataFor(descriptor, text, attrs),
    readOnly: false,
  }
}
