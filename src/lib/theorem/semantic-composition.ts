// SOURCING: SPEC-THEOREM-UI-SEMANTIC-DESIGN 1.1 §4 (C-01..C-07) and §11 (P-01).
// Deterministic, bounded section representation policy (`theorem-semantic-composition-v1`)
// and canonical Markdown serialization for mixed prose + structured `ui.present` messages.
import { normalizeChart } from '@/components/assistant-ui/elements/chart-data'
import type {
  ChartPoint,
  ChartSeriesInput,
} from '@/components/assistant-ui/elements/chart-data'
import { presentation } from '@/lib/generative/a2ui'
import { inVocabulary, PRESENT } from '@/lib/generative/operations'
import { reviseViews } from '@/lib/generative/view-instances'
import { citationDisplayLabel, collectCitationSources } from './citations'

export const SEMANTIC_COMPOSITION_POLICY_ID =
  'theorem-semantic-composition-v1' as const

export type SemanticTemplateId =
  | 'prose'
  | 'comparison-table'
  | 'ordered-procedure'
  | 'ordinary-list'
  | 'card-collection'
  | 'source-collection'
  | 'quote-evidence'
  | 'code-diff'
  | 'chart-data'
  | 'operation-progress'
  | 'artifact-surface'
  | 'canonical-markdown-fallback'

export type ComparisonColumnSpec = {
  readonly label: string
  readonly unit?: string
}

export type ComparisonCellValue =
  | string
  | number
  | boolean
  | null
  | readonly (string | number)[]

export type ProcedureStepSpec = {
  readonly title: string
  readonly detail?: string
}

export type UnorderedItemSpec = {
  readonly text?: string
  readonly title?: string
  readonly description?: string
  readonly href?: string
  readonly imageUrl?: string
}

export type TypedSectionInput =
  | {
      readonly kind: 'prose'
      readonly markdown: string
    }
  | {
      readonly kind: 'comparison'
      readonly columns: readonly ComparisonColumnSpec[]
      readonly rows: readonly (readonly ComparisonCellValue[])[]
      readonly fallbackMarkdown?: string
    }
  | {
      readonly kind: 'procedure'
      readonly steps: readonly ProcedureStepSpec[]
      readonly fallbackMarkdown?: string
    }
  | {
      readonly kind: 'unordered-list'
      readonly items: readonly UnorderedItemSpec[]
    }
  | {
      readonly kind: 'sources'
      readonly sourceCount: number
    }
  | {
      readonly kind: 'quote'
      readonly quote: string
      readonly sourceVersion?: string
    }
  | {
      readonly kind: 'code'
      readonly code: string
      readonly language?: string
    }
  | {
      readonly kind: 'chart'
      readonly seriesCount: number
      readonly pointCount: number
      readonly fallbackMarkdown?: string
    }
  | {
      readonly kind: 'operation-progress'
      readonly status: 'running' | 'completed' | 'failed'
    }
  | {
      readonly kind: 'artifact'
      readonly artifactId: string
    }

export type SectionSelectionContext = {
  readonly paneWidthPx: number
  readonly requestedTemplate?: string
  readonly previousTemplate?: SemanticTemplateId
}

export type SectionRepresentationDecision = {
  readonly policyId: typeof SEMANTIC_COMPOSITION_POLICY_ID
  readonly template: SemanticTemplateId
  readonly cardVariant?: 'card'
  readonly unmetRichObligation?: string
}

const hasCardWorthyStructure = (item: UnorderedItemSpec): boolean =>
  typeof item.title === 'string' &&
  item.title.trim().length > 0 &&
  ((typeof item.description === 'string' &&
    item.description.trim().length > 0) ||
    (typeof item.href === 'string' && item.href.trim().length > 0) ||
    (typeof item.imageUrl === 'string' && item.imageUrl.trim().length > 0))

function validateComparisonPreconditions(
  columns: readonly ComparisonColumnSpec[],
  rows: readonly (readonly ComparisonCellValue[])[],
): string | undefined {
  if (columns.length < 2) {
    return 'comparison requires at least two declared common-attribute columns'
  }
  const seenLabels = new Set<string>()
  for (const col of columns) {
    const normalized = col.label.trim().toLowerCase()
    if (!normalized) return 'comparison column label must be non-empty'
    if (seenLabels.has(normalized)) {
      return `comparison column "${col.label}" is duplicated`
    }
    seenLabels.add(normalized)
  }
  if (rows.length === 0) {
    return 'comparison requires at least one subject row'
  }
  for (const row of rows) {
    if (row.length !== columns.length) {
      return `comparison row arity (${row.length}) does not match declared columns (${columns.length})`
    }
  }
  return undefined
}

