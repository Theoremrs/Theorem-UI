#!/usr/bin/env bun
// SOURCING: @theoremharness/sdk TheoremClient (documents.create/get/revise, as
// lib/theorem/apps.ts writes an App), lib/theorem/note-canonical (encodeNote,
// reviseNote and contentDigest: the App layout every App uses), node:fs and
// scripts/immersive/publish-reference.mjs (staging and activation, reused as
// is). Publishes publications/theorem-landing as an ordinary Theorem App
// revision, then as an immersive publication at one or more slugs.
//
// Sign-in follows the e2e scenarios: the session their signed-in browser keeps
// at $E2E_DATA_DIR/browser-state.json, for the UI at $E2E_UI_PORT. The App's
// document id is remembered in $E2E_DATA_DIR/landing-app.json so a second run
// revises the same App (a new revision, the same document) instead of making
// another. Nothing secret is printed.
//
//   bun scripts/immersive/publish-landing.ts [--slug join] [--slug theorem] [--dry-run]
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { TheoremClient } from '@theoremharness/sdk'
import {
  contentDigest,
  encodeNote,
  noteMarkdown,
  reviseNote,
} from '../../src/lib/theorem/note-canonical'
import { DATA_DIR, UI } from '../e2e/config.mjs'

const root = resolve(import.meta.dirname, '../..')
const { values } = parseArgs({
  options: {
    slug: {
      type: 'string',
      multiple: true,
    },
    source: {
      type: 'string',
      default: join(root, 'publications/theorem-landing/index.html'),
    },
    'base-url': { type: 'string', default: UI },
    'browser-state': {
      type: 'string',
      default: join(DATA_DIR, 'browser-state.json'),
    },
    'dry-run': { type: 'boolean', default: false },
  },
})

const html = readFileSync(values.source, 'utf8')
const study = html.includes('<meta name="theorem-study" content="v1">')
// Marked publications travel with the author-owned metadata and digest.
// Refuse an incomplete or mismatched package before touching the document.
type Package = {
  contract: string
  source: string
  slugs: string[]
  title: string
  description: string
  fallback: string
  surfaces: string[]
  operations: string[]
}
const metadata: Package | undefined = study
  ? JSON.parse(
      readFileSync(resolve(values.source, '../requirements.json'), 'utf8'),
    )
  : undefined
if (
  metadata &&
  (metadata.contract !== 'observatory/1' ||
    metadata.source !== createHash('sha256').update(html).digest('hex') ||
    ![metadata.title, metadata.description, metadata.fallback].every(
      (text) => typeof text === 'string' && text.trim(),
    ) ||
    !Array.isArray(metadata.slugs) ||
    !metadata.slugs.length ||
    !metadata.slugs.every((slug) =>
      ['join', 'theorem', 'theorem-landing'].includes(slug),
    ) ||
    metadata.surfaces?.join(',') !==
      'thread,composer,xanadu-branch,artifact-inspect,cad-part' ||
    metadata.operations?.join(',') !== 'xanadu.expand')
)
  throw Error('Incomplete or mismatched Observatory package')
const slugs = values.slug ??
  metadata?.slugs ?? ['join', 'theorem', 'theorem-landing']
const TITLE = metadata?.title ?? 'Theorem. The user agent.'
const DESCRIPTION =
  metadata?.description ??
  'A live Theorem workspace inside a drawn world: try an idea, pull it into a branch, look at how the page is made, and keep what you started.'
const FALLBACK =
  metadata?.fallback ??
  `Theorem. The user agent.

Explore an idea. Build something. Keep going.

This page is a Theorem publication: an ordinary Theorem App, published at its own address. Its interactive version draws "Hello, world." with a small GPU program, pulls back into a desert of glyphs, and opens a live Theorem workspace where you can send your own idea, drag it onto "Expand here" to grow a linked branch, inspect how the page is made, and change its light.

Visitors can try a live guest workspace right on the page before signing in; creating an account carries the conversation and its branches into their Theorem workspace.

Created by Travis Gilbert.`

const base = new URL(values['base-url'])
const appRecord = join(DATA_DIR, 'landing-app.json')

