// The second-agent continuation (AC-23, TR-23), as one run: agent A authors a
// reference construction through `@theorem/sdk` and saves it as a
// `theorem.artifact-package/1`; then only the package's bytes and this build's
// public documentation are given to agent B, which extends the same structure
// through the same public API. What each agent was given, the capabilities the
// request names, which providers are unavailable, the code each wrote and the
// operations that resulted are written to
// docs/plans/evidence/immersive-1.0/immersive-continuation.json so the run can
// be inspected rather than believed.
//
// Both agents are scripted here (this is not a model call — see `caveats` in the
// receipt): what is proven is the DISCOVERY AND REQUEST ASSEMBLY and the
// public-API extension path, which is what a model would consume. The comparison
// against free-form authoring is measured as information: the same extension is
// checked against what the continuation request states and against what the
// package alone states, and the facts neither carries are named.
//
//   bun scripts/e2e/immersive-continuation.mjs [--keep]
//
// `--keep` leaves the temporary work directories in place for inspection.
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { writeDirectory } from '../../src/lib/blocks/sdk/package/directory.ts'
import { importPackage } from '../../src/lib/blocks/sdk/package/read.ts'
import { openPackage } from '../../src/lib/blocks/sdk/package/open.ts'
import { exportPackage } from '../../src/lib/blocks/sdk/package/write.ts'
import {
  constructionRun,
  snapshotOf,
} from '../../src/lib/blocks/sdk/durable.ts'
import { digestBytes } from '../../src/lib/blocks/artifact-runtime/digest.ts'
import { massMove } from '../../src/lib/blocks/sdk/mass.ts'
import { defineConstructionOperations } from '../../src/lib/blocks/sdk/construction-ops.ts'
import {
  CONTINUATION_BUDGET,
  continuationContext,
  continuationText,
} from '../../src/lib/artifacts/capabilities/continuation.ts'

const ROOT = join(import.meta.dir, '..', '..')
const EVIDENCE = join(ROOT, 'docs/plans/evidence/immersive-1.0')
const ARTIFACT = {
  id: 'reference-overdamped',
  title: 'Why an overdamped step never overshoots',
}
const keep = process.argv.includes('--keep')

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

// ── the two agents' own code ────────────────────────────────────────────────
// What agent A wrote from the SDK's documentation: build the scene, place the
// two masses, and leave the construction at a revision with history.

const AGENT_A = `
import {
  Construction,
  MASS_DEFINITION,
  MASS_MOVE,
  defineConstructionOperations,
  massMove,
} from '@theorem/sdk'

/** The reference construction: two masses, one of them moved. */
export async function build() {
  const source = {
    kind: 'document',
    documentId: 'reference-overdamped',
    position: '1',
    contentDigest: 'sha256:reference-overdamped',
  }
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  defineConstructionOperations(construction)
  const definition = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
  const receipts = []
  for (const [id, at] of [
    ['mass/a', { x: -2, y: 0 }],
    ['mass/b', { x: 2, y: 0 }],
  ]) {
    receipts.push(
      await construction.dispatch('construction.create', {
        target: { id, definition },
        args: at,
        entry: 'agent',
      }),
    )
  }
  receipts.push(
    await construction.dispatch(MASS_MOVE, {
      target: { id: 'mass/a', definition },
      args: { x: 1, y: 1 },
      entry: 'agent',
    }),
  )
  return { construction, definitions: [MASS_DEFINITION], receipts }
}
`

// What agent B wrote from the continuation request and the public SDK docs:
// one more mass, placed, and the scene read back through the SDK's own
// `subject`, so nothing of agent A's memory is needed.

const AGENT_B = `
import { MASS_DEFINITION, MASS_MOVE } from '@theorem/sdk'

/** Extends the opened scene: adds a third mass and places it. */
export async function extend(construction) {
  const definition = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
  const receipts = []
  receipts.push(
    await construction.dispatch('construction.create', {
      target: { id: 'mass/c', definition },
      args: { x: 0, y: 3 },
      entry: 'agent',
    }),
  )
  receipts.push(
    await construction.dispatch(MASS_MOVE, {
      target: { id: 'mass/c', definition },
      args: { x: 2, y: 3 },
      entry: 'agent',
    }),
  )
  return {
    receipts,
    // What the extension says it made, read through the SDK's own subject.
    subjects: ['mass/a', 'mass/b', 'mass/c'].map((id) => construction.subject(id)),
  }
}
`

