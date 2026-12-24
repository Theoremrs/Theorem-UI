// SOURCING: Vite's import.meta.glob over src/op-studio-wasm, which op-studio/build.sh
// stages from the pin in vendor/op-studio/PIN.json and git does not hold. Where it was
// not built the list is empty, and the canvas says so.
//
// Nothing is fetched until a canvas is opened. What one opening reads is kept for the
// next: the bytes are handed over as copies, as each frame has its own.
import type { CanvasFiles } from './canvas-frame'

const staged = import.meta.glob<string>(
  ['/src/op-studio-wasm/editor.*', '/src/op-studio-wasm/fonts/*.ttf', '/src/op-studio-wasm/iconify-catalog-core.json'],
  { query: '?url', import: 'default' },
)
const ROOT = '/src/op-studio-wasm/'

/** Whether this build has the editor. */
export const canvasStaged = `${ROOT}editor.wasm` in staged && `${ROOT}editor.js.txt` in staged

let read: Promise<CanvasFiles> | undefined

export function canvasFiles(): Promise<CanvasFiles> {
  read ??= (async () => {
    const bytes = async (path: string) => {
      const answer = await fetch(await staged[path]!())
      if (!answer.ok) throw new Error('The design canvas could not be loaded.')
      return answer
    }
    const names = Object.keys(staged).filter((path) => !path.startsWith(`${ROOT}editor.`))
    const [js, wasm, ...assets] = await Promise.all([
      bytes(`${ROOT}editor.js.txt`).then((answer) => answer.text()),
      bytes(`${ROOT}editor.wasm`).then((answer) => answer.arrayBuffer()),
      ...names.map((path) => bytes(path).then(async (answer) => [path.slice(ROOT.length), new Uint8Array(await answer.arrayBuffer())] as const)),
    ])
    return { js, wasm, assets: Object.fromEntries(assets) }
  })()
  // A failed read is not what the next opening gets.
  read.catch(() => (read = undefined))
  return read
}
