// SOURCING: none of its own. What a second agent is given to continue a saved
// construction is assembled from things that already say it: the package's own
// records (`@theorem/sdk`'s `manifest`, `state/construction.json` and
// `definitions.json`, which carry the artifact's objects, its codecs and the
// operations its scenes register), this build's capability records (what the
// libraries an artifact imports actually offer, and their executable examples),
// and theorem-compute's `discover` answer for which execution targets can take
// work (each provider answered on its own, with the reason when it cannot).
// Nothing here is a second description of the SDK or of a provider.
import type { CapabilityRecord } from './contract'
import { INTERFACE_RECORDS } from './records'

/**
 * The budget a continuation request is assembled under: 32 KiB of text. The
 * three records a continuation needs — the SDK, the runtime references and the
 * annotation layer — come to about 27.5 KiB of sections once the SDK documents
 * the whole surface it publishes (the requirement an artifact is investigated
 * by, the run, who has the wheel, the coupling, the adapter contract and the
 * analysis), and the artifact's own body (its objects, its primitives, the
 * obligations) sits on top of that; the budget is set just above the two
 * together, so everything fits. A turn with less room drops the documentation
 * from the end of the declared order and names what it dropped.
 */
export const CONTINUATION_BUDGET = 32 * 1024

/** One operation the continuing agent may call, as the package's discovery keeps it. */
export interface ContinuationPrimitive {
  name: string
  version: string
  /** `presentation`, `construction`, `intervention` or `observation`. */
  effect: string
  summary: string
  /** The definition it acts on, or the construction's own target. */
  target: string
}

/** A target that could take work, or why it could not. */
export interface Providers {
  available: Array<{ target: string; via: string; cost?: string }>
  unavailable: Array<{
    target: string
    reason: string
    recovery?: string
    /** What is ready instead, as discovery itself named it. */
    alternatives: Array<string>
  }>
}

/** One worked example from a selected record: the request, as it is written. */
export interface ContinuationExample {
  record: string
  title: string
  operation: string
  arguments: unknown
}

/** A capability record's sections, as the request carries them. */
export interface ContinuationDoc {
  id: string
  title: string
  sections: Array<{ id: string; title: string; body: string }>
}

/** What an extension must keep true for the artifact to reopen and run later. */
export interface ContinuationObligation {
  id: 'codec' | 'runtime' | 'operation' | 'revision'
  statement: string
  /** The concrete names in this artifact the obligation is about. */
  of: Array<string>
}

/** Everything one continuation turn is given, and what did not fit. */
export interface ContinuationContext {
  artifact: {
    id: string
    title: string
    /** The construction revision the package was saved at. */
    revision: string
    entry: string
  }
  objects: Array<{
    id: string
    definition: string
    version: string
    revision: string
  }>
  primitives: Array<ContinuationPrimitive>
  providers: Providers
  examples: Array<ContinuationExample>
  docs: Array<ContinuationDoc>
  obligations: Array<ContinuationObligation>
  budget: { bytes: number; limit: number; dropped: Array<string> }
}

/** The package records a continuation reads: its manifest, its scene and its definitions. */
export interface ContinuationGiven {
  /** `theorem-package.json`. */
  manifest: {
    artifact: { id: string; title: string }
    entry: { module: string }
    dependencies?: { runtimes?: Record<string, string> }
  }
  /** `state/construction.json`. */
  state: {
    construction: {
      revision: string
      objects: Array<{
        id: string
        definition: { id: string; version: string }
        revision: string
      }>
    }
  }
  /** `definitions.json`. */
  definitions: {
    operations: Array<{
      name: string
      version: string
      effect: string
      summary: string
      target: string
    }>
    definitions: Array<{
      id: string
      version: string
      state: { schema: string; codec: { name: string; version: string } }
    }>
  }
  /** The compute discovery answer a host has for this page, if it asked. */
  discovered?: unknown
  /** The documentation to select from; this build's records by default. */
  records?: ReadonlyArray<CapabilityRecord>
  /** Over the declared budget; a test asks for a smaller one. */
  limit?: number
}

const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/**
 * Which execution targets can take work, read from theorem-compute's own
 * `discover` answer (`targets`, each answered on its own). A provider that is
 * not ready keeps the reason and recovery discovery gave; nothing is inferred
 * from a missing field, and an answer with no targets reads as no targets.
 */
