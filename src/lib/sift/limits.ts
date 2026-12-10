// Pure dataset bounds and RFC-4180 serialization for @nteract/sift.
// Intentionally imports ZERO runtime code from @nteract/sift or @nteract/sift-csv
// so lightweight tables and handler registries never pull WASM into the main bundle.

const MiB = 1024 * 1024

/** Hard loading guardrails shared across Sift CSV, Parquet, and structured-table paths. */
export const SIFT_LIMITS = Object.freeze({
  /** Maximum in-memory input size (bytes) checked before WASM decode. */
  maxBytes: 16 * MiB,
  /** Maximum accepted row count. */
  maxRows: 100_000,
  /** Maximum accepted column count. */
  maxColumns: 256,
  /** Maximum retained Arrow memory inside Sift WASM. */
  maxDecodedBytes: 128 * MiB,
  /** Maximum Arrow IPC output buffer emitted by @nteract/sift-csv. */
  maxOutputBytes: 128 * MiB,
})

export type SiftLimits = {
  maxBytes: number
  maxRows: number
  maxColumns: number
  maxDecodedBytes: number
  maxOutputBytes: number
}

/**
 * Row threshold at which a generative chat Table offers an on-demand Explore
 * switch to lazy-load Sift. Smaller tables stay purely on the lightweight DataTable.
 */
export const SIFT_EXPLORE_MIN_ROWS = 8

export type StructuredTableColumn = {
  label: string
}

export type StructuredTableCell =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<string | number>

export type StructuredCsvResult =
  | { ok: true; csv: string; byteLength: number; rowCount: number; columnCount: number }
  | { ok: false; reason: string }

/** Explicit delimiter from file extension (Sift CSV does not guess delimiters). */
export function delimiterForFile(path: string): ',' | '\t' {
  return path.toLowerCase().endsWith('.tsv') ? '\t' : ','
}

function escapeCsvField(value: string): string {
  if (
    value.includes(',') ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replaceAll('"', '""')}"`
  }
  return value
}

function serializeCell(cell: StructuredTableCell): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : ''
  if (typeof cell === 'boolean') return cell ? 'true' : 'false'
  if (Array.isArray(cell)) return escapeCsvField(cell.join(', '))
  return escapeCsvField(String(cell))
}

function uniqueHeaders(columns: ReadonlyArray<StructuredTableColumn>): Array<string> {
  const seen = new Map<string, number>()
  return columns.map((col, index) => {
    const base = col.label.trim() || `Column ${index + 1}`
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : `${base} (${count + 1})`
  })
}

/**
 * Encode structured generative-table columns and rows into RFC-4180 CSV so
 * @nteract/sift-csv can infer native Arrow numeric, boolean, date, and text
 * columns while enforcing row, column, and byte bounds before WASM runs.
 */
export function structuredTableToCsv(
  columns: ReadonlyArray<StructuredTableColumn>,
  rows: ReadonlyArray<ReadonlyArray<StructuredTableCell>>,
  limits: SiftLimits = SIFT_LIMITS,
): StructuredCsvResult {
  const columnCount = columns.length
  const rowCount = rows.length
  if (columnCount === 0) {
    return { ok: false, reason: 'Table has no columns to explore.' }
  }
  if (columnCount > limits.maxColumns) {
    return {
      ok: false,
      reason: `Dataset exceeds the ${limits.maxColumns} column exploration limit (${columnCount} columns).`,
    }
  }
  if (rowCount > limits.maxRows) {
    return {
      ok: false,
      reason: `Dataset exceeds the ${limits.maxRows.toLocaleString()} row exploration limit (${rowCount.toLocaleString()} rows).`,
    }
  }

  const encoder = new TextEncoder()
  const headerLine = `${uniqueHeaders(columns).map(escapeCsvField).join(',')}\n`
  let byteLength = encoder.encode(headerLine).byteLength
  if (byteLength > limits.maxBytes) {
    return {
      ok: false,
      reason: `Dataset headers exceed the ${limits.maxBytes.toLocaleString()} bytes exploration limit.`,
    }
  }

  const lines: Array<string> = [headerLine]
  for (let r = 0; r < rowCount; r++) {
    const row = rows[r] ?? []
    const fields = new Array<string>(columnCount)
    for (let c = 0; c < columnCount; c++) {
      fields[c] = serializeCell(row[c])
    }
    const line = `${fields.join(',')}\n`
    byteLength += encoder.encode(line).byteLength
    if (byteLength > limits.maxBytes) {
      return {
        ok: false,
        reason: `Dataset exceeds the ${limits.maxBytes.toLocaleString()} bytes exploration limit.`,
      }
    }
    lines.push(line)
  }

  return {
    ok: true,
    csv: lines.join(''),
    byteLength,
    rowCount,
    columnCount,
  }
}