/**
 * Deterministic, bounded template selector A(x, p, w, s) (SPEC §4.3 C-05, §11 P-01).
 * Never calls a model, never runs a general layout optimizer, never fabricates
 * missing comparison values, and never downgrades primary web sources to compact chips.
 */
export function selectSectionRepresentation(
  section: TypedSectionInput,
  context: SectionSelectionContext,
): SectionRepresentationDecision {
  switch (section.kind) {
    case 'sources':
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'source-collection',
        cardVariant: 'card',
      }

    case 'prose':
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'prose',
      }

    case 'comparison': {
      const violation = validateComparisonPreconditions(
        section.columns,
        section.rows,
      )
      if (violation) {
        return {
          policyId: SEMANTIC_COMPOSITION_POLICY_ID,
          template: 'canonical-markdown-fallback',
          unmetRichObligation: violation,
        }
      }
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'comparison-table',
      }
    }

    case 'procedure': {
      const valid =
        section.steps.length > 0 &&
        section.steps.every((step) => step.title.trim().length > 0)
      if (!valid) {
        return {
          policyId: SEMANTIC_COMPOSITION_POLICY_ID,
          template: 'canonical-markdown-fallback',
          unmetRichObligation:
            'ordered procedure requires at least one titled step',
        }
      }
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'ordered-procedure',
      }
    }

    case 'unordered-list': {
      const cardAdmissible =
        section.items.length > 0 &&
        section.items.every(hasCardWorthyStructure) &&
        context.paneWidthPx >= 260
      if (
        cardAdmissible &&
        (context.requestedTemplate === 'card-collection' ||
          context.requestedTemplate === 'cards' ||
          context.previousTemplate === 'card-collection')
      ) {
        return {
          policyId: SEMANTIC_COMPOSITION_POLICY_ID,
          template: 'card-collection',
        }
      }
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'ordinary-list',
      }
    }

    case 'quote':
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'quote-evidence',
      }

    case 'code':
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'code-diff',
      }

    case 'chart': {
      if (section.seriesCount <= 0 || section.pointCount <= 0) {
        return {
          policyId: SEMANTIC_COMPOSITION_POLICY_ID,
          template: 'canonical-markdown-fallback',
          unmetRichObligation:
            'chart requires at least one series and one data point',
        }
      }
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'chart-data',
      }
    }

    case 'operation-progress':
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template: 'operation-progress',
      }

    case 'artifact':
      return {
        policyId: SEMANTIC_COMPOSITION_POLICY_ID,
        template:
          section.artifactId.trim().length > 0
            ? 'artifact-surface'
            : 'canonical-markdown-fallback',
        ...(section.artifactId.trim().length === 0
          ? { unmetRichObligation: 'artifact requires canonical artifactId' }
          : {}),
      }
  }
}

/* -------------------------------------------------------------------------- */
/* Canonical Markdown serialization for mixed structured messages (C-04/AC-11)*/
/* -------------------------------------------------------------------------- */

type JsonRecord = Record<string, unknown>

const asRecord = (value: unknown): JsonRecord | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined

const asText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

const escapeTableCell = (value: string): string =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')

function formatColumnHeader(column: JsonRecord): string {
  const label = asText(column.label)?.trim() ?? ''
  const format = asRecord(column.format)
  const unit = asText(column.unit)?.trim() ?? asText(format?.unit)?.trim()
  if (!unit) return escapeTableCell(label)
  const lowerLabel = label.toLowerCase()
  const lowerUnit = unit.toLowerCase()
  if (
    lowerLabel.includes(`(${lowerUnit})`) ||
    lowerLabel.endsWith(` ${lowerUnit}`)
  ) {
    return escapeTableCell(label)
  }
  return escapeTableCell(`${label} (${unit})`)
}