export function providersOf(discovered: unknown): Providers {
  const targets = record(discovered)?.targets
  const providers: Providers = { available: [], unavailable: [] }
  if (!Array.isArray(targets)) return providers
  for (const entry of targets) {
    const target = record(entry)
    if (!target || !text(target.target)) continue
    const via = text(target.via) ? target.via : 'unspecified'
    if (target.state === 'ready' || target.ready === true) {
      providers.available.push({
        target: target.target,
        via,
        ...(text(target.cost) && { cost: target.cost }),
      })
      continue
    }
    const unavailable = record(target.unavailable)
    providers.unavailable.push({
      target: target.target,
      reason: text(unavailable?.reason)
        ? unavailable.reason
        : text(target.state)
          ? `${target.state}`
          : 'not ready',
      ...(text(unavailable?.recovery) && { recovery: unavailable.recovery }),
      alternatives: Array.isArray(target.alternatives)
        ? target.alternatives.filter(text)
        : [],
    })
  }
  return providers
}

/** The documentation a continuation needs, in the order it is selected: the
 * authoring layer, the references it names, the annotation layer, then the
 * libraries the package itself declares. */
function selectionOrder(given: ContinuationGiven): Array<string> {
  const order = [
    'library:@theorem/sdk',
    'library:@theorem/runtime',
    'library:@theorem/annotate',
  ]
  for (const library of Object.keys(
    given.manifest.dependencies?.runtimes ?? {},
  )) {
    const id = `library:${library}`
    if (!order.includes(id)) order.push(id)
  }
  return order
}

const escape = (value: string) => value.replaceAll('`', '\\`')

/** What a section contributes to the request, as the text it becomes. */
const sectionText = (
  doc: ContinuationDoc,
  section: ContinuationDoc['sections'][number],
) => `### ${doc.title} — ${section.title}\n\n${section.body}\n\n`

const bytes = (value: string) => new TextEncoder().encode(value).length

/**
 * What a second agent is given to continue this package: its primitives, which
 * targets can run work, the documentation and examples a continuation needs,
 * and the obligations that keep the result reopenable — assembled in one
 * declared order, inside one budget, with everything left out named.
 */
export function continuationContext(
  given: ContinuationGiven,
): ContinuationContext {
  const limit = given.limit ?? CONTINUATION_BUDGET
  const records = given.records ?? INTERFACE_RECORDS
  const byId = new Map(records.map((each) => [each.id, each]))
  const dropped: Array<string> = []
  const docs: Array<ContinuationDoc> = []
  /** The worked examples of the records that were selected: part of the same request. */
  const examplesOf = (): Array<ContinuationExample> =>
    docs.flatMap((doc) =>
      (byId.get(doc.id)?.examples ?? []).map((example) => ({
        record: doc.id,
        title: example.title,
        operation: example.operation,
        arguments: example.arguments,
      })),
    )

  const context = (): ContinuationContext => ({
    artifact: {
      id: given.manifest.artifact.id,
      title: given.manifest.artifact.title,
      revision: given.state.construction.revision,
      entry: given.manifest.entry.module,
    },
    objects: given.state.construction.objects.map((object) => ({
      id: object.id,
      definition: object.definition.id,
      version: object.definition.version,
      revision: object.revision,
    })),
    primitives: given.definitions.operations.map((operation) => ({
      name: operation.name,
      version: operation.version,
      effect: operation.effect,
      summary: operation.summary,
      target: operation.target,
    })),
    providers: providersOf(given.discovered),
    examples: examplesOf(),
    docs,
    obligations: obligationsOf(given),
    budget: { bytes: 0, limit, dropped },
  })

  // Sections are taken in the declared order while the whole request — this
  // text, with what has been left out named in it — still fits the budget. A
  // record that contributes nothing is named by its id; one that contributes
  // some of its sections has each missing section named.
  const fits = () => bytes(continuationText(context())) <= limit
  for (const id of selectionOrder(given)) {
    const source = byId.get(id)
    if (!source) {
      dropped.push(id)
      continue
    }
    const missing: Array<string> = []
    const doc: ContinuationDoc = { id, title: source.title, sections: [] }
    for (const section of source.sections ?? []) {
      doc.sections.push({
        id: section.id,
        title: section.title,
        body: section.body,
      })
      const listed = docs.includes(doc)
      if (!listed) docs.push(doc)
      if (!fits()) {
        doc.sections.pop()
        if (!listed) docs.pop()
        missing.push(`${id}#${section.id}`)
      }
    }
    if (doc.sections.length === 0) dropped.push(id)
    else dropped.push(...missing)
  }
  // What was left out is named in the text, which is itself part of the
  // budget: the last sections taken go if naming what is missing no longer fits.
  while (bytes(continuationText(context())) > limit) {
    const last = docs.at(-1)
    const section = last?.sections.at(-1)
    if (!last || !section) break
    last.sections.pop()
    if (last.sections.length === 0) docs.pop()
    dropped.push(`${last.id}#${section.id}`)
  }

  const finished = context()
  finished.budget.bytes = bytes(continuationText(finished))
  return finished
}

