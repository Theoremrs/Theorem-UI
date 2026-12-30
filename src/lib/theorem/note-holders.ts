// SOURCING: the block registry's Markdown for a callout (a GFM alert) and a toggle (`> [!toggle]- summary`),
// read from mdast; the tones are the page package's (`CALLOUT_TONES`).
//
// Two quotes that are more than quotes, read the same way wherever a note's Markdown is: the importer that
// makes blocks of it and the reader that shows it.
import type { Blockquote, PhrasingContent } from 'mdast'
import { CALLOUT_TONES } from '@theorem/automerge-editorjs/tools'

/** A GFM alert's marker, alone on the first line of a quote. */
const ALERT = new RegExp(
  `^\\[!(${CALLOUT_TONES.join('|')})\\][ \\t]*(?:\\n|$)`,
  'i',
)
const TOGGLE = /^\[!toggle\][-+]? ?/
/** An alert marker with a fold sign, Obsidian's foldable callout: its title is the rest of the line. */
const FOLDED_ALERT = new RegExp(`^\\[!(${CALLOUT_TONES.join('|')})\\][-+][ \\t]*`, 'i')

/** A quote's first paragraph without its marker, and which kind the marker named. */
export type QuoteHolder =
  | { kind: 'callout'; tone: string; text: PhrasingContent[] }
  | { kind: 'toggle'; text: PhrasingContent[] }

/** What a quote opens as, or undefined when it is only a quote. */
export function quoteHolder(node: Blockquote): QuoteHolder | undefined {
  const first = node.children[0]
  const lead = first?.type === 'paragraph' ? first.children[0] : undefined
  if (first?.type !== 'paragraph' || lead?.type !== 'text') return undefined
  const following = first.children.slice(1)
  const without = (marker: string, rest = following): PhrasingContent[] => {
    const value = lead.value.slice(marker.length)
    return value === '' ? rest : [{ type: 'text', value }, ...rest]
  }
  const toggle = TOGGLE.exec(lead.value)
  if (toggle !== null) return { kind: 'toggle', text: without(toggle[0]) }
  const folded = FOLDED_ALERT.exec(lead.value)
  const foldedTone = folded?.[1]?.toLowerCase()
  if (folded !== null && foldedTone !== undefined)
    return { kind: 'callout', tone: foldedTone, text: without(folded[0]) }
  const alert = ALERT.exec(lead.value)
  const tone = alert?.[1]?.toLowerCase()
  if (alert === null || tone === undefined) return undefined
  if (alert[0].endsWith('\n'))
    return { kind: 'callout', tone, text: without(alert[0]) }
  // The marker is alone on its line: anything else on it leaves a quote.
  if (following.length > 0 && following[0]?.type !== 'break') return undefined
  return { kind: 'callout', tone, text: following.slice(1) }
}
