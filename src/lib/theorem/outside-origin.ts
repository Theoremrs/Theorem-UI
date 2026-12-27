// Pure helpers for attributing and validating messages that arrived in a run
// from outside the person's own composer (for example a GitHub comment).

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Removes C0/C1 control characters, lone surrogates, invisible fillers, bidi
// controls and format characters while keeping U+200D (ZWJ) when it joins
// emoji sequences (for example family, profession or skin-toned emoji).
const CONTROL_OR_INVISIBLE =
  /[\p{Cc}\p{Cs}]|\u034F|\u115F|\u1160|\u17B4|\u17B5|\u180E|\u3164|\uFFA0|(?!\u200D)\p{Cf}|(?<!\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)\u200D|\u200D(?!\p{Extended_Pictographic})/gu

const GITHUB_PREFIX = 'https://github.com/'
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const GITHUB_REPO = /^[A-Za-z0-9._-]+$/
const GITHUB_NUMBER = /^[1-9]\d*$/
const GITHUB_COMMIT = /^[0-9a-fA-F]{7,40}$/
const BAD_URL_CHARS = /[\s\\\p{Cc}]/u
const BAD_PERCENT = /%(?![0-9A-Fa-f]{2})/
const ENCODED_PATH_SEP = /%2[ef]|%5c/i

function splitGraphemes(text: string): string[] {
  const out: string[] = []
  for (const { segment } of GRAPHEMES.segment(text)) out.push(segment)
  return out
}

/**
 * Cleans an untrusted attribution label (`from` or `item`): collapses
 * whitespace, strips control/bidi/invisible characters while preserving emoji
 * joiners and ordinary non-Latin scripts, treats empty as absent, and caps the
 * visible length with an ellipsis.
 */
export function cleanOutsideLabel(
  value: unknown,
  max = 120,
): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = value
    .replace(/\s+/g, ' ')
    .replace(CONTROL_OR_INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return undefined
  const limit = Math.max(2, max)
  const graphemes = splitGraphemes(cleaned)
  if (graphemes.length <= limit) return cleaned
  return `${graphemes
    .slice(0, limit - 1)
    .join('')
    .trimEnd()}…`
}

/**
 * Accepts only a real `https://github.com/<owner>/<repo>/(issues|pull|discussions|commit)/<id>`
 * address (with an optional query or fragment), parsed with `URL` and free of
 * dot segments, double slashes, encoded slashes/dots or bad percent escapes.
 */
export function githubItemUrl(address: unknown): string | undefined {
  if (typeof address !== 'string' || !address.startsWith(GITHUB_PREFIX))
    return undefined
  if (BAD_URL_CHARS.test(address) || BAD_PERCENT.test(address)) return undefined
  const rest = address.slice('https://github.com'.length)
  const cut = rest.search(/[?#]/)
  const rawPath = cut === -1 ? rest : rest.slice(0, cut)
  if (rawPath.includes('//') || ENCODED_PATH_SEP.test(rawPath)) return undefined
  const segments = rawPath.slice(1).split('/')
  if (segments.length !== 4) return undefined
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    )
  )
    return undefined
  const [owner = '', repo = '', kind = '', id = ''] = segments
  if (!GITHUB_OWNER.test(owner) || !GITHUB_REPO.test(repo)) return undefined
  const validItem =
    ((kind === 'issues' || kind === 'pull' || kind === 'discussions') &&
      GITHUB_NUMBER.test(id)) ||
    (kind === 'commit' && GITHUB_COMMIT.test(id))
  if (!validItem) return undefined
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    return undefined
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'github.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== rawPath
  )
    return undefined
  return parsed.href
}

export type OutsideSource = {
  from?: string
  github: boolean
  item?: string
  url?: string
}

/** Who wrote words the person did not, as far as their origin says. */
export function outsideSource(origin: unknown): OutsideSource {
  const part =
    origin !== null && typeof origin === 'object' && !Array.isArray(origin)
      ? (origin as Record<string, unknown>)
      : {}
  const where = typeof part.place === 'string' ? part.place : ''
  const github =
    where === 'a GitHub comment' || where.startsWith('a GitHub comment on ')
  // "a GitHub comment on <item> (<address>)" or "a GitHub comment on <item>",
  // optionally followed by "; ...".
  const match = github
    ? /^a GitHub comment on ([^();]+?)(?:\s+\(([^;]*)\))?(?:;|$)/.exec(where)
    : null
  const item = match ? cleanOutsideLabel(match[1]) : undefined
  return {
    from: cleanOutsideLabel(part.from),
    github,
    item,
    url: item && match && match[2] ? githubItemUrl(match[2]) : undefined,
  }
}

/** Plain-text heading naming an outside message's sender and item. */
export function outsideHeading(origin: unknown): string {
  const { from, github, item } = outsideSource(origin)
  let heading = github ? 'GitHub comment' : 'Message from outside'
  if (from) heading += ` from ${from}`
  if (item) heading += ` on ${item}`
  return heading
}
