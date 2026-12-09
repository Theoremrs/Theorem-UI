// SOURCING: none: chunked point binning that keeps a per-bin provenance ledger
// for the probe; no dependency in this repository aggregates with that ledger.
import type { OperatorDefinition, ScalarField2D } from './types'
import { materialSha256, spatialMaterial } from './material-contract'

type Column = ArrayLike<number>
type Bounds = readonly [number, number, number, number]
export interface PointChunk {
  readonly x: Column
  readonly y: Column
  readonly value?: Column
  readonly category?: readonly string[]
}
export interface PointTable {
  readonly kind: 'table'
  readonly sourceId: string
  readonly revision: string
  readonly frame: string
  readonly axisUnits: string
  readonly valueUnits: string
  readonly origin: 'observed' | 'simulated' | 'derived'
  readonly chunks: readonly PointChunk[]
}
export interface PointGridOptions {
  readonly width: number
  readonly height: number
  readonly bounds: Bounds
  readonly reduction: 'count' | 'sum' | 'mean'
  readonly frame: string
  readonly axisUnits: string
  readonly categories?: readonly string[]
}
export interface PointAggregate extends ScalarField2D {
  readonly bounds: Bounds
  readonly values: Float64Array
  readonly counts: Uint32Array
  readonly sums: Float64Array
  readonly categoryCounts: ReadonlyMap<string, Uint32Array>
  readonly digest: string
  readonly ledger: {
    readonly sourceId: string
    readonly revision: string
    readonly origin: PointTable['origin']
    readonly producer: string
    readonly frame: string
    readonly units: string
    readonly axisUnits: string
    readonly reduction: PointGridOptions['reduction']
    readonly filtered: number
    readonly accepted: number
    readonly sampled: false
  }
}

const MAX_CELLS = 1024 ** 2
const MAX_GRID_BYTES = 64 * 1024 ** 2
const MAX_ROWS = 4_000_000
// Identity of an evaluated field is a capability to inspect the table supplied to this evaluation.
// Detached copies, deserialized values and public exports do not acquire source access.
const lineage = new WeakMap<PointAggregate, PointTable>()

function checkedGrid(o: PointGridOptions) {
  if (
    !Number.isSafeInteger(o.width) ||
    !Number.isSafeInteger(o.height) ||
    o.width < 1 ||
    o.height < 1 ||
    o.width * o.height > MAX_CELLS
  )
    throw new Error('grid-cell-budget')
  const b = o.bounds
  if (
    !Array.isArray(b) ||
    (b as readonly unknown[]).length !== 4 ||
    !b.every(Number.isFinite) ||
    !(b[0] < b[2] && b[1] < b[3]) ||
    !Number.isFinite(b[2] - b[0]) ||
    !Number.isFinite(b[3] - b[1])
  )
    throw new Error('invalid-viewport')
  if (
    !['count', 'sum', 'mean'].includes(o.reduction) ||
    !o.frame ||
    !o.axisUnits
  )
    throw new Error('invalid-grid-contract')
  const categories = o.categories ?? []
  if (
    !Array.isArray(categories) ||
    categories.length > 16 ||
    new Set(categories).size !== categories.length ||
    categories.some((c) => typeof c !== 'string' || !c || c.length > 128)
  )
    throw new Error('category-budget')
  const cells = o.width * o.height
  if (cells * (20 + categories.length * 4) > MAX_GRID_BYTES)
    throw new Error('grid-byte-budget')
  return cells
}

function bin(
  x: number,
  y: number,
  bounds: Bounds,
  width: number,
  height: number,
): number {
  const [x0, y0, x1, y1] = bounds
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < x0 ||
    x > x1 ||
    y < y0 ||
    y > y1
  )
    return -1
  const ix = Math.min(width - 1, Math.floor(((x - x0) / (x1 - x0)) * width))
  const iy = Math.min(height - 1, Math.floor(((y - y0) / (y1 - y0)) * height))
  return iy * width + ix
}

