/** Theorem's content digest: sha256 over the exact bytes. */
export async function contentDigest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