/** The facts the extension relies on, and a phrase that states each of them. */
const FACTS = [
  {
    id: 'operation',
    statement: 'which operations the scene offers, and what each acts on',
    inRequest: 'construction.create',
    inPackage: '"construction.create"',
  },
  {
    id: 'effects',
    statement: 'what a construction effect means for persistence and undo',
    inRequest: '`construction` changes the scene',
    inPackage: null,
  },
  {
    id: 'revision',
    statement: 'state changes through dispatch at the revision the caller read',
    inRequest: 'state changes only through `dispatch`',
    inPackage: null,
  },
  {
    id: 'codec',
    statement: 'each object state is read and written by its definition codec',
    inRequest: 'every object state is written and read by the codec',
    inPackage: '"codec":{"name"',
  },
  {
    id: 'runtimes',
    statement: 'the runtimes the artifact runs on',
    inRequest: 'the artifact runs on the runtimes this package names',
    inPackage: '"@theorem/sdk":"1"',
  },
  {
    id: 'objects',
    statement: 'which objects the scene holds, by identity and revision',
    inRequest: '`mass/a` is theorem.example/mass',
    inPackage: '"id":"mass/a"',
  },
  {
    id: 'entry',
    statement: 'the module the artifact begins at',
    inRequest: 'its entry module is',
    inPackage: '"module":"source/scene.ts"',
  },
  {
    id: 'create',
    statement: 'how to add an object of a definition',
    inRequest: 'A create assigns an identity',
    inPackage: '"theorem.example/mass"',
  },
]

/** Where a work directory can live: inside the project, so `@theorem/sdk` stays
 * the import the authored code uses. */
async function workspace() {
  const dir = await mkdtemp(
    join(ROOT, 'node_modules', '.cache', 'continuation-'),
  )
  return dir
}

const dir = await workspace()
const packageDir = join(dir, 'package')
const authored = join(dir, 'agents')
await mkdir(authored, { recursive: true })

// ── agent A: author the reference construction and save it ──────────────────
const authoredA = join(authored, 'agent-a.ts')
await writeFile(authoredA, AGENT_A)
const a = await import(authoredA)
const built = await a.build()
check(
  'agent A builds the reference construction through the public API',
  built.receipts.every((receipt) => receipt.outcome === 'accepted') &&
    built.construction.revision === '3',
  `${built.receipts.length} operations, revision ${built.construction.revision}`,
)

const run = constructionRun({ artifact: ARTIFACT.id })
const snapshot = snapshotOf(built.construction, ARTIFACT.id)
const stateText = JSON.stringify(snapshot)
const observation = {
  ref: {
    schema: 'theorem.artifact-runtime/1',
    runId: run.id,
    index: '0',
    domain: 'x-construction',
    time: snapshot.revision,
    stateDigest: await digestBytes(new TextEncoder().encode(stateText)),
  },
  state: stateText,
}
const files = await exportPackage({
  artifact: ARTIFACT,
  source: {
    kind: 'document',
    documentId: ARTIFACT.id,
    position: '1',
    contentDigest: 'sha256:reference-overdamped',
  },
  sourceIncluded: 'bytes',
  modules: [
    {
      path: 'source/scene.ts',
      text: AGENT_A,
      provides: ['theorem.example/mass'],
    },
  ],
  construction: built.construction,
  definitions: built.definitions,
  entry: { module: 'source/scene.ts' },
  runs: [{ run, observations: [observation] }],
  dependencies: {
    runtimes: { '@theorem/sdk': '1', '@theorem/runtime': '1' },
    engines: [{ kind: run.engine.kind, version: run.engine.version }],
    environment: [],
  },
  continuation:
    'Open with `openPackage` and the definitions the package declares, then extend through `construction.dispatch`. The runtimes the manifest names are the ones the modules import.',
})
await writeDirectory(files, packageDir)
check(
  'the saved artifact is a package on disk',
  [...files.keys()].includes('theorem-package.json'),
  `${files.size} files, ${(await readdir(packageDir)).length} entries`,
)

