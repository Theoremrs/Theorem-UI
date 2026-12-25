// SOURCING: ../engine/grammar (`grammarFor`: the rules a person types with, shared with the composer),
// @theorem/automerge-editorjs (`PageCapabilities`, `PageSession`) and the controller's `focus`.
//
// Markdown typed at the start of a line makes the block it stands for, as in the editor this one replaced:
// `# ` a heading, `- ` or `1. ` a list, `[ ] ` a checklist, `> ` a quote, `---` a divider, ``` a code block
// (and ```ts with Enter or a space, one of that language). The decision is pure (`typingRule`); the hook
// applies it as one edit, one undo step.
import { blockView } from '@theorem/automerge-editorjs'
import type { PageBinding, PageCapabilities } from '@theorem/automerge-editorjs'
import type { EditorJsController } from 'editorjs-cn/controller'
import { useEffect } from 'react'
import type { RefObject } from 'react'
import { grammarFor } from '../engine/grammar'
import type { GrammarKinds } from '../engine/grammar'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { newBlockId } from '@/lib/pages/markdown-blocks'

/** What a typed character makes of its block: the kind it becomes (its text emptied) and where the caret goes. */
export interface TypingRule {
  readonly kind: string
  readonly attrs?: Readonly<Record<string, unknown>>
  /** An offset in the block, or the block made after it. */
  readonly caret: number | 'after'
  /** A block to make after it (a divider is followed by a line to keep writing on). */
  readonly after?: { readonly kind: string; readonly text: string }
}

export interface TypingInput {
  /** The block's text before the keystroke. */
  readonly text: string
  readonly caret: number
  /** `KeyboardEvent.key`: a character, or `Enter`. */
  readonly typed: string
  readonly kind: string
  readonly capabilities: PageCapabilities
  readonly modified?: boolean
  readonly composing?: boolean
}

const kindsOf = (capabilities: PageCapabilities): GrammarKinds => ({
  has: (kind) => capabilities.kinds.has(kind),
  fields: (kind) => (capabilities.kinds.get(kind)?.fields ?? []).map((field) => field.name),
})

/** ``` and the language word after it, alone in the block. */
const FENCE_LINE = /^```([\w+#.-]*)$/u

/** The registry's bulleted style is `unordered`; the grammar calls it `bullet`. */
const styled = (attrs: Readonly<Record<string, unknown>> | undefined) =>
  attrs?.style === 'bullet' ? { ...attrs, style: 'unordered' } : attrs

/** The longest a marker and its language word can be before the caret: `#######`, `[ ] `, a fence and a language name. */
const MARKER_REACH = 40

/**
 * Whether a key can make a block of its line, so that what was typed before it must be in the page to be read.
 * Only a space, a hyphen, a backtick or Enter completes a marker (`# `, `1. `, `---`, ```` ``` ````), and only near
 * the start of the line. Any other key is typed without writing the page: a write for every key is a change of
 * its own for the device to keep and the server to admit, 190 bytes for one letter. `caret` is the offset in the
 * block's text, null when it cannot be read.
 */
export function mayMakeBlock(key: string, caret: number | null): boolean {
  if (key !== ' ' && key !== '-' && key !== '`' && key !== 'Enter') return false
  return caret === null || caret <= MARKER_REACH
}

/** What typing `typed` at `caret` of this block makes of it, or null for ordinary typing. */
export function typingRule(input: TypingInput): TypingRule | null {
  const { text, caret, typed, kind, capabilities } = input
  if (input.modified === true || input.composing === true) return null
  const marks = (capabilities.kinds.get(kind)?.marks ?? []).map((mark) => mark.key)
  // A kind with no inline marks is literal text (code, math): nothing typed in it is a shortcut.
  if (marks.length === 0) return null
  const fence = typed === 'Enter' || typed === ' ' ? FENCE_LINE.exec(text) : null
  if (fence !== null) {
    if (caret !== text.length || !capabilities.kinds.has('code')) return null
    const language = fence[1] ?? ''
    return { kind: 'code', ...(language === '' ? {} : { attrs: { language } }), caret: 0 }
  }
  const plan = grammarFor({ text, caret, typed, kind, marks, kinds: kindsOf(capabilities) })
  // A pair typed around words (`**bold**`) is a mark, not a block: the editor's own marks handle it.
  if (plan === null || plan.kind === undefined || plan.mark !== undefined) return null
  const attrs = styled(plan.attrs)
  return {
    kind: plan.kind,
    ...(attrs === undefined ? {} : { attrs }),
    caret: plan.caret,
    ...(plan.after === undefined ? {} : { after: plan.after }),
  }
}

