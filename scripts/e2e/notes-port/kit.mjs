// What every phase of the Notes port scenario shares: the check registry, the
// signed-in session's API helpers (Theorem refuses a write without a CSRF
// token and an Idempotency-Key), seeding through the real routes, and a few
// UI helpers. Nothing here starts the stack.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { UI } from '../config.mjs'
import { READ, SHOTS, log, open } from '../lib.mjs'

export const DOCS = 'theorem-document/2'
export const FILES = 'theorem-files/1'
// A debug server on a loaded machine: how long one check waits for Theorem.
export const SETTLE = 90_000
// A real model call through Theorem's catalog.
export const MODEL_WAIT = 600_000

/** The Mod key of this machine's browser shortcuts. */
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

export const MARK = `np${Date.now().toString(36)}`

/** Every registered check, in registration order. */
export const registry = []

/**
 * Register the check for one acceptance ID. `fn(t)` drives the app and calls
 * `t.expect(label, passed, detail)` for each thing the ID's sentence claims.
 * `late` checks run after the others; `model` ones also get minutes, not seconds.
 */
export function define(id, claim, fn, opts = {}) {
  registry.push({ id, claim, fn, ...opts, late: opts.late ?? opts.model ?? false })
}

const snakeToCamel = (key) => key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())
/** Theorem's wire is snake_case and the SDK's types are camelCase; checks read either. */
export function camel(value) {
  if (Array.isArray(value)) return value.map(camel)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [snakeToCamel(k), camel(v)]),
    )
  return value
}

/** A class's lowercase name, as the standard Notes classes spell theirs ("page"). */
export const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function until(fn, { timeout = SETTLE, every = 750, what = 'the condition' } = {}) {
  const by = Date.now() + timeout
  let last
  for (;;) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) {
      last = undefined
      if (Date.now() >= by) throw error
    }
    if (Date.now() >= by) throw new Error(`timed out waiting for ${what}`)
    await sleep(every)
  }
}