// ── everything agent B is given: the package's bytes, and the request ──────
/** The package's files, read from the directory it was written to. */
async function readPackage(dir, at = '') {
  const read = new Map()
  for (const entry of await readdir(join(dir, at), { withFileTypes: true })) {
    const path = at ? `${at}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      for (const [name, bytes] of await readPackage(dir, path))
        read.set(name, bytes)
      continue
    }
    read.set(path, new Uint8Array(await readFile(join(dir, path))))
  }
  return read
}

const packageFiles = await readPackage(packageDir)
const imported = await importPackage(packageFiles)
check(
  'the package imports by its own rules, nothing else consulted',
  imported.status === 'imported',
  imported.status === 'imported'
    ? imported.package.manifest.schema
    : imported.reason?.message,
)
if (imported.status !== 'imported') {
  console.error(imported)
  process.exit(1)
}

const textFile = (path) => {
  const bytes = packageFiles.get(path)
  return bytes ? new TextDecoder().decode(bytes) : ''
}
const definitionsFile = JSON.parse(textFile('definitions.json'))
const stateFile = JSON.parse(textFile('state/construction.json'))

// What the page could execute on, as theorem-compute's `discover` answers it for
// a host with no local Python and a bound sprite: recorded, not invented here.
const discovered = {
  targets: [
    {
      target: 'local',
      state: 'unavailable',
      ready: false,
      via: "this host's own Theorem Python",
      cost: 'free',
      unavailable: {
        reason: 'this host has no Theorem Python',
        recovery: 'Install uv, or set THEOREM_UV',
      },
      alternatives: ['sprite'],
    },
    {
      target: 'sprite',
      state: 'ready',
      ready: true,
      via: "the tenant's own Fly Sprite",
      cost: 'included',
    },
  ],
}

const request = continuationContext({
  manifest: imported.package.manifest,
  state: stateFile,
  definitions: definitionsFile,
  discovered,
})
const requestText = continuationText(request)
check(
  'the request is assembled inside the declared budget',
  request.budget.bytes === new TextEncoder().encode(requestText).length &&
    request.budget.bytes <= CONTINUATION_BUDGET,
  `${request.budget.bytes} of ${CONTINUATION_BUDGET} bytes, dropped ${request.budget.dropped.length}`,
)
check(
  'the primitives reached the request from the package itself',
  request.primitives.some((primitive) => primitive.name === 'mass.move') &&
    // The construction's acts are the SDK's, and the documentation names them
    // where the request also carries them.
    requestText.includes('construction.create'),
  request.primitives.map((primitive) => primitive.name).join(', '),
)
check(
  'the unavailable provider is named, with what is ready instead',
  requestText.includes('this host has no Theorem Python') &&
    requestText.includes('ready instead: sprite'),
  request.providers.unavailable.map((provider) => provider.target).join(', '),
)

// ── agent B: extend the opened scene through the public API ──────────────────
const authoredB = join(authored, 'agent-b.ts')
await writeFile(authoredB, AGENT_B)

/** Every specifier and symbol an authored module imports, and whether it is
 * the public SDK entry. */
async function publicApiOnly(path) {
  const text = await readFile(path, 'utf8')
  const imports = [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g)]
  const sdk = await import('@theorem/sdk')
  const problems = []
  for (const [, names, specifier] of imports) {
    if (specifier !== '@theorem/sdk') {
      problems.push(`imports ${specifier}`)
      continue
    }
    for (const name of names.split(',').map((each) => each.trim()))
      if (name && !(name in sdk))
        problems.push(`${name} is not exported by @theorem/sdk`)
  }
  return problems
}

const problemsA = await publicApiOnly(authoredA)
const problemsB = await publicApiOnly(authoredB)
check(
  'both agents reach only the public SDK surface, never a fixture hook',
  problemsA.length === 0 && problemsB.length === 0,
  [...problemsA, ...problemsB].join(', ') || 'no import outside @theorem/sdk',
)

const opened = await openPackage(imported.package, {
  definitions: built.definitions,
  source: built.construction.source,
  // The package names operations; the codec and the operation code are the
  // reader's, which is what a continuation supplies.
  register: (construction) => {
    construction.define(massMove)
    defineConstructionOperations(construction)
  },
})

check(
  'the package opens into the scene it was saved as',
  opened.status === 'opened' &&
    opened.construction
      .objects()
      .map((object) => object.id)
      .join(',') === 'mass/a,mass/b',
  opened.status === 'opened'
    ? `revision ${opened.construction.revision}`
    : opened.reason?.message,
)
if (opened.status !== 'opened') process.exit(1)

const b = await import(authoredB)
const extended = await b.extend(opened.construction)
const accepted = extended.receipts.filter(
  (receipt) => receipt.outcome === 'accepted',
)
check(
  'the second agent extends the structure it never saw made',
  accepted.length === extended.receipts.length &&
    opened.construction.objects().length === 3,
  `${accepted.length}/${extended.receipts.length} operations, objects ${opened.construction
    .objects()
    .map((object) => object.id)
    .join(',')}`,
)
check(
  'the result is readable through the SDK, by identity and revision',
  extended.subjects.every(
    (subject) =>
      subject?.kind === 'object' &&
      subject.object.state?.codec?.name === 'theorem.example/mass',
  ),
  extended.subjects
    .map((subject) =>
      subject?.kind === 'object'
        ? `${subject.object.id}@${subject.object.revision}`
        : 'none',
    )
    .join(', '),
)

// The extended scene saves again: an extension that cannot be kept is not one.
const after = snapshotOf(opened.construction, ARTIFACT.id)
const afterText = JSON.stringify(after)
check(
  'what it made saves under the same codecs',
  after.objects.length === 3 &&
    after.objects.every(
      (object) => object.state.codec.name === 'theorem.example/mass',
    ),
  after.objects.map((object) => object.id).join(', '),
)

// ── the comparison: what the request states that the package alone does not ──
const packageText = [...packageFiles.entries()]
  .filter(([path]) => /\.(json|md)$/.test(path))
  .map(([, bytes]) => new TextDecoder().decode(bytes))
  .join('\n')

const covered = FACTS.map((fact) => ({
  id: fact.id,
  statement: fact.statement,
  inRequest: Boolean(fact.inRequest && requestText.includes(fact.inRequest)),
  inPackage: Boolean(fact.inPackage && packageText.includes(fact.inPackage)),
}))
const onlyPackage = covered.filter((fact) => fact.inPackage && !fact.inRequest)
const onlyRequest = covered.filter((fact) => fact.inRequest && !fact.inPackage)
const neither = covered.filter((fact) => !fact.inPackage && !fact.inRequest)
check(
  'the request states every fact the extension relies on',
  onlyPackage.length === 0 && neither.length === 0,
  `request adds ${onlyRequest.map((fact) => fact.id).join(', ') || 'nothing'}; package alone lacks ${covered
    .filter((fact) => !fact.inPackage)
    .map((fact) => fact.id)
    .join(', ')}`,
)

// ── the receipt ─────────────────────────────────────────────────────────────
await mkdir(EVIDENCE, { recursive: true })
const receipt = {
  at: new Date().toISOString(),
  artifact: ARTIFACT,
  request: {
    // The assembled context is what a turn would carry, and the text itself is
    // written beside this record as Markdown: the request, as it is read. The
    // bodies are not repeated here.
    context: {
      ...request,
      docs: request.docs.map((doc) => ({
        id: doc.id,
        title: doc.title,
        sections: doc.sections.map((section) => ({
          id: section.id,
          title: section.title,
        })),
      })),
    },
    text: {
      file: 'immersive-continuation-request.md',
      bytes: request.budget.bytes,
      digest: await digestBytes(new TextEncoder().encode(requestText)),
      sections: request.docs.flatMap((doc) =>
        doc.sections.map((section) => `${doc.id}#${section.id}`),
      ),
    },
  },
  providers: request.providers,
  documentation: request.docs.map((doc) => ({
    id: doc.id,
    sections: doc.sections.map((section) => section.id),
  })),
  authored: {
    a: { source: AGENT_A, operations: built.receipts.map(brief) },
    b: { source: AGENT_B, operations: extended.receipts.map(brief) },
  },
  comparison: {
    facts: covered,
    statedByRequestOnly: onlyRequest.map((fact) => fact.id),
    statedByPackageOnly: onlyPackage.map((fact) => fact.id),
    statedByNeither: neither.map((fact) => fact.id),
  },
  caveats: [
    'Both agents are scripted here: no model was called. What is proven is the discovery and request assembly and the public-API extension path, not a model behaviour.',
    'The comparison is informational coverage of one extension, not a measured improvement over free-form authoring.',
    'The provider availability is a recorded theorem-compute `discover` answer for a host with no local Python and a bound sprite; no compute target ran.',
  ],
  checks,
}
await writeFile(
  join(EVIDENCE, 'immersive-continuation.json'),
  JSON.stringify(receipt, null, 2),
)
// The request itself, as Markdown: what the continuing agent is handed.
await writeFile(
  join(EVIDENCE, 'immersive-continuation-request.md'),
  requestText,
)
console.log(
  `wrote ${relative(ROOT, join(EVIDENCE, 'immersive-continuation.json'))} and its request`,
)

if (!keep) await rm(dir, { recursive: true, force: true })
else console.log(`kept ${relative(ROOT, dir)}`)

/** A receipt as the record keeps it: what was asked and how it ended. */
function brief(receipt) {
  return {
    operation: receipt.operation?.name,
    target: receipt.target?.id,
    outcome: receipt.outcome,
    revision: receipt.revision,
    ...(receipt.refusal && { refusal: receipt.refusal.code }),
  }
}

const failed = checks.filter((each) => !each.ok)
if (failed.length > 0) {
  console.error(`${failed.length} check(s) failed`)
  process.exit(1)
}
console.log(`${checks.length}/${checks.length} checks passed`)
