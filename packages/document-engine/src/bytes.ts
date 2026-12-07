// SOURCING: the Documents v2 wire (`theorem-surface-contracts::document`) --
// `bytesBase64` on a snapshot body, `updatesBase64` on a transaction, and
// `revision.contentDigest`, which is `sha256:` over the exact snapshot bytes
// (the server computes it; a reader verifies it rather than trusting it).

/** Chunk size for the byte <-> text conversions, so a large document is fine. */
const CHUNK = 0x8000

/** Bytes as the standard base64 text the wire carries. */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += CHUNK)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK))
  return btoa(binary)
}

/** Standard base64 text back to the bytes it encodes. */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Theorem's content digest: `sha256:` over the exact bytes.
 *
 * The same string the server puts on a revision, so a reader can check that the
 * snapshot it holds is the revision it asked for.
 */
export async function contentDigest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
