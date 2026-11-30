// SOURCING: none: Simulation Studio spec section 14 and SIM-027, section 15 and SIM-029. A portable
// experiment bundle rides beside existing theorem.artifact-runtime/1 records (RunRef, ResultRef)
// and the experiment manifest; this file adds only validation of the bundle and a comparison
// read-model, not a store. Import refuses anything credential-shaped or machine-specific rather
// than quietly removing it, and a missing artifact stays missing.
import { digestBytes, isDigest } from '../../blocks/artifact-runtime'
import type { Digest, RunRef } from '../../blocks/artifact-runtime'
import { validateManifest } from './manifest'
import type { ExperimentManifest } from './manifest'

export const BUNDLE_SCHEMA = 'theorem.studio.experiment-bundle/1'

export interface BundleArtifact {
  id: string
  content: Digest
  bytes: string
  mediaType: string
  /** Base64 bytes, present only in a self-contained bundle. */
  data?: string
  /** The artifact is not held; it is shown as missing and never regenerated. */
  missing?: boolean
}

export interface ExperimentBundle {
  schema: typeof BUNDLE_SCHEMA
  selfContained: boolean
  definitions: Array<{ id: string; revision: string; content: Digest }>
  sources: Array<{ id: string; ref: string; digest?: Digest }>
  artifacts: Array<BundleArtifact>
  manifests: Array<ExperimentManifest>
  runs: Array<RunRef>
  provenance: Array<{ artifact: string; run: string }>
  /** What the importer must supply: credentials and paths become requirements, never values. */
  requirements: Array<{ capability: string; kind: 'credential' | 'path' }>
}

const SECRET_KEY =
  /token|secret|password|passwd|credential|api[-_]?key|authorization|private[-_]?key|cookie/i
const SECRET_VALUE: ReadonlyArray<[string, RegExp]> = [
  [
    'a bearer or basic credential',
    /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/i,
  ],
  ['an API key', /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  [
    'a JSON web token',
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/,
  ],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a URL with a password', /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
  [
    'a machine-specific path',
    /(?:^|[\s"'=])(?:\/(?:home|Users|root)\/|[A-Za-z]:\\Users\\)/,
  ],
]

/** Where credential material or a machine path appears, as paths into the value. Base64 artifact bytes are content, not scanned as text. */
export function credentialFindings(value: unknown, path = ''): Array<string> {
  if (typeof value === 'string')
    return SECRET_VALUE.filter(([, re]) => re.test(value)).map(
      ([what]) => `${path || 'value'} holds ${what}`,
    )
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, item]) => {
    const here = path ? `${path}.${key}` : key
    if (key === 'data' && /^artifacts\.\d+$/.test(path)) return []
    const named =
      SECRET_KEY.test(key) && item !== undefined && item !== null && item !== ''
        ? [`${here} is a credential field`]
        : []
    return [...named, ...credentialFindings(item, here)]
  })
}

export type BundleReading =
  | { ok: true; bundle: ExperimentBundle; missing: Array<string> }
  | { ok: false; problems: Array<string> }

const decode = (text: string): Uint8Array | undefined => {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  } catch {
    return undefined
  }
}

/** Validates a bundle before it is offered for execution. Nothing is repaired. */
/* Imported JSON is checked field by field despite the types it is read as. */
export async function validateBundle(value: unknown): Promise<BundleReading> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, problems: ['the bundle is not an object'] }
  const b = value as Partial<ExperimentBundle>
  const problems: Array<string> = []
  if (b.schema !== BUNDLE_SCHEMA)
    problems.push('schema is not an experiment bundle')
  for (const key of [
    'definitions',
    'sources',
    'artifacts',
    'manifests',
    'runs',
    'provenance',
    'requirements',
  ] as const)
    if (!Array.isArray(b[key])) problems.push(`${key} is missing`)
  problems.push(...credentialFindings(value))
  if (problems.length > 0) return { ok: false, problems }

  const bundle = b as ExperimentBundle
  for (const d of bundle.definitions)
    if (!d.id || !isDigest(d.content))
      problems.push(`definition ${d.id} has no content digest`)
  const missing: Array<string> = []
  for (const a of bundle.artifacts) {
    if (!isDigest(a.content)) {
      problems.push(`artifact ${a.id} has no content digest`)
      continue
    }
    if (a.missing) {
      missing.push(a.id)
      if (bundle.selfContained)
        problems.push(
          `artifact ${a.id} is missing from a self-contained bundle`,
        )
      continue
    }
    if (bundle.selfContained) {
      const bytes = a.data === undefined ? undefined : decode(a.data)
      if (!bytes)
        problems.push(
          `artifact ${a.id} has no bytes in a self-contained bundle`,
        )
      else if (
        (await digestBytes(bytes)) !== a.content ||
        String(bytes.length) !== a.bytes
      )
        problems.push(`artifact ${a.id} bytes are not the content it names`)
    }
  }
  const runIds = new Set(bundle.runs.map((r) => r.id))
  for (const m of bundle.manifests) {
    const run = bundle.runs.find((r) => r.id === m.runId)
    const read = validateManifest(m, run)
    if (!read.ok)
      problems.push(...read.problems.map((p) => `manifest ${m.runId}: ${p}`))
    if (!runIds.has(m.runId))
      problems.push(`manifest ${m.runId} names a run the bundle does not hold`)
  }
  const artifactIds = new Set(bundle.artifacts.map((a) => a.id))
  for (const p of bundle.provenance) {
    if (!artifactIds.has(p.artifact))
      problems.push(
        `provenance names artifact ${p.artifact}, which is not in the bundle`,
      )
    if (!runIds.has(p.run))
      problems.push(`provenance names run ${p.run}, which is not in the bundle`)
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, bundle, missing }
}