function checkTable(table: PointTable, options: PointGridOptions) {
  if (
    (table as { kind?: unknown }).kind !== 'table' ||
    !table.sourceId ||
    !table.revision ||
    !table.valueUnits ||
    !['observed', 'simulated', 'derived'].includes(table.origin) ||
    !Array.isArray(table.chunks) ||
    table.chunks.length > 8192
  )
    throw new Error('invalid-point-table')
  if (options.frame !== table.frame || options.axisUnits !== table.axisUnits)
    throw new Error('coordinate-frame-or-units-mismatch')
  let rows = 0
  for (const chunk of table.chunks) {
    const n = chunk.x.length
    if (
      !Number.isSafeInteger(n) ||
      n < 0 ||
      n !== chunk.y.length ||
      (chunk.value && chunk.value.length !== n) ||
      (!chunk.value && options.reduction !== 'count') ||
      (options.categories?.length && chunk.category?.length !== n)
    )
      throw new Error('invalid-point-columns')
    rows += n
    if (rows > MAX_ROWS) throw new Error('table-row-budget')
  }
  return rows
}

export function aggregatePoints(
  table: PointTable,
  options: PointGridOptions,
  producer: string,
  signal?: AbortSignal,
): PointAggregate {
  const cells = checkedGrid(options)
  const rows = checkTable(table, options)
  signal?.throwIfAborted()
  const counts = new Uint32Array(cells)
  const sums = new Float64Array(cells)
  const values = new Float64Array(cells)
  const categoryCounts = new Map(
    (options.categories ?? []).map((name) => [name, new Uint32Array(cells)]),
  )
  const bounds: Bounds = [...options.bounds]
  let accepted = 0
  for (const chunk of table.chunks) {
    for (let i = 0; i < chunk.x.length; i++) {
      if ((i & 4095) === 0) signal?.throwIfAborted()
      const index = bin(
        chunk.x[i]!,
        chunk.y[i]!,
        bounds,
        options.width,
        options.height,
      )
      const value = chunk.value?.[i] ?? (chunk.value ? NaN : 1)
      if (index < 0 || !Number.isFinite(value)) continue
      if (categoryCounts.size) {
        const category = categoryCounts.get(chunk.category![i]!)
        if (!category) throw new Error('category-outside-declared-domain')
        category[index] = category[index]! + 1
      }
      counts[index] = counts[index]! + 1
      sums[index] = sums[index]! + value
      if (!Number.isFinite(sums[index])) throw new Error('aggregate-overflow')
      accepted++
    }
  }
  for (let i = 0; i < cells; i++) {
    const count = counts[i]!
    values[i] =
      options.reduction === 'count'
        ? count
        : count === 0
          ? NaN
          : options.reduction === 'sum'
            ? sums[i]!
            : sums[i]! / count
  }
  const units = options.reduction === 'count' ? 'records' : table.valueUnits
  const ledger = {
    sourceId: table.sourceId,
    revision: table.revision,
    origin: table.origin,
    producer,
    units,
    axisUnits: table.axisUnits,
    frame: table.frame,
    reduction: options.reduction,
    filtered: rows - accepted,
    accepted,
    sampled: false as const,
  }
  const digest = materialSha256(
    JSON.stringify([
      ledger,
      bounds,
      options.width,
      options.height,
      materialSha256(new Uint8Array(counts.buffer)),
      materialSha256(new Uint8Array(sums.buffer)),
      [...categoryCounts].map(([name, array]) => [
        name,
        materialSha256(new Uint8Array(array.buffer)),
      ]),
    ]),
  )
  const field: PointAggregate = {
    kind: 'field',
    id: producer,
    width: options.width,
    height: options.height,
    bounds,
    values,
    units,
    counts,
    sums,
    categoryCounts,
    ledger,
    digest,
  }
  lineage.set(field, table)
  return field
}

