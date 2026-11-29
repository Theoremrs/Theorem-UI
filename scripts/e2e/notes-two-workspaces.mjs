// Two workspaces, as two people against a real Theorem (OC-12, OC-13).
//
// The test account exports one of its classes with the class's objects from
// Object types. The second person's workspace shares nothing with the first:
// it lists none of that class or its objects, and reading, changing or linking
// the first workspace's records by id does nothing there. The second person
// imports the file from Object types: once as a new class, then again as a copy
// beside it. A relation to a class the second workspace has (a shipped class) is
// pointed at that class there; one to a class it lacks comes in as text. Nothing
// the import makes reaches the first workspace, and the file grants nothing.
//
// Start the stack with E2E_TWO_WORKSPACES=1. SOURCE names the test account's
// class to copy (Specimens by default): each run carries a fresh copy of it,
// named for the run, with its objects, since a retired class keeps its name and
// an earlier run's would make every import a copy. It needs objects, and a
// relation to a class the second workspace will not have shows the text
// fallback. The run's class is emptied and retired in both workspaces at the end.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OTHER_ACCOUNT } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const SOURCE = process.env.SOURCE ?? 'Specimens'
const STAMP = Date.now().toString(36).slice(-4)
const SETTLE = 90_000

/** Run `body` in the page against the records API the app itself uses. */
const inPage = (page, body, arg) =>
  page.evaluate(
    async ([source, arg]) => {
      const api = await import('/src/components/records/api.ts')
      try {
        return await (0, eval)(source)(api, arg)
      } catch (error) {
        return { error: String(error?.message ?? error) }
      }
    },
    [body.toString(), arg],
  )

const model = (page) =>
  inPage(page, async (api) => {
    const { objectTypes } = await api.readDataModel(false)
    return objectTypes.map((t) => ({
      id: t.object_type_id,
      tenant: t.tenant_id,
      name: t.name_singular,
      plural: t.label_plural,
      anchor: t.content_anchor,
      records: t.record_count ?? 0,
      relations: t.fields
        .filter((f) => f.field_type.kind === 'relation')
        .map((f) => ({ key: f.key, target: f.field_type.target_object_type_id })),
      kinds: Object.fromEntries(t.fields.map((f) => [f.key, f.field_type.kind])),
    }))
  })

const records = (page, typeId) =>
  inPage(
    page,
    async (api, id) => {
      const found = await api.findRecords(id, { limit: 200 })
      return { count: found.count, rows: found.rows }
    },
    typeId,
  )

const objectTypes = async (page) => {
  await page.getByRole('button', { name: 'Manage object types' }).click()
  // The sidebar's group is a heading too; the manager opens after it.
  await page.getByRole('heading', { name: 'Object types', exact: true }).last().waitFor()
}

/** Empty and retire every class a run of this scenario made here: `SOURCE <stamp>` and its imported copies. */
const clearRuns = (page) =>
  inPage(
    page,
    async (api, source) => {
      const run = new RegExp(`^${source} [a-z0-9]{4}( \\(imported.*\\))?$`)
      const { objectTypes } = await api.readDataModel(false)
      const made = objectTypes.filter((t) => run.test(t.label_plural))
      for (const type of made) {
        const found = await api.findRecords(type.object_type_id, { limit: 200 })
        for (const row of found.rows) await api.deleteRecord(type.object_type_id, row.id)
        await api.retireObjectType(type.object_type_id)
      }
      return made.map((t) => t.label_plural)
    },
    SOURCE,
  )

