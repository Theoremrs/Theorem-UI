#!/usr/bin/env node
// SOURCING: node:util parseArgs and the global fetch; nothing else. Stages and
// activates one immersive publication (CONTRACTS.md C2,
// `theorem.immersive-publication/1`) for an App revision that already exists,
// through the same signed-in UI origin the app uses.
//
// Sign-in follows the end-to-end scenarios (scripts/e2e): the session is the
// one their signed-in browser state keeps at $E2E_DATA_DIR/browser-state.json
// (default ~/.theorem/e2e), for the UI at $E2E_UI_PORT (default
// http://localhost:3102). Run any scenario once to sign in, or pass
// --browser-state for another Playwright storage state.
//
// Nothing secret is printed: not the session cookie, not the CSRF token, and
// a refusal is reported by its code and detail only.
//
//   node scripts/immersive/publish-reference.mjs \
//     --slug reference --document-id doc_… --position 4 --digest sha256:… \
//     [--slug reference-2] [--base-url http://localhost:3102] \
//     [--title …] [--description …] [--fallback-file notes.md | --fallback …] \
//     [--surfaces thread,composer,xanadu-branch,artifact-inspect] \
//     [--operations xanadu.expand] [--scene-file scene.json] [--guided] \
//     [--browser-state path] [--dry-run]
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { DATA_DIR, UI } from '../e2e/config.mjs'

const SCHEMA = 'theorem.immersive-publication/1'
const RUNTIME = {
  artifactRuntime: 'theorem.artifact-runtime/1',
  surfaces: 'theorem.immersive-surfaces/1',
}
const SURFACE_KINDS = [
  'thread',
  'composer',
  'xanadu-branch',
  'artifact-inspect',
  'cad-part',
]
const OPERATIONS = ['xanadu.expand']
const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/
const DIGEST = /^sha256:[0-9a-f]{64}$/
const POSITION = /^(0|[1-9][0-9]{0,19})$/
const TIMEOUT_MS = 30_000

const USAGE = `Stage and activate an immersive publication of an existing App revision.

  --slug <slug>            Publication address (repeatable: same manifest, each slug)
  --document-id <id>       The App document
  --position <n>           The App revision's position (decimal)
  --digest <sha256:…>      The App revision's content digest
  --base-url <url>         Theorem UI origin (default ${UI})
  --title <text>           Default "Theorem reference publication"
  --description <text>     Default "A reference immersive publication."
  --fallback <text> | --fallback-file <path>
                           Text shown without scripts (default: title and description)
  --surfaces <list>        Default ${SURFACE_KINDS.join(',')}
  --operations <list>      Default ${OPERATIONS.join(',')} ("" for none)
  --scene-file <path>      initialScene JSON (default {})
  --guided                 entry.guided = true
  --browser-state <path>   Signed-in Playwright storage state
                           (default ${join(DATA_DIR, 'browser-state.json')})
  --dry-run                Print the manifest and the requests; send nothing
`

function fail(message, code = 2) {
  console.error(message)
  process.exit(code)
}