function formatTableCell(cell: unknown, column?: JsonRecord): string {
  // Missing / unknown values remain explicitly unknown ('—'), never fabricated (C-04).
  if (cell === null || cell === undefined) return '—'
  if (typeof cell === 'string') {
    return cell.trim().length === 0 ? '—' : escapeTableCell(cell)
  }
  if (typeof cell === 'boolean') return cell ? 'Yes' : 'No'
  if (Array.isArray(cell)) {
    const items = cell
      .filter(
        (entry): entry is string | number =>
          typeof entry === 'string' ||
          (typeof entry === 'number' && Number.isFinite(entry)),
      )
      .map(String)
    return items.length > 0 ? escapeTableCell(items.join(', ')) : '—'
  }
  if (typeof cell === 'number') {
    if (!Number.isFinite(cell)) return '—'
    const format = asRecord(column?.format)
    const decimals =
      typeof format?.decimals === 'number' &&
      Number.isInteger(format.decimals) &&
      format.decimals >= 0 &&
      format.decimals <= 8
        ? format.decimals
        : undefined
    const formatted =
      decimals !== undefined ? cell.toFixed(decimals) : String(cell)
    if (format?.kind === 'percent') return `${formatted}%`
    if (format?.kind === 'currency' && typeof format.currency === 'string') {
      return `${format.currency} ${formatted}`
    }
    return formatted
  }
  return '—'
}

function serializeTableNode(node: JsonRecord): string {
  const columns = Array.isArray(node.columns)
    ? node.columns.flatMap((entry) => {
        const col = asRecord(entry)
        return col ? [col] : []
      })
    : []
  const rows = Array.isArray(node.rows)
    ? node.rows.filter(Array.isArray)
    : []
  if (columns.length === 0) return ''

  const lines: string[] = []
  const caption = asText(node.caption)?.trim()
  if (caption) {
    lines.push(`**${caption}**`, '')
  }
  const headers = columns.map(formatColumnHeader)
  const alignments = columns.map((col) =>
    col.align === 'end' ? '---:' : '---',
  )
  lines.push(`| ${headers.join(' | ')} |`)
  lines.push(`| ${alignments.join(' | ')} |`)
  for (const row of rows) {
    const cells = columns.map((col, idx) => formatTableCell(row[idx], col))
    lines.push(`| ${cells.join(' | ')} |`)
  }
  return lines.join('\n')
}

function serializeChartNode(node: JsonRecord): string {
  const title = asText(node.title)?.trim()
  const units = asText(node.units)?.trim()
  const source = asText(node.source)?.trim()
  const sourceUrl = asText(node.sourceUrl)?.trim()
  const chart = normalizeChart({
    data: Array.isArray(node.data) ? (node.data as ChartPoint[]) : undefined,
    series: Array.isArray(node.series)
      ? (node.series as ChartSeriesInput[])
      : undefined,
  })

  const lines: string[] = []
  if (title || units) {
    const heading =
      title && units
        ? `**${title} (${units})**`
        : `**${title ?? units ?? 'Chart'}**`
    lines.push(heading)
  }
  if (source) {
    lines.push(
      sourceUrl ? `_Source: [${source}](${sourceUrl})_` : `_Source: ${source}_`,
    )
  }
  if (chart.count > 0 && chart.series.length > 0) {
    if (lines.length > 0) lines.push('')
    const seriesHeaders = chart.series.map((s, idx) =>
      escapeTableCell(
        units
          ? `${s.label ?? `Series ${idx + 1}`} (${units})`
          : (s.label ?? `Series ${idx + 1}`),
      ),
    )
    lines.push(`| Category | ${seriesHeaders.join(' | ')} |`)
    lines.push(`| --- | ${chart.series.map(() => '---:').join(' | ')} |`)
    for (let pointIdx = 0; pointIdx < chart.count; pointIdx += 1) {
      const category =
        chart.series.map((s) => s.labels[pointIdx]).find(Boolean) ??
        `Point ${pointIdx + 1}`
      const values = chart.series.map((series) => {
        const value = series.values[pointIdx]
        return typeof value === 'number' && Number.isFinite(value)
          ? String(value)
          : '—'
      })
      lines.push(`| ${escapeTableCell(category)} | ${values.join(' | ')} |`)
    }
  }
  return lines.join('\n')
}