// The test account: the class, its objects, and the file.
const first = await open('/notes')
const a = first.page
await a.getByRole('button', { name: 'Manage object types' }).waitFor({ timeout: SETTLE })
log('cleared what earlier runs left here:', JSON.stringify(await clearRuns(a)))
// This run's class: a copy of SOURCE, under names of its own, with its objects.
const made = await inPage(
  a,
  async (api, { source, stamp }) => {
    const { exportClasses } = await import('/src/lib/objects/portability.ts')
    const { objectTypes } = await api.readDataModel(false)
    const from = objectTypes.find((t) => t.label_plural === source)
    if (!from) return { error: `no ${source} here` }
    const [input] = exportClasses([from]).classes
    const declared = await api.declareObjectType({
      ...input,
      name_singular: `${input.name_singular}_${stamp}`,
      name_plural: `${input.name_plural}_${stamp}`,
      label_singular: `${input.label_singular} ${stamp}`,
      label_plural: `${input.label_plural} ${stamp}`,
      node_label: `${input.node_label}${stamp[0].toUpperCase()}${stamp.slice(1)}`,
    })
    const typeId = declared.object_type.object_type_id
    const relations = new Set(from.fields.filter((f) => f.field_type.kind === 'relation').map((f) => f.key))
    const found = await api.findRecords(from.object_type_id, { limit: 200 })
    // Titled for the run, so a search for one finds only this run's.
    const titleKey = from.label_identifier_field || 'name'
    for (const row of found.rows) {
      const values = Object.fromEntries(
        Object.entries(row.values).filter(([key]) => key !== 'id' && !relations.has(key)),
      )
      values[titleKey] = `${values[titleKey] ?? 'Untitled'} ${stamp}`
      await api.createRecord(typeId, values)
    }
    return { plural: declared.object_type.label_plural, objects: found.rows.length }
  },
  { source: SOURCE, stamp: STAMP },
)
log(`this run carries a copy of ${SOURCE}:`, JSON.stringify(made))
const CLASS = made.plural
const before = await model(a)
const carried = before.find((t) => t.plural === CLASS)
check(`the test account has ${CLASS}`, !!carried, made.error ?? before.map((t) => t.plural).join(', '))
if (!carried) await finish(first)
const own = await records(a, carried.id)
check(`${CLASS} has objects to carry`, own.count > 0, JSON.stringify(own).slice(0, 200))
log(`${CLASS}: ${own.count} objects, relations`, JSON.stringify(carried.relations))

// Declared by a client, not this page: the page reads it as anyone would, on load.
await a.reload({ waitUntil: 'domcontentloaded' })
await a.getByRole('button', { name: 'Manage object types' }).waitFor({ timeout: SETTLE })
await objectTypes(a)
await a.getByRole('button', { name: 'Export' }).click()
const chooser = a.getByRole('region', { name: 'Export' })
// The class itself and, beside it, its objects; nothing else.
await chooser.getByRole('listitem').filter({ hasText: CLASS }).first().waitFor({ timeout: SETTLE })
for (const row of await chooser.getByRole('listitem').all()) {
  const [cls, objects] = await row.getByRole('checkbox').all()
  const wanted = (await row.locator('label').first().innerText()).trim() === CLASS
  await cls.setChecked(wanted)
  if (wanted) await objects.setChecked(true)
}
const picked = await chooser.getByRole('listitem').evaluateAll((rows) =>
  rows.map((row) => `${row.innerText.trim().replace(/\s+/g, ' ')}: ${[...row.querySelectorAll('input')].map((i) => i.checked).join('/')}`),
)
log('export chooses:\n  ' + picked.join('\n  '))
const [download] = await Promise.all([
  a.waitForEvent('download'),
  chooser.getByRole('button', { name: 'Download' }).click(),
]).catch(async (error) => {
  await a.screenshot({ path: join(SHOTS, 'two-workspaces-export.png') })
  log('export:\n' + (await chooser.innerText().catch(() => '')))
  throw error
})
const saved = join(SHOTS, `two-workspaces-${STAMP}.json`)
await download.saveAs(saved)
const file = JSON.parse(readFileSync(saved, 'utf8'))
check(
  'the file carries the one class and its objects',
  file.classes.length === 1 &&
    file.classes[0].name_singular === carried.name &&
    (file.objects ?? []).length === own.count,
  `${file.classes.map((c) => c.name_singular)} / ${(file.objects ?? []).length}`,
)
const aRecord = own.rows[0]