function cookies(): string {
  const state = JSON.parse(readFileSync(values['browser-state'], 'utf8')) as {
    cookies?: Array<{ name: string; value: string; domain?: string }>
  }
  const host = base.hostname
  const header = (state.cookies ?? [])
    .filter((cookie) => {
      const domain = String(cookie.domain ?? '').replace(/^\./, '')
      return host === domain || host.endsWith(`.${domain}`)
    })
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ')
  if (!header)
    throw new Error(`No session for ${base.host} in the browser state.`)
  return header
}

if (values['dry-run']) {
  console.log(
    `Would publish ${values.source} (${Buffer.byteLength(html)} bytes) as an App,`,
  )
  console.log(
    `then stage and activate it at ${slugs.join(', ')} on ${base.origin}.`,
  )
  process.exit(0)
}

if (!existsSync(values['browser-state'])) {
  console.error(
    `No signed-in browser state at ${values['browser-state']}. Run an e2e scenario once to sign in.`,
  )
  process.exit(1)
}
const cookie = cookies()
const client = new TheoremClient({
  baseUrl: base.origin,
  auth: false,
  fetch: (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set('Cookie', cookie)
    return fetch(input, { ...init, headers })
  },
} as ConstructorParameters<typeof TheoremClient>[0])

const boot = await fetch(`${base.origin}/api/chat/v1/bootstrap`, {
  headers: { Cookie: cookie, Accept: 'application/json' },
})
if (!boot.ok) {
  console.error(
    `bootstrap: ${boot.status}. Sign in again with an e2e scenario.`,
  )
  process.exit(1)
}
const csrf = ((await boot.json()) as { csrfToken?: string }).csrfToken
if (!csrf) throw new Error('bootstrap did not return a CSRF token')
const writeHeaders = () => {
  const key = randomUUID()
  return { 'X-CSRF-Token': csrf, 'Idempotency-Key': key, idempotencyKey: key }
}

const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const fromBase64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'))

async function body(canonical: Uint8Array) {
  return {
    title: TITLE,
    documentKind: 'theorem.app',
    markdownProjection: html,
    canonical: {
      placement: 'inline' as const,
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest: await contentDigest(canonical),
    },
  }
}

type Revision = { position: string | number; contentDigest: string }
let documentId: string | undefined = existsSync(appRecord)
  ? (JSON.parse(readFileSync(appRecord, 'utf8')) as { documentId?: string })
      .documentId
  : undefined
let revision: Revision

if (documentId) {
  const snapshot = await client.documents.get({
    documentId,
    schema: 'theorem-document/2',
  })
  const current =
    snapshot.canonical.placement === 'inline'
      ? fromBase64(snapshot.canonical.bytesBase64)
      : undefined
  if (current && noteMarkdown(current) === html) {
    revision = snapshot.summary.revision as Revision
    console.log(
      `app      ${documentId}  unchanged at revision ${revision.position}`,
    )
  } else {
    const canonical = current ? reviseNote(current, html) : encodeNote(html)
    const receipt = await client.documents.revise({
      ...writeHeaders(),
      'If-Match': String(snapshot.summary.revision.position),
      documentIdPath: documentId,
      documentId,
      schema: 'theorem-document/2',
      expectedRevision: snapshot.summary.revision,
      body: await body(canonical),
    })
    revision = receipt.document.revision as Revision
    console.log(`app      ${documentId}  revised to ${revision.position}`)
  }
} else {
  const receipt = await client.documents.create({
    ...writeHeaders(),
    schema: 'theorem-document/2',
    body: await body(encodeNote(html)),
  })
  documentId = receipt.document.documentId
  revision = receipt.document.revision as Revision
  writeFileSync(appRecord, JSON.stringify({ documentId }), { mode: 0o600 })
  console.log(
    `app      ${documentId}  created at revision ${revision.position}`,
  )
}

const args = [
  join(root, 'scripts/immersive/publish-reference.mjs'),
  ...slugs.flatMap((slug) => ['--slug', slug]),
  '--document-id',
  documentId,
  '--position',
  String(revision.position),
  '--digest',
  revision.contentDigest,
  '--base-url',
  base.origin,
  '--browser-state',
  values['browser-state'],
  '--title',
  TITLE,
  '--description',
  DESCRIPTION,
  '--fallback',
  FALLBACK,
  '--surfaces',
  'thread,composer,xanadu-branch,artifact-inspect,cad-part',
  '--operations',
  'xanadu.expand',
]
const result = spawnSync('node', args, { stdio: 'inherit' })
process.exit(result.status ?? 1)
