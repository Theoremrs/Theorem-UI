// SOURCING: none: Simulation Studio spec section 14 and SIM-036. Results and checkpoints go
// through the existing artifact store's blob boundary (MAX_BLOB_BYTES). Nothing is truncated,
// split behind the caller's back or silently dropped: bytes within the bound are stored and
// verified, and bytes beyond it are answered as an explicit unsupported result until a
// qualified large-artifact owner exists.
import { digestBytes } from '../../blocks/artifact-runtime'
import type {
  CheckpointRef,
  Digest,
  ResultRef,
} from '../../blocks/artifact-runtime'
import { MAX_BLOB_BYTES } from '../../theorem/artifact-store'
import type { ArtifactStore } from '../../theorem/artifact-store'

export type Published<T> =
  | { status: 'stored'; stored: T }
  | {
      status: 'unsupported'
      reason: 'large-artifact-path-unavailable'
      /** What it is, by digest, so it can still be referenced and found missing. */
      content: Digest
      bytes: string
      limit: string
    }
  | { status: 'mismatch'; reason: string }

const unsupported = (content: Digest, size: number): Published<never> => ({
  status: 'unsupported',
  reason: 'large-artifact-path-unavailable',
  content,
  bytes: String(size),
  limit: String(MAX_BLOB_BYTES),
})

/** Stores a result's bytes and record, or says the bytes are larger than the blob boundary. */
export async function publishResult(
  store: ArtifactStore,
  result: ResultRef,
  bytes: Uint8Array,
): Promise<Published<ResultRef>> {
  if (bytes.length > MAX_BLOB_BYTES)
    return unsupported(result.content, bytes.length)
  if ((await digestBytes(bytes)) !== result.content)
    return {
      status: 'mismatch',
      reason: 'the bytes are not the content the result names',
    }
  return { status: 'stored', stored: await store.putResult(result, bytes) }
}

/**
 * Stores a checkpoint's state blob once it is shown to be the blob the
 * reference names. The store has no checkpoint record route of its own here:
 * what is published is the verified blob, and the reference travels in the
 * run's records.
 */
export async function publishCheckpoint(
  store: ArtifactStore,
  checkpoint: CheckpointRef,
  bytes: Uint8Array,
): Promise<Published<{ digest: Digest; bytes: string }>> {
  if (bytes.length > MAX_BLOB_BYTES)
    return unsupported(checkpoint.blob, bytes.length)
  if (
    (await digestBytes(bytes)) !== checkpoint.blob ||
    String(bytes.length) !== checkpoint.bytes
  )
    return {
      status: 'mismatch',
      reason: 'the bytes are not the blob the checkpoint names',
    }
  return { status: 'stored', stored: await store.putBlob(bytes) }
}