// The second person, in a workspace of their own.
const second = await open('/notes', { account: OTHER_ACCOUNT })
const b = second.page
await b.getByRole('button', { name: 'Manage object types' }).waitFor({ timeout: SETTLE })
log('cleared what earlier runs left there:', JSON.stringify(await clearRuns(b)))
// Before runs carried their own class, they imported SOURCE itself there.
const legacy = await inPage(
  b,
  async (api, source) => {
    const old = new RegExp(`^${source}( \\(imported.*\\))?$`)
    const { objectTypes } = await api.readDataModel(false)
    const left = objectTypes.filter((t) => old.test(t.label_plural))
    for (const type of left) {
      const found = await api.findRecords(type.object_type_id, { limit: 200 })
      for (const row of found.rows) await api.deleteRecord(type.object_type_id, row.id)
      await api.retireObjectType(type.object_type_id)
    }
    return left.map((t) => t.label_plural)
  },
  SOURCE,
)
if (legacy.length) log('and what older runs imported there:', JSON.stringify(legacy))
const theirs = await model(b)
check(
  "the second workspace lists none of the first's classes",
  theirs.every((t) => t.tenant !== carried.tenant && t.id !== carried.id),
  theirs.filter((t) => t.tenant === carried.tenant).map((t) => t.id).join(', '),
)
check(
  `the second workspace has no ${CLASS} before the import`,
  !theirs.some((t) => t.name === carried.name),
)
const reach = await inPage(
  b,
  async (api, { typeId, id }) => {
    const read = await api.readRecord(id).catch((e) => ({ error: e.message }))
    const listed = await api
      .findRecords(typeId, { limit: 5 })
      .catch((e) => ({ error: e.message }))
    const changed = await api
      .updateRecord(typeId, id, { name: 'Written from another workspace' })
      .then(() => 'written')
      .catch((e) => ({ error: e.message }))
    return { read: read ?? null, listed, changed }
  },
  { typeId: carried.id, id: aRecord.id },
)
log('reaching the first workspace by id:', JSON.stringify(reach).slice(0, 600))
check("the first workspace's object does not read there", !reach.read || !!reach.read.error)
check(
  "the first workspace's class lists nothing there",
  !!reach.listed.error || reach.listed.count === 0,
)
check("the first workspace's object cannot be changed there", reach.changed !== 'written')
const title = Object.values(aRecord.values).find((v) => typeof v === 'string' && v.includes(STAMP))
const seen = await inPage(
  b,
  async (api, { id, title, classes }) => {
    const { fetchNeighborhood } = await import('/src/lib/objects/graph.ts')
    const hood = await fetchNeighborhood([id], 1).catch((e) => ({ error: e.message }))
    const searched = []
    const counted = []
    for (const type of classes) {
      const all = await api.findRecords(type.id, { limit: 200 })
      counted.push({ plural: type.plural, said: type.records, found: all.count })
      if (title) {
        const hit = await api.findRecords(type.id, { search: title, limit: 5 })
        if (hit.count) searched.push({ plural: type.plural, count: hit.count })
      }
    }
    return { hood, searched, counted }
  },
  { id: aRecord.id, title, classes: theirs },
)
log('graph, search and counts there:', JSON.stringify(seen).slice(0, 800))
check(
  "the graph around the first workspace's object is empty there",
  !!seen.hood.error || (seen.hood.nodes.length === 0 && seen.hood.links.length === 0),
)
check(
  `searching every class there for "${title}" finds nothing`,
  seen.searched.length === 0,
  JSON.stringify(seen.searched),
)
check(
  'every count there is what that person can read',
  seen.counted.every((c) => c.said === c.found),
  JSON.stringify(seen.counted.filter((c) => c.said !== c.found)),
)
const after = await inPage(a, async (api, id) => api.readRecord(id), aRecord.id)
check(
  'and the object is unchanged in its own workspace',
  JSON.stringify(after?.values) === JSON.stringify(aRecord.values),
)