function serializeChildren(children: unknown, depth: number): string {
  if (depth > 32 || children === null || children === undefined) return ''
  if (typeof children === 'string') return children.trim()
  if (typeof children === 'number' && Number.isFinite(children)) {
    return String(children)
  }
  if (Array.isArray(children)) {
    return children
      .map((child) => serializePresentedTreeMarkdown(child, depth + 1))
      .filter((chunk) => chunk.length > 0)
      .join('\n\n')
  }
  return serializePresentedTreeMarkdown(children, depth + 1)
}

/**
 * Serializes a validated `ui.present` / A2UI generative tree node into
 * canonical Markdown while preserving order, units, qualifiers, and unknown cells.
 */
export function serializePresentedTreeMarkdown(
  value: unknown,
  depth = 0,
): string {
  if (depth > 32 || value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) {
    return value
      .map((entry) => serializePresentedTreeMarkdown(entry, depth + 1))
      .filter((chunk) => chunk.length > 0)
      .join('\n\n')
  }
  const node = asRecord(value)
  if (!node) return ''
  const type = asText(node._type) ?? asText(node.$type)
  if (!type) return serializeChildren(node.children, depth + 1)

  switch (type) {
    case 'Header': {
      const text = asText(node.text)?.trim()
      if (!text) return ''
      const level =
        node.size === 'xl' || node.size === 'lg'
          ? '##'
          : node.size === 'sm' || node.size === 'xs'
            ? '####'
            : '###'
      return `${level} ${text}`
    }
    case 'Text':
    case 'Caption':
    case 'Markdown': {
      const text =
        asText(node.value)?.trim() ??
        asText(node.text)?.trim() ??
        serializeChildren(node.children, depth + 1)
      return text
    }
    case 'Fact': {
      const label = asText(node.label)?.trim()
      const val =
        typeof node.value === 'string' || typeof node.value === 'number'
          ? String(node.value)
          : undefined
      const delta =
        typeof node.delta === 'string' || typeof node.delta === 'number'
          ? ` (${node.delta})`
          : ''
      if (label && val !== undefined) return `- **${label}**: ${val}${delta}`
      return label ?? val ?? ''
    }
    case 'Table':
      return serializeTableNode(node)
    case 'Steps': {
      const steps = Array.isArray(node.steps) ? node.steps : []
      return steps
        .flatMap((entry, idx) => {
          const step = asRecord(entry)
          const title = asText(step?.title)?.trim()
          if (!title) return []
          const detail =
            asText(step?.detail)?.trim() ?? asText(step?.description)?.trim()
          return [
            detail
              ? `${idx + 1}. **${title}** — ${detail}`
              : `${idx + 1}. **${title}**`,
          ]
        })
        .join('\n')
    }
    case 'Timeline': {
      const items = Array.isArray(node.items) ? node.items : []
      return items
        .flatMap((entry) => {
          const item = asRecord(entry)
          const title = asText(item?.title)?.trim()
          if (!title) return []
          const time = asText(item?.time)?.trim()
          const detail =
            asText(item?.detail)?.trim() ?? asText(item?.description)?.trim()
          const prefix = time ? `${time} — **${title}**` : `**${title}**`
          return [detail ? `- ${prefix}: ${detail}` : `- ${prefix}`]
        })
        .join('\n')
    }
    case 'Chart':
      return serializeChartNode(node)
    case 'Alert': {
      const title = asText(node.title)?.trim()
      const desc = asText(node.description)?.trim()
      const kids = serializeChildren(node.children, depth + 1)
      const body = [desc, kids].filter(Boolean).join(' ')
      if (title && body) return `> **${title}**: ${body}`
      if (title) return `> **${title}**`
      if (body) return `> ${body}`
      return ''
    }
    case 'Citation': {
      const title =
        asText(node.title)?.trim() ??
        asText(node.source)?.trim() ??
        asText(node.url)?.trim()
      const url = asText(node.url)?.trim()
      const snippet = asText(node.snippet)?.trim()
      if (!title) return ''
      const link = url ? `[${title}](${url})` : title
      return snippet ? `- ${link} — ${snippet}` : `- ${link}`
    }
    case 'Diagram': {
      const code = asText(node.code)?.trim()
      const title = asText(node.title)?.trim()
      if (!code) return ''
      return [title ? `**${title}**` : '', `\`\`\`mermaid\n${code}\n\`\`\``]
        .filter(Boolean)
        .join('\n\n')
    }
    case 'Graph': {
      const nodes = Array.isArray(node.nodes) ? node.nodes : []
      return nodes
        .flatMap((entry) => {
          const item = asRecord(entry)
          const id = asText(item?.id)?.trim()
          const label = asText(item?.label)?.trim() ?? id
          if (!label) return []
          const deps = Array.isArray(item?.dependsOn)
            ? item.dependsOn.filter((d): d is string => typeof d === 'string')
            : []
          return [
            deps.length > 0
              ? `- **${label}** (depends on: ${deps.join(', ')})`
              : `- **${label}**`,
          ]
        })
        .join('\n')
    }
    case 'View': {
      const title = asText(node.title)?.trim() ?? asText(node.caption)?.trim()
      const cells = Array.isArray(node.cells)
        ? node.cells.filter((c): c is string => typeof c === 'string')
        : []
      const chunks: string[] = []
      if (title) chunks.push(`**${title}**`)
      if (cells.length > 0) {
        chunks.push(`\`\`\`js\n${cells.join('\n\n')}\n\`\`\``)
      }
      return chunks.join('\n\n')
    }
    case 'Divider':
      return '---'
    case 'Spacer':
    case 'Icon':
      return ''
    case 'ListViewItem': {
      const inner = serializeChildren(node.children, depth + 1)
      return inner ? `- ${inner.replace(/\n+/g, ' ')}` : ''
    }
    case 'Tabs': {
      const tabs = Array.isArray(node.tabs) ? node.tabs : []
      return tabs
        .flatMap((entry) => {
          const tab = asRecord(entry)
          if (!tab) return []
          const label = asText(tab.label)?.trim() ?? asText(tab.title)?.trim()
          const content = serializeChildren(
            tab.children ?? tab.content,
            depth + 1,
          )
          if (label && content) return [`#### ${label}\n\n${content}`]
          if (content) return [content]
          return []
        })
        .join('\n\n')
    }
    case 'Card': {
      const title = asText(node.title)?.trim()
      const body = serializeChildren(node.children, depth + 1)
      return [title ? `### ${title}` : '', body].filter(Boolean).join('\n\n')
    }
    default:
      return serializeChildren(node.children, depth + 1)
  }
}

