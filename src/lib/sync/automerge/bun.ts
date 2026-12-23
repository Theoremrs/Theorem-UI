// SOURCING: the pinned Automerge package's portable WASM and slim entry.
// The bundled server runs independently of the source node_modules tree.
import { initializeBase64Wasm } from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'

await initializeBase64Wasm(automergeWasmBase64)
export * from '@automerge/automerge/slim'
