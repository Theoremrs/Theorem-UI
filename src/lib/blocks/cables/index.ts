// SOURCING: pinned cables-gl/cables@8b26a411f43405e5f7a5b205eee07f599baaaf27 +
// cables-gl/cables_dev@388aec4ed2dcda7981282e7b3d79afe691fd6b81 (MIT) —
// @theorem/cables, an optional sibling App library exposing the REAL cables.gl
// core runtime (`CABLES.Patch`, `CABLES.Op`, `CABLES.Port`, `CABLES.Link`)
// with custom operator compilation, typed semantic port operations, native
// patch export/reopen/import, SubPatchOp reusable composition extraction,
// explicit pause/resume/disposal, and an explicit typed cables-to-luma bridge
// (THEOREM-LIVE-COMPUTATION 1.0, LC-AC-03, LC-AC-08, LC-AC-16).
import { digestBytes } from '@theorem/runtime'
import { refuse } from '@theorem/sdk'
import CABLES, { Op, Patch } from './runtime'
import type { SerializedCablesPatch } from './runtime'

export const CABLES_RUNTIME_PIN = Object.freeze({
  runtimePackage: 'cables' as const,
  version: '1.0.0+cables.8b26a411.dev.388aec4e',
  cablesCommit: '8b26a411f43405e5f7a5b205eee07f599baaaf27',
  cablesDevCommit: '388aec4ed2dcda7981282e7b3d79afe691fd6b81',
  license: 'MIT',
})

export interface CablesCustomOpSpec {
  readonly opId: string
  readonly opName: string
  readonly source: string
  readonly sourceSha256: string
  readonly license: string
}

export interface CablesSubPatchOpSpec {
  readonly opId: string
  readonly opName: string
  readonly inputPorts: ReadonlyArray<{ name: string; targetOpId: string; targetPort: string; defaultValue?: number }>
  readonly outputPorts: ReadonlyArray<{ name: string; sourceOpId: string; sourcePort: string }>
  readonly innerPatch: SerializedCablesPatch
  readonly dependencies: ReadonlyArray<CablesCustomOpSpec>
  readonly license: string
}

export interface CablesNativeExportPackage {
  readonly schema: 'theorem.cables-native/1'
  readonly runtimePackage: 'cables'
  readonly runtimePin: typeof CABLES_RUNTIME_PIN
  readonly patch: SerializedCablesPatch
  readonly customOps: ReadonlyArray<CablesCustomOpSpec>
  readonly subPatchOps: ReadonlyArray<CablesSubPatchOpSpec>
  readonly primaryOpInstanceId: string | null
  readonly opInstanceIds: ReadonlyArray<string>
  readonly exposedPorts: Record<string, { instanceId: string; portName: string }>
  readonly exportedAt: string
}

/** Explicit bridge transfer policy between a cables patch region and a luma GPU region (LC-AC-03). */
export interface CablesLumaBridgeTransfer {
  readonly direction: 'cables-to-luma' | 'luma-to-cables'
  readonly mechanism: 'explicit-typed-copy'
  readonly sharedDeviceClaimed: false
  readonly bytesCopied: number
  readonly portName: string
  readonly timestamp: number
}

function compileAndRegisterOp(spec: CablesCustomOpSpec): void {
  const { source, opName, opId } = spec
  // Compile once to catch syntax errors before registering on CABLES.OPS
  const compiledBody = new Function('op', 'CABLES', source) as (
    op: Op,
    cablesGlobal: typeof CABLES,
  ) => void

  class TheoremCustomCablesOp extends Op {
    constructor(patch: Patch, objName: string, id?: string | null) {
      super(patch, objName, id)
      compiledBody(this, CABLES)
    }
  }

  CABLES.OPS[opId] = {
    objName: opName,
    f: TheoremCustomCablesOp,
  }
}