export function hasStructuredCanonicalContent(
  parts: readonly unknown[],
): boolean {
  for (const raw of parts) {
    const part = asRecord(raw)
    if (!part) continue
    if (
      part.type === 'data' &&
      part.name === 'theorem-client_operation' &&
      asText(asRecord(part.data)?.operation) === PRESENT
    ) {
      return true
    }
  }
  return false
}

/**
 * Produces the complete canonical Markdown of an assistant or user message across
 * prose `text` parts and structured `ui.present` trees in exact part order (C-04 / AC-11).
 */
export function serializeMessageCanonicalMarkdown(
  parts: readonly unknown[],
  options?: { readonly includeSources?: boolean },
): string {
  const presentedCalls = parts.flatMap((raw) => {
    const part = asRecord(raw)
    const data = asRecord(part?.data)
    return part?.type === 'data' &&
      part.name === 'theorem-client_operation' &&
      asText(data?.operation) === PRESENT &&
      data
      ? [data]
      : []
  })
  const revisedArgs =
    presentedCalls.length > 0
      ? reviseViews(presentedCalls.map((call) => asRecord(call.args) ?? {}))
      : []

  let presentIndex = 0
  const chunks: string[] = []

  for (const raw of parts) {
    const part = asRecord(raw)
    if (!part) continue
    if (part.type === 'text' && typeof part.text === 'string') {
      if (part.text.length > 0) chunks.push(part.text)
      continue
    }
    if (
      part.type === 'data' &&
      part.name === 'theorem-client_operation' &&
      asText(asRecord(part.data)?.operation) === PRESENT
    ) {
      const args =
        revisedArgs[presentIndex] ?? asRecord(asRecord(part.data)?.args) ?? {}
      presentIndex += 1
      const { trees } = presentation(args, inVocabulary)
      for (const { tree } of trees) {
        const serialized = serializePresentedTreeMarkdown(tree)
        if (serialized.length > 0) chunks.push(serialized)
      }
    }
  }

  if (options?.includeSources) {
    const citationParts = parts.flatMap((raw) => {
      const part = asRecord(raw)
      return part && typeof part.type === 'string'
        ? [part as { type: string; name?: string; data?: unknown }]
        : []
    })
    const sources = collectCitationSources(citationParts)
    if (sources.length > 0) {
      const lines = sources.map((source, idx) => {
        const label = citationDisplayLabel(source)
        return source.url
          ? `${idx + 1}. [${label}](${source.url})`
          : `${idx + 1}. ${label}`
      })
      chunks.push(`Sources:\n${lines.join('\n')}`)
    }
  }

  return chunks.join('\n\n')
}

