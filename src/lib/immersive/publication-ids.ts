// SOURCING: none: the address rules of an immersive publication (CONTRACTS.md
// C2), with no dependency so the server's host resolver, the route and the
// client read the same ones. The slug rule is the publish owner's own
// (`valid_slug` in rustyred-thg-server/src/theorem_publish.rs): 2 to 63
// characters of lowercase letters, digits and hyphens, not starting or ending
// with a hyphen.

const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/

/**
 * A revision is the server's content address (`sha256(canonical(...))`). The
 * client never derives one; it only refuses text that could not be one before
 * putting it in a path, so a link cannot smuggle another route segment.
 */
const REVISION = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,159}$/

/** Whether `value` is a slug the publish owner would accept. */
export function isPublicationSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG.test(value)
}

/** Whether `value` could be a publication revision. */
export function isPublicationRevision(value: unknown): value is string {
  return typeof value === 'string' && REVISION.test(value)
}

/** The page a publication is read at on any host. */
export const publicationPath = (slug: string) => `/p/${slug}`