export function inspectPointBin(
  field: PointAggregate,
  xIndex: number,
  yIndex: number,
  limit = 8,
) {
  const table = lineage.get(field)
  if (!table || table.revision !== field.ledger.revision)
    throw new Error('source-revision-unavailable')
  if (
    !Number.isInteger(xIndex) ||
    !Number.isInteger(yIndex) ||
    xIndex < 0 ||
    yIndex < 0 ||
    xIndex >= field.width ||
    yIndex >= field.height
  )
    throw new Error('bin-out-of-range')
  if (!Number.isInteger(limit) || limit < 0 || limit > 64)
    throw new Error('inspection-budget')
  const index = yIndex * field.width + xIndex
  const rows: { row: number; x: number; y: number; value: number }[] = []
  let offset = 0
  for (const chunk of table.chunks) {
    for (let i = 0; i < chunk.x.length && rows.length < limit; i++) {
      const x = chunk.x[i]!,
        y = chunk.y[i]!,
        value = chunk.value?.[i] ?? (chunk.value ? NaN : 1)
      if (
        Number.isFinite(value) &&
        bin(x, y, field.bounds, field.width, field.height) === index
      )
        rows.push({ row: offset + i, x, y, value })
    }
    if (rows.length >= limit) break
    offset += chunk.x.length
  }
  const [x0, y0, x1, y1] = field.bounds
  const dx = (x1 - x0) / field.width,
    dy = (y1 - y0) / field.height
  const count = field.counts[index]!
  return {
    range: [
      x0 + dx * xIndex,
      y0 + dy * yIndex,
      x0 + dx * (xIndex + 1),
      y0 + dy * (yIndex + 1),
    ],
    ledger: field.ledger,
    filter: 'finite coordinates and value inside viewport',
    count,
    sum: field.sums[index]!,
    mean: count ? field.sums[index]! / count : null,
    rows,
    truncated: rows.length < count,
  }
}

export interface FieldTransfer {
  readonly domain: readonly [number, number]
  readonly transfer: 'linear' | 'log1p'
}
function checkTransfer(style: FieldTransfer) {
  const d = style.domain
  if (
    !Array.isArray(d) ||
    (d as readonly unknown[]).length !== 2 ||
    !d.every(Number.isFinite) ||
    !(d[1] > d[0]) ||
    !Number.isFinite(d[1] - d[0]) ||
    !['linear', 'log1p'].includes(style.transfer) ||
    (style.transfer === 'log1p' && d[0] < 0)
  )
    throw new Error('invalid-transfer-domain')
}
export function normalizeField(
  field: ScalarField2D,
  style: FieldTransfer,
): ScalarField2D {
  checkTransfer(style)
  if (
    field.width * field.height > MAX_CELLS ||
    field.values.length !== field.width * field.height
  )
    throw new Error('grid-cell-budget')
  const [lo, hi] = style.domain
  const transform = style.transfer === 'log1p' ? Math.log1p : (v: number) => v
  const low = transform(lo),
    span = transform(hi) - low
  if (!(span > 0)) throw new Error('invalid-transfer-domain')
  const values = Float64Array.from(field.values, (v) =>
    Number.isFinite(v)
      ? (transform(Math.max(lo, Math.min(hi, v))) - low) / span
      : NaN,
  )
  return {
    kind: 'field',
    id: field.id + ':normalized',
    width: field.width,
    height: field.height,
    bounds: field.bounds,
    units: 'fraction',
    values,
  }
}
type RGB = readonly [number, number, number]
function checkColor(color: RGB) {
  if (
    !Array.isArray(color) ||
    (color as readonly unknown[]).length !== 3 ||
    !color.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)
  )
    throw new Error('invalid-color')
}
export function shadeField(
  field: ScalarField2D,
  style: FieldTransfer,
  low: RGB = [0, 0, 0],
  high: RGB = [255, 255, 255],
) {
  checkColor(low)
  checkColor(high)
  const { values } = normalizeField(field, style)
  const rgba = new Uint8ClampedArray(values.length * 4)
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!
    if (!Number.isFinite(v)) continue
    for (let c = 0; c < 3; c++)
      rgba[4 * i + c] = low[c]! + (high[c]! - low[c]!) * v
    rgba[4 * i + 3] = 255
  }
  return {
    kind: 'image' as const,
    width: field.width,
    height: field.height,
    rgba,
  }
}