/** The Loro snapshot a new note starts as (lib/theorem/note-canonical.ts encodeNote). */
export async function canonicalOf(markdown) {
  const { LoroDoc } = await import('loro-crdt')
  const doc = new LoroDoc()
  const block = doc.getTree('blocks').createNode().createNode()
  doc.getMap(`attrs:${block.id}`).set('kind', 'paragraph')
  doc.getText(`text:${block.id}`).insert(0, markdown)
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

/** The session every check runs in, with the helpers they share. */
export async function startSession() {
  const session = await open('/notes')
  const { page, context, browser } = session
  const bootstrap = await (await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()
  let csrf = bootstrap.csrfToken
  const dir = `E2E ${MARK}`

  /** One request as the signed-in browser; json is camelCased. */
  async function api(method, path, { data, headers = {}, query, multipart, ifMatch } = {}) {
    const url = new URL(path.startsWith('http') ? path : UI + path)
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v))
    const send = () =>
      context.request.fetch(url.toString(), {
        ...READ,
        method,
        data,
        multipart,
        headers: {
          ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrf, 'Idempotency-Key': randomUUID() }),
          ...(ifMatch ? { 'If-Match': String(ifMatch) } : {}),
          ...headers,
        },
      })
    let response = await send()
    if (response.status() === 403 && method !== 'GET') {
      csrf = (await (await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()).csrfToken
      response = await send()
    }
    const text = await response.text()
    let json
    try {
      json = camel(JSON.parse(text))
    } catch {
      json = undefined
    }
    return { status: response.status(), ok: response.ok(), json, text, headers: response.headers() }
  }
  const must = (what, r) => {
    if (!r.ok) throw new Error(`${what}: ${r.status} ${r.text.slice(0, 300)}`)
    return r.json
  }

  const files = {
    read: (path) => api('GET', '/api/files/v1/content', { query: { schema: FILES, path } }),
    /** Write a note by vault path; an existing one is replaced against its hash. */
    async write(path, text) {
      const body = { schema: FILES, path, data: text, encoding: 'utf8' }
      let r = await api('PUT', '/api/files/v1/content', { data: body })
      if (!r.ok && [409, 412, 428].includes(r.status)) {
        const current = await files.read(path)
        r = await api('PUT', '/api/files/v1/content', {
          data: body,
          ifMatch: current.json?.contentHash,
        })
      }
      return must(`write ${path}`, r)
    },
    search: (query, limit = 20) =>
      api('GET', '/api/files/v1/search', { query: { schema: FILES, query, limit } }),
    links: (path) => api('GET', '/api/files/v1/links', { query: { schema: FILES, path } }),
    backlinks: (path) => api('GET', '/api/files/v1/backlinks', { query: { schema: FILES, path } }),
    resolve: (target, from) =>
      api('GET', '/api/files/v1/resolve', { query: { schema: FILES, target, from } }),
    entries: () => api('GET', '/api/files/v1/entries', { query: { schema: FILES } }),
    remove: (path) =>
      api('DELETE', '/api/files/v1/content', { query: { schema: FILES, path } }),
  }

  const docs = {
    get: (id) =>
      api('GET', `/api/documents/v2/documents/${encodeURIComponent(id)}`, { query: { schema: DOCS } }),
    list: (query = {}) =>
      api('GET', '/api/documents/v2/documents', { query: { schema: DOCS, limit: 200, ...query } }),
    /** A note made the way the app makes one: a Documents v2 create with a Loro snapshot. */
    async create(markdown) {
      const bytes = await canonicalOf(markdown)
      const digest = `sha256:${(await import('node:crypto')).createHash('sha256').update(bytes).digest('hex')}`
      const title = (/^#\s+(.+)$/m.exec(markdown)?.[1] ?? markdown.split('\n')[0] ?? '').trim()
      const key = randomUUID()
      const r = await api('POST', '/api/documents/v2/documents', {
        headers: { 'Idempotency-Key': key },
        data: {
          schema: DOCS,
          idempotencyKey: key,
          body: {
            title,
            documentKind: 'authored',
            markdownProjection: markdown,
            canonical: {
              placement: 'inline',
              bytesBase64: Buffer.from(bytes).toString('base64'),
              size: bytes.length,
              digest,
            },
          },
        },
      })
      return must('create document', r).document
    },
  }

  /** The note's Markdown as Theorem holds it now. */
  const markdownOf = async (documentId) =>
    (await docs.get(documentId)).json?.markdownProjection ?? ''

  /**
   * A note seeded at `<run folder>/<title>.md` through the Files route, so its
   * path is known; answers where it landed. Titles carry the run mark.
   */
  async function note(title, markdown, { folder = dir } = {}) {
    const path = `${folder}/${title}.md`
    const receipt = await files.write(path, markdown ?? `# ${title}\n`)
    const documentId = receipt.entry?.document?.documentId
    return { title, path, documentId, entryId: receipt.entry?.entryId, hash: receipt.contentHash }
  }

  /** GraphQL answers as sent: JSON scalars (schemas, records) keep their snake_case keys. */
  const graphql = async (query, variables = {}) => {
    const r = await api('POST', '/graphql', { data: { query, variables } })
    const body = r.json ? JSON.parse(r.text) : undefined
    if (!r.ok || body?.errors?.length)
      throw new Error(`graphql: ${r.status} ${JSON.stringify(body?.errors ?? r.text.slice(0, 200))}`)
    return body.data
  }
  const verb = async (objectTypeId, name, input) => {
    const out = (
      await graphql(
        `mutation V($t: String!, $v: String!, $i: JSON!) { invokeRecordVerb(objectTypeId: $t, verb: $v, input: $i) }`,
        { t: objectTypeId, v: name, i: input },
      )
    ).invokeRecordVerb
    return out?.record ?? out
  }
  const classes = async () =>
    (await graphql('{ dataModel(includeObserved: false) { objectTypes } }')).dataModel.objectTypes
  /**
   * The class a person calls `name`: matched by label ("Page") or by its
   * lowercase name ("page"), a standard Notes class before a declared one.
   */
  const classNamed = (list, name) =>
    list
      .filter((c) => c.label_singular === name || c.name_singular === name || c.name_singular === slug(name))
      .sort((a, b) => Number(Boolean(b.extensions?.['theorem.notes']?.standard)) - Number(Boolean(a.extensions?.['theorem.notes']?.standard)))[0]
  /** Declare a class (idempotent by name: an existing one is returned). */
  async function declareClass(name, fields = [], extras = {}) {
    const existing = classNamed(await classes(), name)
    if (existing && !extras.replace) return existing
    const input = {
      name_singular: existing?.name_singular ?? slug(name),
      name_plural: existing?.name_plural ?? `${slug(name)}s`,
      label_singular: name,
      label_plural: `${name}s`,
      node_label: name,
      label_identifier_field: fields[0]?.key ?? 'name',
      fields: fields.length ? fields : [textField('name', 'Name')],
      field_sets: [],
      enforcement: 'observe',
      system: false,
      extensions: extras.extensions ?? {},
      ...(existing ? { object_type_id: existing.object_type_id } : {}),
    }
    const out = (
      await graphql('mutation D($i: JSON!) { declareSchema(input: $i) }', {
        i: existing
          ? { ...input, expected_content_anchor: existing.content_anchor ?? existing.contentAnchor }
          : input,
      })
    ).declareSchema
    return out.object_type
  }

  /** Saved views (dataViews): save a spec and run it; `host` is the object `$this` names. */
  const view = {
    async save(title, spec, extra = {}) {
      const id = `np-${MARK}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
      await graphql(
        'mutation S($id: String!, $query: JSON!, $title: String) { upsertDataView(id: $id, query: $query, title: $title) }',
        { id, title, query: { ...spec, ...extra } },
      )
      return id
    },
    async run(id, host) {
      const data = await graphql(
        'query R($id: String!, $this: String) { dataView(id: $id, run: true, this: $this) }',
        { id, this: host ?? null },
      )
      const body = data.dataView ?? {}
      const records = Array.isArray(body.records) ? body.records : []
      const field = (r, k) => r?.fields?.[k] ?? r?.properties?.[k] ?? r?.computed?.[k]
      return { records, summaries: body.summaries ?? [], body, field }
    },
    list: async () => (await graphql('{ dataViews }')).dataViews,
  }

  const ui = {
    editor: () => page.locator('.note-page .ProseMirror').first(),
    notesNav: () => page.getByRole('navigation', { name: 'Notes' }),
    async go(path) {
      await page.goto(UI + path, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    },
    /** Open a note in the app by its Theorem document id and wait for its editor. */
    async openNote(documentId) {
      await ui.go(`/notes/${encodeURIComponent(documentId)}`)
      await ui.editor().waitFor(READ)
    },
    /** Reload the page and wait for the editor, as a second device would start. */
    async reload() {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
      await ui.editor().waitFor(READ)
    },
    /** The sidebar search, as notes.mjs drives it. */
    async search(text) {
      await page.getByLabel('Search notes').fill(text)
    },
    /** The command palette / quick switcher: the app's go-somewhere shortcut. */
    async quickSwitch(text, key = 'Enter') {
      await page.keyboard.press(`${MOD}+K`)
      const box = page.getByLabel('Command palette').getByRole('combobox')
      await box.fill(text)
      await sleep(600)
      await page.keyboard.press(key)
    },
    /** Type into the open note at its end. */
    async type(text) {
      await ui.editor().click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type(text)
    },
    /** Wait until the saved Markdown of a note holds `text`. */
    saved: (documentId, text, timeout = SETTLE) =>
      until(async () => (await markdownOf(documentId)).includes(text), { timeout, what: `${text} saved` }),
    async shot(name) {
      await page.screenshot({ path: join(SHOTS, `notes-port-${name}.png`) })
    },
    /** A tool tab of the open note's tool group (Outline, Backlinks, Info ...). */
    tool: (name) => page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first(),
    /** A browser nobody is signed in to. */
    async stranger() {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      return { ctx, page: await ctx.newPage() }
    },
  }

  const t = {
    ...session,
    api,
    must,
    files,
    docs,
    note,
    markdownOf,
    graphql,
    verb,
    classes,
    declareClass,
    classNamed: async (name) => classNamed(await classes(), name),
    view,
    ui,
    dir,
    mark: MARK,
    until,
    sleep,
    log,
    steps: [],
    expect(label, passed, detail = '') {
      t.steps.push({ label, passed: Boolean(passed), detail: String(detail ?? '').slice(0, 300) })
      return Boolean(passed)
    },
  }
  return t
}

export const textField = (key, label) => ({
  key,
  label,
  field_type: { kind: 'text' },
  required: false,
  system: false,
})
export const field = (key, label, kind, extra = {}) => ({
  key,
  label,
  field_type: { kind, ...extra },
  required: false,
  system: false,
})
