// SOURCING: Vite's import.meta.glob over src/op-studio-wasm, which op-studio/build.sh
// stages from the pin in vendor/op-studio/PIN.json and git does not hold. Where it was
// not built the list is empty, and the canvas says so.
//
// Nothing is fetched until a canvas is opened. What one opening reads is kept for the
// next: the bytes are handed over as copies, as each frame has its own.
import type { CanvasFiles } from './canvas-frame'

const ROOT = '/src/op-studio-wasm/'
const files = import.meta.glob<string>(['/src/op-studio-wasm/editor.wasm', '/src/op-studio-wasm/fonts/*.ttf'], {
  query: '?url',
  import: 'default',
})
/** Text comes as a chunk of its own: a dev server answers no address for these. */
const texts = import.meta.glob<string>(['/src/op-studio-wasm/editor.js.txt', '/src/op-studio-wasm/iconify-catalog-core.json'], {
  query: '?raw',
  import: 'default',
})

/** Whether this build has the editor. */
export const canvasStaged = `${ROOT}editor.wasm` in files && `${ROOT}editor.js.txt` in texts

let read: Promise<CanvasFiles> | undefined

export function canvasFiles(): Promise<CanvasFiles> {
  read ??= (async () => {
    const bytes = async (path: string) => {
      const answer = await fetch(await files[path]!())
      if (!answer.ok) throw new Error('The design canvas could not be loaded.')
      return answer.arrayBuffer()
    }
    const named = (path: string) => path.slice(ROOT.length)
    const [js, wasm, fonts, catalogs] = await Promise.all([
      texts[`${ROOT}editor.js.txt`]!(),
      bytes(`${ROOT}editor.wasm`),
      Promise.all(
        Object.keys(files)
          .filter((path) => path.endsWith('.ttf'))
          .map(async (path) => [named(path), new Uint8Array(await bytes(path))] as const),
      ),
      Promise.all(
        Object.entries(texts)
          .filter(([path]) => path.endsWith('.json'))
          .map(async ([path, load]) => [named(path), new TextEncoder().encode(await load())] as const),
      ),
    ])
    return { js, wasm, assets: Object.fromEntries([...fonts, ...catalogs]) }
  })()
  // A failed read is not what the next opening gets.
  read.catch(() => (read = undefined))
  return read
}
