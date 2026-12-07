// SOURCING: none: a deterministic FIXTURE for Simulation Studio tests (spec sections 6, 8, 15).
// It is integer-only so every platform computes the same bytes, and everything it emits says it
// is a fixture. It exists to exercise the existing Operations, RunRef and CheckpointRef
// contracts; it is not an engine, a product result or evidence of one.
import {
  ARTIFACT_RUNTIME_SCHEMA,
  Operations,
  canonicalJson,
  digestBytes,
  digestOf,
} from '../../blocks/artifact-runtime'
import type {
  ArtifactSourceRef,
  CheckpointRef,
  Digest,
  EngineRef,
  RunRef,
} from '../../blocks/artifact-runtime'
import { providerIdentity } from './provider'
import type { ProviderIdentity } from './provider'

export const FIXTURE_PROVIDER: ProviderIdentity = providerIdentity(
  'fixture',
  'theorem.studio.fixture',
)

/** Stamped into every fixture output so it cannot be mistaken for product evidence. */
export const FIXTURE_MARK = {
  kind: 'fixture',
  label: FIXTURE_PROVIDER.label,
  evidence: 'none',
} as const

export const FIXTURE_SOURCE: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'fixture:theorem-studio',
  position: '1',
  contentDigest: 'fixture',
}

/** An obviously artificial executable digest: there is no executable behind the fixture. */
export const FIXTURE_EXECUTABLE: Digest = `sha256:${'f'.repeat(63)}1`

export const FIXTURE_CODEC = {
  name: 'theorem.studio.fixture-state',
  version: '1',
} as const

export const FIXTURE_ENGINE: EngineRef = {
  kind: 'theorem.studio.fixture',
  version: '1',
  executable: FIXTURE_EXECUTABLE,
  adapter: { schema: 'theorem.studio.fixture-adapter', version: '1' },
  observation: { schema: 'theorem.studio.fixture-state', version: '1' },
  checkpoint: FIXTURE_CODEC,
  capabilities: ['reset', 'step', 'inspect', 'checkpoint', 'restore', 'replay'],
}

// -- the render kernel: escape time over a fixed-point (Q16) window -------------------------

export interface FixtureRenderInput {
  width: number
  height: number
  maxIter: number
  /** Window origin and per-cell step, in Q16 fixed point (65536 is 1.0). */
  originX: number
  originY: number
  step: number
}

export interface FixtureField {
  schema: 'theorem.studio.fixture-field/1'
  fixture: typeof FIXTURE_MARK
  width: number
  height: number
  rows: Array<Array<number>>
}

const Q = 65536

const isInteger = (
  value: unknown,
  low: number,
  high: number,
): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= low &&
  value <= high

export function acceptsFixtureRender(
  input: unknown,
): input is FixtureRenderInput {
  if (typeof input !== 'object' || input === null) return false
  const i = input as Record<string, unknown>
  return (
    isInteger(i.width, 1, 64) &&
    isInteger(i.height, 1, 64) &&
    isInteger(i.maxIter, 1, 256) &&
    isInteger(i.originX, -4 * Q, 4 * Q) &&
    isInteger(i.originY, -4 * Q, 4 * Q) &&
    isInteger(i.step, 1, Q)
  )
}

export function fixtureRender(input: FixtureRenderInput): FixtureField {
  const rows: Array<Array<number>> = []
  for (let y = 0; y < input.height; y++) {
    const row: Array<number> = []
    for (let x = 0; x < input.width; x++) {
      const cx = input.originX + x * input.step
      const cy = input.originY + y * input.step
      let zx = 0
      let zy = 0
      let n = 0
      while (n < input.maxIter) {
        const xx = Math.floor((zx * zx) / Q)
        const yy = Math.floor((zy * zy) / Q)
        if (xx + yy > 4 * Q) break
        zy = Math.floor((2 * zx * zy) / Q) + cy
        zx = xx - yy + cx
        n += 1
      }
      row.push(n)
    }
    rows.push(row)
  }
  return {
    schema: 'theorem.studio.fixture-field/1',
    fixture: FIXTURE_MARK,
    width: input.width,
    height: input.height,
    rows,
  }
}