/** The rule as one edit of the page: the marker leaves the text, the block becomes the kind, a line may follow. */
export function applyTypingRule(
  doc: NotePageDocument,
  blockId: string,
  rule: TypingRule,
): { readonly caretBlock: string; readonly offset: number } | { readonly error: string } {
  let landed = blockId
  const result = doc.owner.edit('type shortcut', (session) => {
    const length = blockView(session.doc, blockId).text.length
    if (length > 0) session.deleteText(blockId, 0, length)
    // A divider has no text to convert a line into: it takes the line's place.
    const made = rule.kind === 'divider' ? newBlockId() : blockId
    if (rule.kind === 'divider') {
      session.insertBlock(made, 'divider', doc.capabilities, { after: blockId, replace: blockId })
    } else {
      session.changeKind(blockId, rule.kind, doc.capabilities, rule.attrs ? { ...rule.attrs } : undefined)
    }
    if (rule.after !== undefined) {
      landed = newBlockId()
      session.createBlock(
        landed,
        { kind: rule.after.kind, text: rule.after.text },
        blockView(session.doc, made).parent,
        { at: 'after', block: made },
      )
    }
  })
  if (result.status === 'refused') return { error: result.message }
  return { caretBlock: landed, offset: rule.caret === 'after' ? 0 : rule.caret }
}

/**
 * Typed shortcuts for a note's page: a keydown on the holder is read against the block the caret is in, after
 * what was typed before it has reached the page.
 */
export function usePageTyping({
  holderRef,
  documentRef,
  bindingRef,
  controller,
}: {
  holderRef: RefObject<HTMLElement | null>
  documentRef: RefObject<NotePageDocument | null>
  bindingRef: RefObject<PageBinding | null>
  controller: EditorJsController | undefined
}): void {
  useEffect(() => {
    const holder = holderRef.current
    if (!holder || controller === undefined) return
    const onKeyDown = (event: KeyboardEvent) => {
      const doc = documentRef.current
      if (!doc || event.defaultPrevented) return
      const target = event.target
      if (target instanceof Node && holder.contains(target)) {
        const el = target instanceof Element ? target : target.parentElement
        if (el !== null) {
          const ownCodex = holder.querySelector<HTMLElement>(':scope > .codex-editor')
          const nearestCodex = el.closest('.codex-editor')
          if (nearestCodex !== null && nearestCodex !== ownCodex && holder.contains(nearestCodex)) return
          const nearestHolder = el.closest('.note-engine__holder')
          if (nearestHolder !== null && nearestHolder !== holder && holder.contains(nearestHolder)) return
        }
      }
      if (event.key.length !== 1 && event.key !== 'Enter') return
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      // Only a key that can complete a marker needs what was typed a moment ago in the page.
      if (!mayMakeBlock(event.key, bindingRef.current?.caret()?.index ?? null)) return
      bindingRef.current?.flush()
      const selection = controller.captureSelection()
      if (selection?.kind !== 'caret') return
      const { blockId, offset } = selection.at
      if (doc.session.doc.blocks[blockId] === undefined) return
      const view = blockView(doc.session.doc, blockId)
      const rule = typingRule({
        text: view.text,
        caret: offset,
        typed: event.key,
        kind: view.kind,
        capabilities: doc.capabilities,
      })
      if (rule === null) return
      const applied = applyTypingRule(doc, blockId, rule)
      // A rule the page refuses is ordinary typing: the character goes in.
      if ('error' in applied) return
      event.preventDefault()
      event.stopPropagation()
      // The block is drawn again for its new kind, as the edit lands; the caret goes into it at once, so the
      // next key typed is not sent to the block that was just replaced. A block not drawn yet gets it a moment later.
      const place = () =>
        controller.focus({
          kind: 'caret',
          documentId: selection.documentId,
          revision: controller.getState().revision,
          unit: 'utf16',
          at: { blockId: applied.caretBlock, offset: applied.offset },
        })
      if (!place()) setTimeout(place, 0)
    }
    holder.addEventListener('keydown', onKeyDown, true)
    return () => holder.removeEventListener('keydown', onKeyDown, true)
  }, [bindingRef, controller, documentRef, holderRef])
}