function compileAndRegisterSubPatchOp(spec: CablesSubPatchOpSpec): void {
  for (const dep of spec.dependencies) {
    compileAndRegisterOp(dep)
  }

  class TheoremSubPatchOp extends Op {
    private readonly innerPatch: Patch
    constructor(patch: Patch, objName: string, id?: string | null) {
      super(patch, objName, id)
      this.innerPatch = new Patch({ silent: true, doRequestAnimation: false })
      this.innerPatch.deSerialize(structuredClone(spec.innerPatch))

      const outPorts = new Map<string, ReturnType<Op['outNumber']>>()
      for (const outDef of spec.outputPorts) {
        outPorts.set(outDef.name, this.outNumber(outDef.name, 0))
      }

      const syncOutputs = () => {
        for (const outDef of spec.outputPorts) {
          const innerOp = this.innerPatch.getOpById(outDef.sourceOpId)
          const innerPort = innerOp?.getPortByName(outDef.sourcePort)
          const outerOut = outPorts.get(outDef.name)
          if (innerPort && outerOut) {
            outerOut.set(innerPort.get())
          }
        }
      }

      for (const inDef of spec.inputPorts) {
        const outerIn = this.inFloat(inDef.name, inDef.defaultValue ?? 0)
        const applyInput = () => {
          const innerOp = this.innerPatch.getOpById(inDef.targetOpId)
          const innerPort = innerOp?.getPortByName(inDef.targetPort)
          if (innerPort) {
            innerPort.set(outerIn.get())
          }
          syncOutputs()
        }
        outerIn.onChange = applyInput
        applyInput()
      }

      this.onDelete = () => {
        this.innerPatch.dispose()
      }
    }
  }

  CABLES.OPS[spec.opId] = {
    objName: spec.opName,
    f: TheoremSubPatchOp,
  }
}

/**
 * Host wrapper around a REAL `CABLES.Patch` instance from the pinned cables.gl
 * core runtime (`8b26a411f43405e5f7a5b205eee07f599baaaf27`).
 */
export class CablesPatchHost {
  readonly patch: Patch
  private readonly customOps = new Map<string, CablesCustomOpSpec>()
  private readonly subPatchOps = new Map<string, CablesSubPatchOpSpec>()
  private readonly exposedPorts = new Map<string, { instanceId: string; portName: string }>()
  private primaryInstanceId: string | null = null
  private paused = false
  private disposed = false
  private readonly bridgeTransfers: Array<CablesLumaBridgeTransfer> = []

  constructor(config?: Record<string, unknown>) {
    this.patch = new Patch({
      silent: true,
      doRequestAnimation: false,
      ...(config ?? {}),
    })
  }