/**
 * What every extension must keep true for the artifact to reopen: the codec
 * that reads each object's state, the runtimes the package declares, the one
 * path an operation is added through, and the revision an edit is made at.
 */
function obligationsOf(
  given: ContinuationGiven,
): Array<ContinuationObligation> {
  const codecs = given.definitions.definitions.map(
    (definition) =>
      `${definition.state.codec.name}@${definition.state.codec.version}`,
  )
  const runtimes = Object.entries(given.manifest.dependencies?.runtimes ?? {})
    .map(([library, version]) => `${library}@${version}`)
    .sort()
  return [
    {
      id: 'codec',
      statement:
        'every object state is written and read by the codec its definition names: `codec.name@version`, with a declared migration when the version changes',
      of: [...new Set(codecs)],
    },
    {
      id: 'runtime',
      statement:
        'the artifact runs on the runtimes this package names, at the versions it pins',
      of: runtimes,
    },
    {
      id: 'operation',
      statement:
        "an operation an extension adds is registered on the artifact's own `Operations` and named in the definition's `operations`, so discovery and the one validated path find it",
      of: given.definitions.definitions.map(
        (definition) => `${definition.id}@${definition.version}`,
      ),
    },
    {
      id: 'revision',
      statement:
        'state changes only through `dispatch` at the revision the caller read (`expectedRevision`), so the construction log and every result reference stay coherent',
      of: [given.state.construction.revision],
    },
  ]
}

/**
 * The request itself: the text one continuation turn carries. It is the same
 * content as the context — the artifact, what it is made of, the operations it
 * offers, which targets can run work, the selected documentation and examples,
 * and the obligations — written to be read by an agent, with nothing in it that
 * the context does not name.
 */
export function continuationText(context: ContinuationContext): string {
  const lines: Array<string> = []
  lines.push(`# Continuing ${context.artifact.title} (${context.artifact.id})`)
  lines.push('')
  lines.push(
    `The artifact was saved at construction revision \`${context.artifact.revision}\`; its entry module is \`${escape(context.artifact.entry)}\`.`,
  )
  lines.push('', '## What it is made of', '')
  for (const object of context.objects)
    lines.push(
      `- \`${object.id}\` is ${object.definition}@${object.version} at revision ${object.revision}`,
    )
  if (context.objects.length === 0)
    lines.push('- nothing: the scene was saved empty')
  lines.push('', '## What it offers', '')
  for (const primitive of context.primitives)
    lines.push(
      `- ${primitive.name}@${primitive.version} (${primitive.effect}, on ${primitive.target}): ${primitive.summary}`,
    )
  if (context.primitives.length === 0)
    lines.push('- no semantic operation is registered in this package')
  lines.push('', '## Where work can run', '')
  for (const provider of context.providers.available)
    lines.push(
      `- ${provider.target}${provider.cost ? ` (${provider.cost})` : ''}: ${provider.via}`,
    )
  for (const provider of context.providers.unavailable)
    lines.push(
      `- ${provider.target}: unavailable — ${provider.reason}${provider.recovery ? ` (${provider.recovery})` : ''}${provider.alternatives.length > 0 ? `; ready instead: ${provider.alternatives.join(', ')}` : ''}`,
    )
  if (
    context.providers.available.length === 0 &&
    context.providers.unavailable.length === 0
  )
    lines.push('- nothing was discovered: no execution target was asked about')
  lines.push('', '## What you must keep true', '')
  for (const obligation of context.obligations)
    lines.push(
      `- ${obligation.statement}${obligation.of.length > 0 ? ` (${obligation.of.join(', ')})` : ''}`,
    )
  for (const doc of context.docs)
    for (const section of doc.sections)
      lines.push('', sectionText(doc, section).trimEnd())
  const examples = context.examples.filter((example) =>
    context.docs.some((doc) => doc.id === example.record),
  )
  if (examples.length > 0) {
    lines.push('', '## Worked examples', '')
    for (const example of examples)
      lines.push(
        `- ${example.title} (${example.record}): \`${example.operation}\` with ${JSON.stringify(example.arguments)}`,
      )
  }
  if (context.budget.dropped.length > 0) {
    lines.push('', '## Not included', '')
    for (const dropped of context.budget.dropped)
      lines.push(`- ${dropped}: did not fit this turn's documentation budget`)
  }
  lines.push('')
  return lines.join('\n')
}