const ORDERED_LIST_PREFIX = /^\s*\d+[.)]\s/m

/**
 * Deterministically maps a settled response block's syntactic `kind` + Markdown
 * to its `theorem-semantic-composition-v1` representation template (C-04).
 */
export function classifyBlockSemanticTemplate(
  kind: string,
  markdown: string,
): SemanticTemplateId {
  switch (kind) {
    case 'table':
      return 'comparison-table'
    case 'list':
      return ORDERED_LIST_PREFIX.test(markdown)
        ? 'ordered-procedure'
        : 'ordinary-list'
    case 'code':
      return 'code-diff'
    case 'quote':
      return 'quote-evidence'
    default:
      return 'prose'
  }
}

export interface DesignFrequencyProfile {
  readonly leadsWithProse: boolean
  readonly headingCount: number
  readonly paragraphCount: number
  readonly templates: readonly SemanticTemplateId[]
}

/**
 * Diagnostic profile of an authored Markdown reply's rhetorical & structural
 * design frequency (SPEC §4.3–4.4, C-04..C-06): checks whether the reply leads
 * with conversational prose instead of an immediate heading and inventories the
 * distinct semantic section representations used across the response.
 */
export function analyzeDesignFrequency(markdown: string): DesignFrequencyProfile {
  const blocks: Array<{ kind: string; text: string }> = []
  const lines = markdown.trim().split('\n')
  let idx = 0
  while (idx < lines.length) {
    const line = lines[idx] ?? ''
    if (line.trim() === '') {
      idx += 1
      continue
    }
    if (/^\s*```/.test(line)) {
      const start = idx
      idx += 1
      while (idx < lines.length && !/^\s*```/.test(lines[idx] ?? '')) {
        idx += 1
      }
      idx += 1
      blocks.push({ kind: 'code', text: lines.slice(start, idx).join('\n') })
      continue
    }
    if (/^\s*#{1,6}\s+/.test(line)) {
      blocks.push({ kind: 'heading', text: line })
      idx += 1
      continue
    }
    const chunk: string[] = []
    while (
      idx < lines.length &&
      (lines[idx] ?? '').trim() !== '' &&
      !/^\s*```/.test(lines[idx] ?? '') &&
      !/^\s*#{1,6}\s+/.test(lines[idx] ?? '')
    ) {
      chunk.push(lines[idx] ?? '')
      idx += 1
    }
    const text = chunk.join('\n')
    if (/^\s*\|.+\|\s*\n\s*\|[\s:-]+\|/m.test(text)) {
      blocks.push({ kind: 'table', text })
    } else if (/^\s*(?:\d+[.)]|[-*+])\s+/m.test(text)) {
      blocks.push({ kind: 'list', text })
    } else if (/^\s*>\s+/m.test(text)) {
      blocks.push({ kind: 'quote', text })
    } else {
      blocks.push({ kind: 'paragraph', text })
    }
  }

  const first = blocks[0]
  const leadsWithProse = Boolean(first && first.kind !== 'heading')
  const headingCount = blocks.filter((b) => b.kind === 'heading').length
  const paragraphCount = blocks.filter((b) => b.kind === 'paragraph').length
  const seen = new Set<SemanticTemplateId>()
  const templates: SemanticTemplateId[] = []
  for (const block of blocks) {
    if (block.kind === 'heading') continue
    const template = classifyBlockSemanticTemplate(block.kind, block.text)
    if (!seen.has(template)) {
      seen.add(template)
      templates.push(template)
    }
  }

  return {
    leadsWithProse,
    headingCount,
    paragraphCount,
    templates,
  }
}