// ---------------------------------------------------------------------------------------------
// SIM-029: run comparison

export type RunStatus = 'completed' | 'failed' | 'partial' | 'cancelled'

export interface RunMetric {
  value: number
  unit: string
  samples: number
}

export interface RunSummary {
  runId: string
  status: RunStatus
  metrics: Record<string, RunMetric | undefined>
  /** The raw results, by result id, kept through export. */
  results: Array<Digest>
}

export type InclusionRule = 'completed-only' | 'include-partial'

const RULE_TEXT: Record<InclusionRule, string> = {
  'completed-only':
    'Aggregates include completed runs only; failed, partial and cancelled runs are excluded.',
  'include-partial':
    'Aggregates include completed and partial runs; failed and cancelled runs are excluded.',
}

const INCLUDED: Record<InclusionRule, ReadonlyArray<RunStatus>> = {
  'completed-only': ['completed'],
  'include-partial': ['completed', 'partial'],
}

export type Cell =
  | { state: 'value'; value: number; unit: string; samples: number }
  | { state: 'missing'; reason: string }

export interface ComparisonRow {
  runId: string
  status: RunStatus
  included: boolean
  excludedBecause?: string
  cells: Record<string, Cell>
  results: Array<Digest>
}

export type Aggregate =
  | {
      state: 'value'
      mean: number
      unit: string
      samples: number
      runs: Array<string>
    }
  | { state: 'none'; reason: string }

export interface Comparison {
  schema: 'theorem.studio.run-comparison/1'
  rule: { id: InclusionRule; text: string }
  metrics: Array<string>
  rows: Array<ComparisonRow>
  /** Weighted by samples over included runs only. */
  aggregates: Record<string, Aggregate>
  excluded: Array<string>
}

export function compareRuns(
  runs: ReadonlyArray<RunSummary>,
  metrics: ReadonlyArray<string>,
  rule: InclusionRule,
): Comparison {
  const rows: Array<ComparisonRow> = runs.map((run) => {
    const included = INCLUDED[rule].includes(run.status)
    const cells: Record<string, Cell> = {}
    for (const name of metrics) {
      const m = run.metrics[name]
      cells[name] = m
        ? { state: 'value', value: m.value, unit: m.unit, samples: m.samples }
        : { state: 'missing', reason: `${run.status} run reported no ${name}` }
    }
    return {
      runId: run.runId,
      status: run.status,
      included,
      ...(included
        ? {}
        : {
            excludedBecause: `${run.status} run, excluded by the rule ${rule}`,
          }),
      cells,
      results: [...run.results],
    }
  })
  const aggregates: Record<string, Aggregate> = {}
  for (const name of metrics) {
    const used = rows.flatMap((r) => {
      const cell = r.cells[name]
      return r.included && cell?.state === 'value'
        ? [{ id: r.runId, cell }]
        : []
    })
    const units = new Set(used.map((u) => u.cell.unit))
    const samples = used.reduce((n, u) => n + u.cell.samples, 0)
    if (used.length === 0)
      aggregates[name] = {
        state: 'none',
        reason: 'no included run reported it',
      }
    else if (units.size > 1)
      aggregates[name] = {
        state: 'none',
        reason: `units differ: ${[...units].join(', ')}`,
      }
    else if (samples === 0)
      aggregates[name] = {
        state: 'none',
        reason: 'included runs report no samples',
      }
    else
      aggregates[name] = {
        state: 'value',
        mean:
          used.reduce((n, u) => n + u.cell.value * u.cell.samples, 0) / samples,
        unit: [...units][0] ?? '',
        samples,
        runs: used.map((u) => u.id),
      }
  }
  return {
    schema: 'theorem.studio.run-comparison/1',
    rule: { id: rule, text: RULE_TEXT[rule] },
    metrics: [...metrics],
    rows,
    aggregates,
    excluded: rows.filter((r) => !r.included).map((r) => r.runId),
  }
}

const csvCell = (text: string) =>
  /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text

/** The comparison as a table that states its rule and keeps every row, missing cells and raw result refs. */
export function comparisonCsv(c: Comparison): string {
  const header = [
    'run',
    'status',
    'included',
    ...c.metrics.flatMap((m) => [`${m} value`, `${m} unit`, `${m} samples`]),
    'results',
  ]
  const lines = [`# ${c.rule.text}`, header.map(csvCell).join(',')]
  for (const r of c.rows)
    lines.push(
      [
        r.runId,
        r.status,
        r.included ? 'yes' : `no: ${r.excludedBecause ?? ''}`,
        ...c.metrics.flatMap((m) => {
          const cell = r.cells[m]
          return cell?.state === 'value'
            ? [String(cell.value), cell.unit, String(cell.samples)]
            : [`MISSING: ${cell?.reason ?? 'not reported'}`, '', '']
        }),
        r.results.join(' '),
      ]
        .map(csvCell)
        .join(','),
    )
  for (const m of c.metrics) {
    const a = c.aggregates[m]
    if (!a) continue
    lines.push(
      a.state === 'value'
        ? `# aggregate ${m}: ${a.mean} ${a.unit} over ${a.samples} samples from ${a.runs.join(' ')}`
        : `# aggregate ${m}: none (${a.reason})`,
    )
  }
  return lines.join('\n')
}