  get isPaused(): boolean {
    return this.paused
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  /**
   * Registers an authored custom cables operator from exact source text and
   * compiles it against the pinned `CABLES.Op` API.
   */
  async registerCustomOp(given: {
    opName: string
    source: string
    opId?: string
    license?: string
  }): Promise<CablesCustomOpSpec> {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    const sourceSha256 = (
      await digestBytes(new TextEncoder().encode(given.source))
    ).replace(/^sha256:/, '')
    const opId = given.opId ?? `theorem-op-${sourceSha256.slice(0, 16)}`
    const spec: CablesCustomOpSpec = {
      opId,
      opName: given.opName,
      source: given.source,
      sourceSha256,
      license: given.license ?? 'MIT',
    }
    compileAndRegisterOp(spec)
    this.customOps.set(opId, spec)
    return spec
  }

  /**
   * Synchronous custom-op registration for deterministic procedural graph
   * evaluation cycles where awaiting Web Crypto is unnecessary.
   */
  registerCustomOpSync(given: {
    opName: string
    source: string
    opId?: string
    license?: string
  }): CablesCustomOpSpec {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    let hash = 2166136261
    for (let i = 0; i < given.source.length; i++) {
      hash ^= given.source.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    const hex = (hash >>> 0).toString(16).padStart(8, '0')
    const opId = given.opId ?? `theorem-op-sync-${hex}`
    const spec: CablesCustomOpSpec = {
      opId,
      opName: given.opName,
      source: given.source,
      sourceSha256: `fnv1a32:${hex}`,
      license: given.license ?? 'MIT',
    }
    compileAndRegisterOp(spec)
    this.customOps.set(opId, spec)
    return spec
  }

  /** Adds a registered op to the real `CABLES.Patch` and returns its live `Op` instance. */
  addOp(opId: string, instanceId?: string): Op {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    const op = this.patch.addOp(opId, {}, instanceId ?? null)
    if (!op) {
      throw refuse('cables-op-create-failed', `Failed to instantiate cables op "${opId}".`)
    }
    if (!this.primaryInstanceId) this.primaryInstanceId = op.id
    return op
  }

  /** Links two real ops inside the `CABLES.Patch`. */
  link(fromInstanceId: string, fromPort: string, toInstanceId: string, toPort: string): void {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    const op1 = this.patch.getOpById(fromInstanceId)
    const op2 = this.patch.getOpById(toInstanceId)
    if (!op1 || !op2) {
      throw refuse('unknown-op', `Cannot link missing op instance: ${fromInstanceId} -> ${toInstanceId}.`)
    }
    const link = this.patch.link(op1, fromPort, op2, toPort)
    if (!link) {
      throw refuse('cables-link-failed', `Failed to link ${fromInstanceId}.${fromPort} -> ${toInstanceId}.${toPort}.`)
    }
  }

  /** Exposes an op port under a stable public semantic name for shared Theorem operations. */
  exposePort(publicName: string, instanceId: string, portName: string): void {
    this.exposedPorts.set(publicName, { instanceId, portName })
  }

  private resolvePortTarget(port: string, instanceId?: string): { op: Op; portName: string } {
    if (instanceId) {
      const op = this.patch.getOpById(instanceId)
      if (!op) throw refuse('unknown-op', `Op instance "${instanceId}" not found.`)
      return { op, portName: port }
    }
    const exposed = this.exposedPorts.get(port)
    if (exposed) {
      const op = this.patch.getOpById(exposed.instanceId)
      if (!op) throw refuse('unknown-op', `Exposed op instance "${exposed.instanceId}" not found.`)
      return { op, portName: exposed.portName }
    }
    if (this.primaryInstanceId) {
      const op = this.patch.getOpById(this.primaryInstanceId)
      if (op) return { op, portName: port }
    }
    throw refuse('unknown-port', `Port "${port}" could not be resolved on any cables op.`)
  }

  /** Sets a typed port on a live cables Op (triggers real cables `onChange` propagation). */
  setPort(port: string, value: unknown, instanceId?: string): void {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    const { op, portName } = this.resolvePortTarget(port, instanceId)
    const cablesPort = op.getPortByName(portName)
    if (!cablesPort) {
      throw refuse('unknown-port', `Cables op "${op.objName}" has no port "${portName}".`)
    }
    cablesPort.set(value)
  }

  /** Reads the live output value directly from the real cables Op port. */
  readPort(port: string, instanceId?: string): { value: unknown; opInstanceId: string; portName: string } {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    const { op, portName } = this.resolvePortTarget(port, instanceId)
    const cablesPort = op.getPortByName(portName)
    if (!cablesPort) {
      throw refuse('unknown-port', `Cables op "${op.objName}" has no port "${portName}".`)
    }
    return { value: cablesPort.get(), opInstanceId: op.id, portName }
  }

  /**
   * Extracts a reusable native SubPatchOp from this patch's current serialized
   * graph so a second distinct patch can instantiate it cleanly (LC-AC-03).
   */
  extractSubPatchOp(given: {
    opId: string
    opName: string
    inputPorts: CablesSubPatchOpSpec['inputPorts']
    outputPorts: CablesSubPatchOpSpec['outputPorts']
    license?: string
  }): CablesSubPatchOpSpec {
    const innerPatch = this.patch.serialize({ asObject: true }) as SerializedCablesPatch
    const spec: CablesSubPatchOpSpec = {
      opId: given.opId,
      opName: given.opName,
      inputPorts: given.inputPorts.map((p) => ({ ...p })),
      outputPorts: given.outputPorts.map((p) => ({ ...p })),
      innerPatch: structuredClone(innerPatch),
      dependencies: [...this.customOps.values()].map((c) => ({ ...c })),
      license: given.license ?? 'MIT',
    }
    compileAndRegisterSubPatchOp(spec)
    this.subPatchOps.set(spec.opId, spec)
    return spec
  }

  /** Registers an extracted SubPatchOp into this host so another patch can instantiate it. */
  registerSubPatchOp(spec: CablesSubPatchOpSpec): void {
    compileAndRegisterSubPatchOp(spec)
    this.subPatchOps.set(spec.opId, structuredClone(spec))
    for (const dep of spec.dependencies) {
      this.customOps.set(dep.opId, { ...dep })
    }
  }

  /** Records an explicit typed copy transfer between cables and luma regions (no false zero-copy claim). */
  recordBridgeTransfer(
    direction: CablesLumaBridgeTransfer['direction'],
    portName: string,
    bytesCopied: number,
  ): CablesLumaBridgeTransfer {
    const entry: CablesLumaBridgeTransfer = {
      direction,
      mechanism: 'explicit-typed-copy',
      sharedDeviceClaimed: false,
      bytesCopied,
      portName,
      timestamp: Date.now(),
    }
    this.bridgeTransfers.push(entry)
    return entry
  }

  getBridgeTransfers(): ReadonlyArray<CablesLumaBridgeTransfer> {
    return this.bridgeTransfers.map((t) => ({ ...t }))
  }

  /**
   * Serializes the REAL cables patch + exact authored custom op sources +
   * SubPatchOps + pinned runtime provenance closure (LC-AC-03, LC-AC-08, LC-AC-16).
   */
  exportNative(): CablesNativeExportPackage {
    if (this.disposed) throw refuse('disposed', 'CablesPatchHost is disposed.')
    const serialized = this.patch.serialize({ asObject: true }) as SerializedCablesPatch
    const exposed: Record<string, { instanceId: string; portName: string }> = {}
    for (const [k, v] of this.exposedPorts) exposed[k] = { ...v }
    return {
      schema: 'theorem.cables-native/1',
      runtimePackage: 'cables',
      runtimePin: CABLES_RUNTIME_PIN,
      patch: structuredClone(serialized),
      customOps: [...this.customOps.values()].map((c) => ({ ...c })),
      subPatchOps: [...this.subPatchOps.values()].map((s) => structuredClone(s)),
      primaryOpInstanceId: this.primaryInstanceId,
      opInstanceIds: this.patch.ops.map((o) => o.id),
      exposedPorts: exposed,
      exportedAt: new Date().toISOString(),
    }
  }

  /**
   * Imports a `CablesNativeExportPackage` into a brand-new independent
   * `CABLES.Patch` instance, compiling all custom ops from their exact preserved
   * source and restoring all serialized port values and links.
   */
  static importNative(pkg: CablesNativeExportPackage): CablesPatchHost {
    if (pkg.schema !== 'theorem.cables-native/1' || pkg.runtimePackage !== 'cables') {
      throw refuse('invalid-cables-package', 'Unsupported cables native package schema.')
    }
    const host = new CablesPatchHost()
    for (const opSpec of pkg.customOps) {
      compileAndRegisterOp(opSpec)
      host.customOps.set(opSpec.opId, { ...opSpec })
    }
    for (const subSpec of pkg.subPatchOps) {
      compileAndRegisterSubPatchOp(subSpec)
      host.subPatchOps.set(subSpec.opId, structuredClone(subSpec))
    }
    host.patch.deSerialize(structuredClone(pkg.patch))
    host.primaryInstanceId = pkg.primaryOpInstanceId ?? host.patch.ops[0]?.id ?? null
    for (const [pubName, target] of Object.entries(pkg.exposedPorts)) {
      host.exposedPorts.set(pubName, { ...target })
    }
    // Re-trigger change listeners for restored port values so outputs reflect saved state
    for (const opData of pkg.patch.ops ?? []) {
      const liveOp = host.patch.getOpById(opData.id)
      if (!liveOp) continue
      for (const pIn of opData.portsIn ?? []) {
        if (pIn.value !== undefined) {
          liveOp.getPortByName(pIn.name)?.set(pIn.value)
        }
      }
    }
    return host
  }

  pause(): void {
    if (this.disposed) return
    this.paused = true
    this.patch.pause()
  }

  resume(): void {
    if (this.disposed) return
    this.paused = false
    this.patch.resume()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.patch.dispose()
    this.exposedPorts.clear()
  }
}

export { CABLES, Patch, Op }