// Import it, new.
await objectTypes(b)
const chooseFile = async () =>
  b.getByLabel('Object type definitions file').setInputFiles(saved)
await chooseFile()
const review = b.getByRole('region', { name: /^Import / })
await review.waitFor()
const reviewText = await review.innerText()
log('import review:\n' + reviewText)
check('the review names the class as new', reviewText.includes(`New ${CLASS}`), reviewText)
await review.getByRole('button', { name: 'Import', exact: true }).click()
const done = review.getByRole('status')
await done.waitFor({ timeout: SETTLE })
log('import report:', await done.innerText())
await review.getByRole('button', { name: 'Done', exact: true }).click()
const imported = (await model(b)).find((t) => t.name === carried.name)
check(`${CLASS} is declared in the second workspace`, imported?.tenant !== carried.tenant && !!imported)
const theirRecords = imported ? await records(b, imported.id) : { count: 0, rows: [] }
check(
  'with its objects, under new ids',
  theirRecords.count === own.count &&
    theirRecords.rows.every((row) => !own.rows.some((o) => o.id === row.id)),
  `${theirRecords.count} of ${own.count}`,
)
const targets = (imported?.relations ?? []).map((r) => r.target)
check(
  'every relation it kept points inside the second workspace',
  targets.every((target) => !target.includes(`:${carried.tenant}:`)),
  targets.join(', '),
)
for (const relation of carried.relations) {
  const kept = imported?.relations.find((r) => r.key === relation.key)
  const tail = (id) => id.split(':').pop()
  const shipped = theirs.some((t) => tail(t.id) === tail(relation.target))
  log(
    `${relation.key}: ${relation.target} ->`,
    kept ? kept.target : `text (${imported?.kinds[relation.key]})`,
    shipped ? '(a class the second workspace has)' : '(a class it lacks)',
  )
  check(
    shipped
      ? `${relation.key} points at the second workspace's own class`
      : `${relation.key} comes in as text, its class being absent`,
    shipped ? !!kept : !kept && imported?.kinds[relation.key] === 'text',
  )
}

// Import it again: a copy beside the first.
await chooseFile()
await review.waitFor()
const again = await review.innerText()
check('the second import says the class is already here', again.includes(`${CLASS} is already here`), again)
await review.getByRole('button', { name: 'Import a copy', exact: true }).click()
await review.getByRole('button', { name: 'Import', exact: true }).click()
await review.getByRole('status').waitFor({ timeout: SETTLE })
await review.getByRole('button', { name: 'Done', exact: true }).click()
const both = (await model(b)).filter((t) => t.plural.startsWith(CLASS))
check(
  'a copy comes in beside it, and the first import is untouched',
  both.length === 2 && both.some((t) => t.anchor === imported?.anchor),
  both.map((t) => t.plural).join(', '),
)
await b.screenshot({ path: join(SHOTS, 'two-workspaces-imported.png') })

// Nothing of the second workspace reaches the first.
const firstNow = await model(a)
check(
  'the first workspace has no imported copy and no class of the second',
  firstNow.every((t) => t.tenant === carried.tenant && !t.plural.includes('(imported)')),
  firstNow.filter((t) => t.tenant !== carried.tenant).map((t) => t.id).join(', '),
)
const back = await inPage(a, async (api, id) => api.readRecord(id), theirRecords.rows[0]?.id)
check("the second workspace's object does not read in the first", !back || !!back.error)
const ownAfter = await records(a, carried.id)
check(`${CLASS} still has its ${own.count} objects in the first`, ownAfter.count === own.count)

// Empty and retire what this run made, in both workspaces.
log('cleared:', JSON.stringify(await clearRuns(b)), JSON.stringify(await clearRuns(a)))

await second.browser.close()
second.problems.forEach((p) => first.problems.push(`(second) ${p}`))
await finish(first)