let parsed
try {
  parsed = parseArgs({
    options: {
      slug: { type: 'string', multiple: true },
      'document-id': { type: 'string' },
      position: { type: 'string' },
      digest: { type: 'string' },
      'base-url': { type: 'string', default: UI },
      title: { type: 'string', default: 'Theorem reference publication' },
      description: {
        type: 'string',
        default: 'A reference immersive publication.',
      },
      fallback: { type: 'string' },
      'fallback-file': { type: 'string' },
      surfaces: { type: 'string', default: SURFACE_KINDS.join(',') },
      operations: { type: 'string', default: OPERATIONS.join(',') },
      'scene-file': { type: 'string' },
      guided: { type: 'boolean', default: false },
      'browser-state': {
        type: 'string',
        default: join(DATA_DIR, 'browser-state.json'),
      },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    strict: true,
  }).values
} catch (error) {
  fail(`${error.message}\n\n${USAGE}`)
}
if (parsed.help) {
  console.log(USAGE)
  process.exit(0)
}

const list = (text) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

// ---------------------------------------------------------------------------
// The manifest, checked as the server will check it.
// ---------------------------------------------------------------------------

const problems = []
const slugs = parsed.slug ?? []
if (slugs.length === 0) problems.push('--slug is required')
for (const slug of slugs)
  if (!SLUG.test(slug))
    problems.push(
      `--slug ${JSON.stringify(slug)}: 2-63 lowercase letters, digits or hyphens, not starting or ending with a hyphen`,
    )
const documentId = parsed['document-id']
if (!documentId || documentId.length > 256)
  problems.push('--document-id is required (at most 256 characters)')
if (!parsed.position || !POSITION.test(parsed.position))
  problems.push('--position is required, as a decimal string')
if (!parsed.digest || !DIGEST.test(parsed.digest))
  problems.push('--digest is required, as sha256:<64 lowercase hex>')
const title = parsed.title.trim()
if (!title || [...title].length > 200)
  problems.push('--title is 1 to 200 characters')
if ([...parsed.description].length > 1000)
  problems.push('--description is at most 1000 characters')
if (parsed.fallback !== undefined && parsed['fallback-file'] !== undefined)
  problems.push('give --fallback or --fallback-file, not both')
const surfaces = list(parsed.surfaces)
const operations = list(parsed.operations)
for (const kind of surfaces)
  if (!SURFACE_KINDS.includes(kind))
    problems.push(
      `--surfaces: ${kind} is not one of ${SURFACE_KINDS.join(', ')}`,
    )
for (const operation of operations)
  if (!OPERATIONS.includes(operation))
    problems.push(
      `--operations: ${operation} is not one of ${OPERATIONS.join(', ')}`,
    )
if (new Set(surfaces).size !== surfaces.length)
  problems.push('--surfaces names a kind twice')

const fallbackText =
  parsed['fallback-file'] !== undefined
    ? readFileSync(parsed['fallback-file'], 'utf8')
    : (parsed.fallback ??
      `# ${title}${parsed.description ? `\n\n${parsed.description}` : ''}`)
if (Buffer.byteLength(fallbackText, 'utf8') > 16 * 1024)
  problems.push('the fallback text is over 16 KiB')

let initialScene = {}
if (parsed['scene-file'] !== undefined) {
  try {
    initialScene = JSON.parse(readFileSync(parsed['scene-file'], 'utf8'))
  } catch (error) {
    problems.push(`--scene-file is not JSON: ${error.message}`)
  }
}
if (Buffer.byteLength(JSON.stringify(initialScene), 'utf8') > 8 * 1024)
  problems.push('initialScene is over 8 KiB of JSON')

let base
try {
  base = new URL(parsed['base-url'])
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error()
} catch {
  problems.push('--base-url is an http(s) origin')
}

if (problems.length) fail(`${problems.join('\n')}\n\n${USAGE}`)

const manifest = {
  schema: SCHEMA,
  title,
  description: parsed.description,
  artifact: {
    documentId,
    position: parsed.position,
    contentDigest: parsed.digest,
  },
  runtime: RUNTIME,
  grants: {
    surfaces,
    ...(operations.length ? { operations } : {}),
  },
  initialScene,
  fallback: { text: fallbackText },
  entry: { guided: parsed.guided },
}

const origin = base.origin
const ownerPath = (slug, action) =>
  `/api/publish/v1/immersive/${encodeURIComponent(slug)}${action ? `/${action}` : ''}`

// ---------------------------------------------------------------------------
// Dry run: what would be sent, with nothing read from the browser state.
// ---------------------------------------------------------------------------

if (parsed['dry-run']) {
  const signedIn = '<the signed-in session cookie, not shown>'
  const csrf = '<from GET /api/chat/v1/bootstrap, not shown>'
  console.log('Manifest:')
  console.log(JSON.stringify(manifest, null, 2))
  console.log(
    `\nSession: ${existsSync(parsed['browser-state']) ? 'browser state found' : 'no browser state yet (run an e2e scenario to sign in)'} at ${parsed['browser-state']}`,
  )
  console.log('\nRequests (nothing is sent in a dry run):')
  console.log(`  GET  ${origin}/api/chat/v1/bootstrap  Cookie: ${signedIn}`)
  for (const slug of slugs) {
    console.log(
      `  POST ${origin}${ownerPath(slug, 'revisions')}  Cookie, X-CSRF-Token: ${csrf}, Idempotency-Key: <new uuid>  body: the manifest above`,
    )
    console.log(
      `  GET  ${origin}${ownerPath(slug)}  (reads the active revision)`,
    )
    console.log(
      `  POST ${origin}${ownerPath(slug, 'activate')}  Cookie, X-CSRF-Token, Idempotency-Key: <new uuid>  body: {"revision":"<staged>","expectedActive":<read above>}`,
    )
    console.log(`  then read ${origin}/p/${slug}?revision=<staged>`)
  }
  process.exit(0)
}

// ---------------------------------------------------------------------------
// The signed-in session, from the e2e browser state.
// ---------------------------------------------------------------------------

function cookieHeader(statePath, url) {
  if (!existsSync(statePath))
    fail(
      `No signed-in browser state at ${statePath}. Run an e2e scenario once to sign in, or pass --browser-state.`,
      1,
    )
  let state
  try {
    state = JSON.parse(readFileSync(statePath, 'utf8'))
  } catch {
    fail(`${statePath} is not a Playwright storage state.`, 1)
  }
  const now = Date.now() / 1000
  const host = url.hostname
  const cookies = (Array.isArray(state?.cookies) ? state.cookies : []).filter(
    (cookie) => {
      if (typeof cookie?.name !== 'string' || typeof cookie?.value !== 'string')
        return false
      const domain = String(cookie.domain ?? '').replace(/^\./, '')
      const matches = host === domain || host.endsWith(`.${domain}`)
      const live =
        typeof cookie.expires !== 'number' ||
        cookie.expires < 0 ||
        cookie.expires > now
      const secureOk =
        !cookie.secure || url.protocol === 'https:' || host === 'localhost'
      return matches && live && secureOk
    },
  )
  if (cookies.length === 0)
    fail(
      `${statePath} holds no session for ${url.host}. Sign in there with an e2e scenario first.`,
      1,
    )
  return {
    header: cookies
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; '),
    secrets: cookies
      .map((cookie) => cookie.value)
      .filter((value) => value.length >= 6),
  }
}

const session = cookieHeader(parsed['browser-state'], base)
const secrets = [...session.secrets]

/** Text safe to print: no session value or CSRF token survives in it. */
function redact(text) {
  let safe = String(text)
  for (const secret of secrets) safe = safe.split(secret).join('<redacted>')
  return safe
}

async function call(method, path, { body, csrf } = {}) {
  const headers = {
    Accept: 'application/json',
    Cookie: session.header,
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(csrf ? { 'X-CSRF-Token': csrf, 'Idempotency-Key': randomUUID() } : {}),
  }
  let response
  try {
    response = await fetch(`${origin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    fail(redact(`${method} ${path} did not answer: ${error.message}`), 1)
  }
  const raw = await response.text().catch(() => '')
  let parsedBody
  try {
    parsedBody = raw ? JSON.parse(raw) : undefined
  } catch {
    parsedBody = undefined
  }
  return { status: response.status, body: parsedBody }
}

/** A refusal by its code and detail; never the request, never a header. */
function refusal(what, answer) {
  const body = answer.body && typeof answer.body === 'object' ? answer.body : {}
  const parts = [
    typeof body.code === 'string' ? body.code : undefined,
    typeof body.detail === 'string' ? body.detail.slice(0, 400) : undefined,
    typeof body.title === 'string' ? body.title.slice(0, 200) : undefined,
  ].filter(Boolean)
  return redact(
    `${what}: ${answer.status}${parts.length ? ` ${parts.join(' — ')}` : ''}`,
  )
}

const text = (value) => (typeof value === 'string' && value ? value : undefined)
const activeOf = (body) => {
  const held =
    body &&
    typeof body === 'object' &&
    body.pointer &&
    typeof body.pointer === 'object'
      ? body.pointer
      : body
  return held && typeof held === 'object' ? (text(held.active) ?? null) : null
}

const boot = await call('GET', '/api/chat/v1/bootstrap')
if (boot.status === 401)
  fail(
    `The browser state's session for ${base.host} has ended. Sign in again with an e2e scenario.`,
    1,
  )
const csrf = text(boot.body?.csrfToken)
if (boot.status !== 200 || !csrf) fail(refusal('bootstrap', boot), 1)
secrets.push(csrf)

let failed = false
for (const slug of slugs) {
  const staged = await call('POST', ownerPath(slug, 'revisions'), {
    body: manifest,
    csrf,
  })
  if (staged.status < 200 || staged.status >= 300) {
    console.error(refusal(`stage ${slug}`, staged))
    failed = true
    continue
  }
  const record =
    staged.body?.record && typeof staged.body.record === 'object'
      ? staged.body.record
      : staged.body
  const revision = text(record?.revision)
  if (!revision) {
    console.error(`stage ${slug}: Theorem did not name the staged revision`)
    failed = true
    continue
  }
  console.log(
    `staged   ${slug}  ${revision}${staged.body?.receipt?.reused ? ' (same content as before)' : ''}`,
  )

  const view = await call('GET', ownerPath(slug))
  if (view.status !== 200 && view.status !== 404) {
    console.error(refusal(`read ${slug}`, view))
    failed = true
    continue
  }
  const expectedActive = view.status === 404 ? null : activeOf(view.body)
  if (expectedActive === revision) {
    console.log(`active   ${slug}  already ${revision}`)
  } else {
    const activated = await call('POST', ownerPath(slug, 'activate'), {
      body: { revision, expectedActive },
      csrf,
    })
    if (activated.status < 200 || activated.status >= 300) {
      console.error(refusal(`activate ${slug}`, activated))
      failed = true
      continue
    }
    console.log(
      `active   ${slug}  ${revision} (was ${expectedActive ?? 'nothing'})`,
    )
  }
  console.log(
    `read at  ${origin}/p/${slug}?revision=${encodeURIComponent(revision)}`,
  )
}
process.exit(failed ? 1 : 0)