/** The existing Operations class, with the fixture's one typed operation defined on it. */
export function fixtureOperations(
  runsIn: ArtifactSourceRef = FIXTURE_SOURCE,
): Operations {
  const operations = new Operations({ source: runsIn })
  operations.define<FixtureRenderInput, FixtureField>({
    name: 'fractal.render',
    version: '1',
    summary:
      'FIXTURE: escape-time field over a Q16 fixed-point window. Test data, not product evidence.',
    input: {
      type: 'object',
      required: ['width', 'height', 'maxIter', 'originX', 'originY', 'step'],
    },
    output: { type: 'object', description: 'theorem.studio.fixture-field/1' },
    representation: { schema: 'theorem.studio.fixture-field', version: '1' },
    reproducibility: 'deterministic',
    recovery: ['rerun'],
    accepts: acceptsFixtureRender,
    run: fixtureRender,
  })
  return operations
}

// -- the stepped engine: a counter past 2^53 with checkpoint and restore --------------------

const MASK = (1n << 64n) - 1n

export interface FixtureState {
  tick: string
  value: string
}

/** A 64-bit counter engine whose state is written as integer text, so it survives JSON exactly. */
export class FixtureEngine {
  private tick = 0n
  private value: bigint
  /** Inputs applied so far, in order: the history a fork must replay. */
  readonly inputs: Array<{ tick: string; add: string }> = []

  constructor(seed: bigint, restored?: FixtureState) {
    this.value = restored ? BigInt(restored.value) : seed & MASK
    if (restored) this.tick = BigInt(restored.tick)
  }

  /** Advances one tick; `add` is a scheduled input applied at the boundary. */
  step(add = 0n): FixtureState {
    if (add !== 0n)
      this.inputs.push({ tick: String(this.tick), add: String(add) })
    this.value =
      (this.value * 6364136223846793005n + 1442695040888963407n + add) & MASK
    this.tick += 1n
    return this.state()
  }

  state(): FixtureState {
    return { tick: String(this.tick), value: String(this.value) }
  }

  /** The canonical JSON text of the state: what an observation stores and its digest names. */
  stateText(): string {
    return canonicalJson(this.state())
  }

  async inputHistory(): Promise<Digest> {
    return digestOf(this.inputs)
  }

  /** A checkpoint of the current state, restored and compared before it is claimed verified. */
  async checkpoint(
    runId: string,
  ): Promise<{ ref: CheckpointRef; bytes: Uint8Array }> {
    if (this.tick === 0n)
      throw new Error('A checkpoint is of a recorded moment; step first')
    const bytes = new TextEncoder().encode(this.stateText())
    const back = new FixtureEngine(
      0n,
      JSON.parse(new TextDecoder().decode(bytes)) as FixtureState,
    )
    if (back.stateText() !== this.stateText())
      throw new Error('The fixture state did not restore')
    return {
      bytes,
      ref: {
        engine: {
          kind: FIXTURE_ENGINE.kind,
          version: FIXTURE_ENGINE.version,
          executable: FIXTURE_EXECUTABLE,
        },
        codec: { ...FIXTURE_CODEC },
        blob: await digestBytes(bytes),
        bytes: String(bytes.length),
        runId,
        index: String(this.tick - 1n),
        inputHistory: await this.inputHistory(),
        verified: 'restored',
      },
    }
  }

  static restore(bytes: Uint8Array): FixtureEngine {
    return new FixtureEngine(
      0n,
      JSON.parse(new TextDecoder().decode(bytes)) as FixtureState,
    )
  }
}

export async function fixtureRunRef(id: string, seed: bigint): Promise<RunRef> {
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id,
    source: FIXTURE_SOURCE,
    engine: FIXTURE_ENGINE,
    configuration: await digestOf({ seed: String(seed) }),
    domains: ['event'],
    reproducibility: 'deterministic',
  }
}
