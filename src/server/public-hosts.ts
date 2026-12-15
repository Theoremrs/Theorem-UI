// SOURCING: none: the THEOREM_PUBLIC_HOSTS allowlist of CONTRACTS.md C2. A
// plain JSON object read from the environment; no DNS, no library. Pure apart
// from `configuredPublicHosts`, which reads process.env (the Worker sets it
// from its vars, as THEOREM_API_URL), so the router can import this file.
//
// The rules, in one place:
// - The value is a JSON object `{ "<host>": "<slug>" }`, e.g.
//   `{"join.example.test":"join"}`.
// - A host key is a DNS name: lowercase letters, digits, hyphens and dots,
//   1..63 per label, at most 253 in all, no port, no scheme, no path, no
//   wildcard. Keys are lowercased before they are checked; two keys that are
//   the same name once lowercased are invalid.
// - A slug is one the publish owner accepts (publication-ids.ts).
// - Matching is exact on the request's host name, lowercased, with its port
//   and a trailing dot removed: `Join.Example.Test:8443` matches
//   `join.example.test`. A port never selects a different publication. An IP
//   literal never matches.
// - Unset, empty or anything invalid means no host resolves (fail closed). An
//   invalid value is logged once per distinct value, naming the rule it broke
//   and never the hosts or slugs in it.
import { isPublicationSlug } from '@/lib/immersive/publication-ids'

export const PUBLIC_HOSTS_ENV = 'THEOREM_PUBLIC_HOSTS'

/** Host name → slug, exact keys. */
export type PublicHosts = ReadonlyMap<string, string>

export type PublicHostsProblem =
  | 'not-json'
  | 'not-an-object'
  | 'invalid-host'
  | 'duplicate-host'
  | 'invalid-slug'

export type ParsedPublicHosts = {
  hosts: PublicHosts
  /** Why the value was refused; absent when it was read (or unset). */
  problem?: PublicHostsProblem
}

const NONE: PublicHosts = new Map()
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** Whether `name` (already lowercase) is a DNS host name, not an IP literal. */
function isHostName(name: string): boolean {
  if (name.length === 0 || name.length > 253) return false
  const labels = name.split('.')
  if (!labels.every((label) => LABEL.test(label))) return false
  // A dotted quad is an address, not a name a publication is reached at.
  return !labels.every((label) => /^[0-9]+$/.test(label))
}

/** Reads the allowlist. Unset or blank is no hosts and no problem. */
export function parsePublicHosts(raw: string | undefined): ParsedPublicHosts {
  if (raw === undefined || raw.trim() === '') return { hosts: NONE }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { hosts: NONE, problem: 'not-json' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { hosts: NONE, problem: 'not-an-object' }
  const hosts = new Map<string, string>()
  for (const [key, slug] of Object.entries(value)) {
    const host = key.toLowerCase()
    if (!isHostName(host)) return { hosts: NONE, problem: 'invalid-host' }
    if (hosts.has(host)) return { hosts: NONE, problem: 'duplicate-host' }
    if (!isPublicationSlug(slug))
      return { hosts: NONE, problem: 'invalid-slug' }
    hosts.set(host, slug)
  }
  return { hosts }
}

/**
 * The host name a `Host` header (or a URL's `host`) names, as the allowlist is
 * keyed: lowercased, without its port or a trailing dot. Null for an IP
 * literal or anything that is not a host name.
 */
export function hostNameOf(host: string | null | undefined): string | null {
  if (!host) return null
  let name = host.trim().toLowerCase()
  if (name.startsWith('[')) return null
  const colon = name.lastIndexOf(':')
  if (colon >= 0) {
    if (!/^[0-9]{1,5}$/.test(name.slice(colon + 1))) return null
    name = name.slice(0, colon)
  }
  if (name.endsWith('.')) name = name.slice(0, -1)
  return isHostName(name) ? name : null
}

/** The slug `host` resolves to, or null. */
export function resolvePublicHost(
  hosts: PublicHosts,
  host: string | null | undefined,
): string | null {
  if (hosts.size === 0) return null
  const name = hostNameOf(host)
  return name === null ? null : (hosts.get(name) ?? null)
}

let cached: { raw: string | undefined; hosts: PublicHosts } | undefined
const warned = new Set<string>()

/**
 * The allowlist this server was started with. Parsed once per distinct value;
 * an invalid one is logged once and resolves nothing.
 */
export function configuredPublicHosts(
  env: Record<string, string | undefined> = typeof process === 'undefined'
    ? {}
    : process.env,
): PublicHosts {
  const raw = env[PUBLIC_HOSTS_ENV]
  if (cached && cached.raw === raw) return cached.hosts
  const parsed = parsePublicHosts(raw)
  if (parsed.problem && raw !== undefined && !warned.has(raw)) {
    warned.add(raw)
    console.warn(
      `${PUBLIC_HOSTS_ENV} is set but was refused (${parsed.problem}); no host name resolves to an immersive publication.`,
    )
  }
  cached = { raw, hosts: parsed.hosts }
  return parsed.hosts
}
