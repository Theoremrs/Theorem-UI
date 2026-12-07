// SOURCING: @vscode/vscode-languagedetection (VS Code's own guesslang model, the
// detector its editor runs on untitled files), loaded on first use with its
// model files served by Vite as VS Code's browser service does, and
// @codemirror/language-data, the list a code block loads a language from by
// alias.
//
// This is the detection RULE, with no editor in it: the Markdown composer's
// ProseMirror plugin (./code-language) and the composer profile's CodeMirror
// block (./composer-code-block) both read a bare fence through it, so a fence
// gets the same language whichever composer is mounted.
import { languages } from '@codemirror/language-data'
import type { ModelOperations } from '@vscode/vscode-languagedetection'

/**
 * The model spreads its confidence over 54 languages, so a right answer can
 * score 0.1: a guess is taken when it clears this floor and leads the next
 * one by MARGIN, and otherwise the block stays as it is.
 */
const MIN_CONFIDENCE = 0.08
const MARGIN = 1.8
/** Below this the model has too little to go on. */
const MIN_LENGTH = 20
/** Typing settles before the block is read again. */
export const SETTLE_MS = 400

// The model and its files arrive together the first time a fence has no
// language word, in a chunk of their own: nothing of it loads before then.
let model: Promise<ModelOperations> | undefined
const loadModel = () =>
  (model ??= import('@vscode/vscode-languagedetection')
    .then(
      ({ ModelOperations }) =>
        new ModelOperations({
          modelJsonLoaderFunc: async () =>
            (await import('@vscode/vscode-languagedetection/model/model.json'))
              .default,
          weightsLoaderFunc: async () => {
            const { default: weights } =
              await import('@vscode/vscode-languagedetection/model/group1-shard1of1.bin?url&inline')
            return (await fetch(weights)).arrayBuffer()
          },
        }),
    )
    .catch((error: unknown) => {
      // A failed fetch is tried again by the next fence.
      model = undefined
      throw error
    }))

/**
 * The fence word a code block can load for one of the model's ids: the id
 * itself when it is an alias (`ts`, `go`), else the first alias of the language
 * that owns it as an extension (`py` is Python's `python`).
 */
function fenceWord(id: string): string | undefined {
  if (languages.some((language) => language.alias.includes(id))) return id
  return languages.find((language) => language.extensions.includes(id))
    ?.alias[0]
}

/**
 * The language a piece of code is most likely written in, when the model is
 * sure enough.
 */
export async function detectCodeLanguage(
  code: string,
): Promise<string | undefined> {
  if (code.trim().length < MIN_LENGTH) return undefined
  const [best, next] = await (await loadModel()).runModel(code)
  if (!best || best.confidence < MIN_CONFIDENCE) return undefined
  if (next && best.confidence < next.confidence * MARGIN) return undefined
  return fenceWord(best.languageId)
}
