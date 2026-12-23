// SOURCING: the Automerge browser peer in scripts/e2e/automerge-editorjs.
// Vite imports WASM as an asset URL. Await it once before any page opens.
import { initializeWasm } from '@automerge/automerge/slim'
import wasmUrl from '@automerge/automerge/automerge.wasm?url'

await initializeWasm(wasmUrl)
export * from '@automerge/automerge/slim'