export function createPointOperators(): OperatorDefinition[] {
  const gridOptions = {
    width: 256,
    height: 256,
    bounds: [0, 0, 1, 1],
    reduction: 'count',
    axisUnits: 'unit',
    frame: 'plane',
  }
  const transfer = { domain: [0, 1], transfer: 'linear' }
  return [
    {
      opType: 'data.pointAggregate',
      family: 'DATA',
      label: 'Bin point records',
      description:
        'Reduce finite records into a numeric viewport grid. Both maximum edges are included.',
      metadata: spatialMaterial,
      inputs: [{ name: 'table', kind: 'table' }],
      outputs: [{ name: 'field', kind: 'field' }],
      defaultParams: gridOptions,
      validateParams: (p) => {
        checkedGrid(p as unknown as PointGridOptions)
      },
      evaluate: (i, p, c) => ({
        field: aggregatePoints(
          i.table as PointTable,
          p as unknown as PointGridOptions,
          c.nodeId,
        ),
      }),
    },
    {
      opType: 'field.normalize',
      family: 'FIELD',
      label: 'Transfer field',
      description:
        'Map a numeric domain to fractions with linear or log1p transfer. Missing cells stay missing.',
      metadata: spatialMaterial,
      inputs: [{ name: 'field', kind: 'field' }],
      outputs: [{ name: 'field', kind: 'field' }],
      defaultParams: transfer,
      validateParams: (p) => checkTransfer(p as unknown as FieldTransfer),
      evaluate: (i, p) => ({
        field: normalizeField(
          i.field as ScalarField2D,
          p as unknown as FieldTransfer,
        ),
      }),
    },
    {
      opType: 'field.shade',
      family: 'STYLE',
      label: 'Shade field',
      description:
        'Map numeric values into a bounded RGBA image with transparent missing cells.',
      metadata: spatialMaterial,
      inputs: [{ name: 'field', kind: 'field' }],
      outputs: [{ name: 'image', kind: 'image' }],
      defaultParams: { ...transfer, low: [0, 0, 0], high: [255, 255, 255] },
      validateParams: (p) => {
        checkTransfer(p as unknown as FieldTransfer)
        checkColor(p.low as RGB)
        checkColor(p.high as RGB)
      },
      evaluate: (i, p) => ({
        image: shadeField(
          i.field as ScalarField2D,
          p as unknown as FieldTransfer,
          p.low as RGB,
          p.high as RGB,
        ),
      }),
    },
    {
      opType: 'field.sampleCell',
      family: 'FIELD',
      label: 'Sample a field cell',
      description: 'Read a finite cell at integer grid indices.',
      metadata: spatialMaterial,
      inputs: [{ name: 'field', kind: 'field' }],
      outputs: [{ name: 'value', kind: 'number' }],
      defaultParams: { x: 0, y: 0 },
      evaluate: (i, p) => {
        const f = i.field as ScalarField2D
        const x = p.x as number,
          y = p.y as number
        if (
          !Number.isInteger(x) ||
          !Number.isInteger(y) ||
          x < 0 ||
          x >= f.width ||
          y < 0 ||
          y >= f.height
        )
          throw new Error('bin-out-of-range')
        const value = f.values[y * f.width + x]
        if (!Number.isFinite(value)) throw new Error('empty-cell')
        return { value }
      },
    },
  ]
}
