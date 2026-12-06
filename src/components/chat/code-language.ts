// SOURCING: the detector and the fence word it answers in
// (./code-language-detect: @vscode/vscode-languagedetection over
// @codemirror/language-data's aliases), and a ProseMirror plugin in the shape of
// the composer's others. The detection rule is the two editors' single source;
// this file only places it in the Markdown editor's document.
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { SETTLE_MS, detectCodeLanguage } from './code-language-detect'

/** Blocks whose language this plugin chose, by position, with the language it chose. */
const key = new PluginKey<Map<number, string>>('theorem-code-language')

/**
 * A fence opened without a language word is given the one its code reads
 * as, and read again as the code grows. A language typed after the fence or
 * picked from the block's menu is the person's, and is left alone.
 */
export function codeLanguagePlugin() {
  return new Plugin({
    key,
    state: {
      init: () => new Map<number, string>(),
      apply(tr, chosen) {
        const next = new Map<number, string>()
        for (const [pos, language] of chosen) {
          const mapped = tr.mapping.mapResult(pos)
          if (mapped.deleted) continue
          const node = tr.doc.nodeAt(mapped.pos)
          // Changed since: someone picked another language.
          if (
            node?.type.name === 'code_block' &&
            node.attrs.language === language
          )
            next.set(mapped.pos, language)
        }
        const set = tr.getMeta(key) as
          { pos: number; language: string } | undefined
        if (set) next.set(set.pos, set.language)
        return next
      },
    },
    view(view) {
      let timer: ReturnType<typeof setTimeout> | undefined
      let live = true
      const read = () => {
        const chosen = key.getState(view.state) ?? new Map<number, string>()
        view.state.doc.descendants((node, pos) => {
          if (node.type.name !== 'code_block') return true
          const language = String(node.attrs.language ?? '')
          if (language && chosen.get(pos) !== language) return false
          const code = node.textContent
          void detectCodeLanguage(code)
            .then((found) => {
              if (!live || !found) return
              const { state } = view
              const now = state.doc.nodeAt(pos)
              if (now?.type.name !== 'code_block' || now.textContent !== code)
                return
              const current = String(now.attrs.language ?? '')
              if (current === found) return
              if (current && key.getState(state)?.get(pos) !== current) return
              view.dispatch(
                state.tr
                  .setNodeAttribute(pos, 'language', found)
                  .setMeta(key, { pos, language: found })
                  .setMeta('addToHistory', false),
              )
            })
            .catch(() => undefined)
          return false
        })
      }
      // A restored draft or an edited message may open with a bare fence.
      timer = setTimeout(read, SETTLE_MS)
      return {
        update(current, previous) {
          if (current.state.doc.eq(previous.doc)) return
          clearTimeout(timer)
          timer = setTimeout(read, SETTLE_MS)
        },
        destroy() {
          live = false
          clearTimeout(timer)
        },
      }
    },
  })
}
