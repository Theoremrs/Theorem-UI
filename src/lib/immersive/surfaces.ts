// SOURCING: zod (every frame request is parsed strictly before use) and
// crypto.getRandomValues (handles). CONTRACTS.md C3,
// `theorem.immersive-surfaces/1`: the host side of `surfaces.declare`,
// `surfaces.update` and `surfaces.release`. One broker per mounted
// publication frame; there is no global registry. The frame names slots and
// kinds; the host decides what mounts and hands back an opaque, epoch-scoped
// handle that it alone can resolve. A frame never receives, and cannot name,
// a thread, branch, workspace, tenant or principal ID: strict schemas refuse
// any key the contract does not list.
//
// Decisions the contract leaves open, taken here:
// - A declare is the frame's whole layout for the epoch. A name declared again
//   with the same kind keeps its handle (its draft, selection and stream stay
//   with it); a name left out is released; a changed kind is a new handle.
// - `requires` names operations; one the grants do not list refuses the slot
//   with `surface_not_granted`. No `grants.operations` grants none.
// - Any epoch but the current one is `surface_epoch_stale`.
// - Update and release of a name that is not mounted answer `not-mounted`.
import { z } from 'zod'
import { deepFreeze, isRecord, issueLines, jsonBytes } from './bounds'

export const IMMERSIVE_SURFACES_SCHEMA = 'theorem.immersive-surfaces/1'
export const IMMERSIVE_SURFACES_VERSION = 1
export const SURFACE_KINDS = [
  'thread',
  'composer',
  'xanadu-branch',
  'artifact-inspect',
  // A part the publication carries (a `model/x-featurescript` script element
  // named by the slot's `part`), run and drawn by the host's own CADrs kernel.
  'cad-part',
] as const
export type SurfaceKind = (typeof SURFACE_KINDS)[number]
export const MAX_SURFACE_SLOTS = 16
export const MAX_SURFACE_MESSAGE_BYTES = 16 * 1024

export const SURFACE_REFUSALS = [
  'surface_not_granted',
  'surface_kind_unsupported',
  'surface_version_unsupported',
  'surface_message_invalid',
  'surface_epoch_stale',
] as const
export type SurfaceRefusalCode = (typeof SURFACE_REFUSALS)[number]

export const SLOT_NAME = /^[a-z][a-z0-9-]{0,31}$/
const OPERATION_NAME = /^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31}){0,3}$/

const extent = z.number().nonnegative()

export const SurfaceBoundsSchema = z.strictObject({
  x: extent,
  y: extent,
  width: extent,
  height: extent,
  unit: z.enum(['viewport', 'px']),
})
export type SurfaceBounds = Readonly<z.infer<typeof SurfaceBoundsSchema>>

export const SurfaceAnchorSchema = z.strictObject({
  mode: z.enum(['pinned', 'scene']),
  worldPoint: z.tuple([z.number(), z.number(), z.number()]).optional(),
})

const slotFields = {
  name: z.string().regex(SLOT_NAME),
  bounds: SurfaceBoundsSchema,
  anchor: SurfaceAnchorSchema.optional(),
  requires: z.array(z.string().regex(OPERATION_NAME)).max(8).optional(),
  /** For a `cad-part` slot: which part of the publication's own source it shows. */
  part: z.string().regex(SLOT_NAME).optional(),
}

/** A slot as an author declares it. */
export const SlotDeclarationSchema = z.strictObject({
  ...slotFields,
  kind: z.enum(SURFACE_KINDS),
})
export type SlotDeclaration = z.infer<typeof SlotDeclarationSchema>

/** The same shape with any kind text, so an unknown kind refuses one slot rather than the message. */
const WireSlot = z.strictObject({
  ...slotFields,
  kind: z.string().min(1).max(64),
})

const DeclareParams = z.strictObject({
  version: z.literal(IMMERSIVE_SURFACES_VERSION),
  slots: z.array(WireSlot).max(MAX_SURFACE_SLOTS),
})
const epochField = z.int().nonnegative()
const UpdateParams = z.strictObject({
  epoch: epochField,
  name: z.string().regex(SLOT_NAME),
  bounds: SurfaceBoundsSchema,
})
const ReleaseParams = z.strictObject({
  epoch: epochField,
  name: z.string().regex(SLOT_NAME),
})

export interface SurfaceRefusal {
  ok: false
  code: SurfaceRefusalCode
  message: string
}

export interface DeclaredSlot {
  name: string
  handle?: string
  status: 'mounted' | 'refused'
  reason?: SurfaceRefusalCode
}

export type DeclareOutcome =
  | { ok: true; result: { epoch: number; slots: ReadonlyArray<DeclaredSlot> } }
  | SurfaceRefusal
export type UpdateOutcome =
  { ok: true; result: { status: 'updated' | 'not-mounted' } } | SurfaceRefusal
export type ReleaseOutcome =
  { ok: true; result: { status: 'released' | 'not-mounted' } } | SurfaceRefusal

/** A mounted slot as only the host sees it. The host maps `handle` to an instance it owns. */
export interface SurfaceSlot {
  handle: string
  epoch: number
  name: string
  kind: SurfaceKind
  bounds: SurfaceBounds
  anchor?: Readonly<z.infer<typeof SurfaceAnchorSchema>>
  requires?: ReadonlyArray<string>
  part?: string
}

export interface SurfaceGrants {
  surfaces: ReadonlyArray<SurfaceKind>
  operations?: ReadonlyArray<string>
}

export interface SurfaceBrokerOptions {
  grants: SurfaceGrants
  epoch: number
  /**
   * Mints a handle. Defaults to 128 random bits; a test may pass a
   * deterministic one. A mint that returns no fresh handle in eight tries is a
   * host bug, and declare throws.
   */
  mint?: () => string
}

export interface SurfaceBroker {
  /** `surfaces.declare`, from the frame. Never throws on what the frame sends. */
  declare: (params: unknown) => DeclareOutcome
  /** `surfaces.update`, from the frame. Never throws on what the frame sends. */
  update: (params: unknown) => UpdateOutcome
  /** `surfaces.release`, from the frame. Never throws on what the frame sends. */
  release: (params: unknown) => ReleaseOutcome
  /** Host only: the slot a handle names in the current epoch. */
  resolve: (handle: string) => SurfaceSlot | undefined
  /** Host only: every mounted slot, in declaration order. */
  mounted: () => ReadonlyArray<SurfaceSlot>
  /** Host only: starts a new epoch. Every handle issued before it stops resolving. */
  nextEpoch: () => number
  epoch: () => number
}

/** 128 bits from the platform's CSPRNG, as hex; derived from nothing. */
export function mintSurfaceHandle(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return `surf_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

const refusal = (
  code: SurfaceRefusalCode,
  message: string,
): SurfaceRefusal => ({ ok: false, code, message })

/** Checks size and shape before anything is read from a frame message. */
function admit(params: unknown): SurfaceRefusal | null {
  const bytes = jsonBytes(params)
  if (
    bytes === null ||
    bytes > MAX_SURFACE_MESSAGE_BYTES ||
    !isRecord(params)
  ) {
    return refusal(
      'surface_message_invalid',
      `a surfaces message is a JSON object of at most ${MAX_SURFACE_MESSAGE_BYTES} bytes`,
    )
  }
  return null
}

const invalid = (
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
) => refusal('surface_message_invalid', issueLines(issues).join('; '))

export function createSurfaceBroker(
  options: SurfaceBrokerOptions,
): SurfaceBroker {
  const grants = z
    .strictObject({
      surfaces: z.array(z.enum(SURFACE_KINDS)),
      operations: z.array(z.string().regex(OPERATION_NAME)).optional(),
    })
    .parse(options.grants)
  const granted = new Set<SurfaceKind>(grants.surfaces)
  const grantedOperations = new Set(grants.operations ?? [])
  const mint = options.mint ?? mintSurfaceHandle
  let epoch = epochField.parse(options.epoch)
  /** Mounted slots of the current epoch, by name, in declaration order. */
  let slots = new Map<string, SurfaceSlot>()
  let byHandle = new Map<string, SurfaceSlot>()
  /** Every handle ever issued, so none is issued twice, in any epoch. */
  const issued = new Set<string>()

  const freshHandle = (): string => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const handle = mint()
      if (handle.length > 0 && handle.length <= 256 && !issued.has(handle)) {
        issued.add(handle)
        return handle
      }
    }
    throw new Error('The surface handle mint returned no fresh handle.')
  }

  const refuseSlot = (
    slot: z.infer<typeof WireSlot>,
  ): SurfaceRefusalCode | null => {
    if (!(SURFACE_KINDS as ReadonlyArray<string>).includes(slot.kind))
      return 'surface_kind_unsupported'
    if (!granted.has(slot.kind as SurfaceKind)) return 'surface_not_granted'
    if (slot.requires?.some((operation) => !grantedOperations.has(operation)))
      return 'surface_not_granted'
    // A part slot names the part it shows; any other kind names none.
    if ((slot.kind === 'cad-part') !== (slot.part !== undefined))
      return 'surface_message_invalid'
    return null
  }

  const declare = (params: unknown): DeclareOutcome => {
    const inadmissible = admit(params)
    if (inadmissible) return inadmissible
    if (
      isRecord(params) &&
      'version' in params &&
      params.version !== IMMERSIVE_SURFACES_VERSION
    ) {
      return refusal(
        'surface_version_unsupported',
        `version ${JSON.stringify(params.version)} is not ${IMMERSIVE_SURFACES_VERSION}`,
      )
    }
    const parsed = DeclareParams.safeParse(params)
    if (!parsed.success) return invalid(parsed.error.issues)
    const names = new Set<string>()
    for (const slot of parsed.data.slots) {
      if (names.has(slot.name)) {
        return refusal(
          'surface_message_invalid',
          `slot "${slot.name}" is declared twice`,
        )
      }
      names.add(slot.name)
    }

    const nextSlots = new Map<string, SurfaceSlot>()
    const declared: Array<DeclaredSlot> = []
    for (const slot of parsed.data.slots) {
      const reason = refuseSlot(slot)
      if (reason) {
        declared.push({ name: slot.name, status: 'refused', reason })
        continue
      }
      const kind = slot.kind as SurfaceKind
      const previous = slots.get(slot.name)
      const record: SurfaceSlot = deepFreeze({
        handle: previous?.kind === kind ? previous.handle : freshHandle(),
        epoch,
        name: slot.name,
        kind,
        bounds: slot.bounds,
        ...(slot.anchor ? { anchor: slot.anchor } : {}),
        ...(slot.requires ? { requires: slot.requires } : {}),
        ...(slot.part ? { part: slot.part } : {}),
      })
      nextSlots.set(slot.name, record)
      declared.push({
        name: slot.name,
        handle: record.handle,
        status: 'mounted',
      })
    }
    slots = nextSlots
    byHandle = new Map(
      [...nextSlots.values()].map((slot) => [slot.handle, slot]),
    )
    return { ok: true, result: deepFreeze({ epoch, slots: declared }) }
  }

  const stale = (requested: number): SurfaceRefusal | null =>
    requested === epoch
      ? null
      : refusal(
          'surface_epoch_stale',
          `epoch ${requested} is not the current epoch ${epoch}`,
        )

  const update = (params: unknown): UpdateOutcome => {
    const inadmissible = admit(params)
    if (inadmissible) return inadmissible
    const parsed = UpdateParams.safeParse(params)
    if (!parsed.success) return invalid(parsed.error.issues)
    const outdated = stale(parsed.data.epoch)
    if (outdated) return outdated
    const previous = slots.get(parsed.data.name)
    if (!previous) return { ok: true, result: { status: 'not-mounted' } }
    const record: SurfaceSlot = deepFreeze({
      ...previous,
      bounds: parsed.data.bounds,
    })
    slots.set(record.name, record)
    byHandle.set(record.handle, record)
    return { ok: true, result: { status: 'updated' } }
  }

  const release = (params: unknown): ReleaseOutcome => {
    const inadmissible = admit(params)
    if (inadmissible) return inadmissible
    const parsed = ReleaseParams.safeParse(params)
    if (!parsed.success) return invalid(parsed.error.issues)
    const outdated = stale(parsed.data.epoch)
    if (outdated) return outdated
    const previous = slots.get(parsed.data.name)
    if (!previous) return { ok: true, result: { status: 'not-mounted' } }
    slots.delete(previous.name)
    byHandle.delete(previous.handle)
    return { ok: true, result: { status: 'released' } }
  }

  return {
    declare,
    update,
    release,
    resolve: (handle) => byHandle.get(handle),
    mounted: () => Object.freeze([...slots.values()]),
    nextEpoch: () => {
      epoch += 1
      slots = new Map()
      byHandle = new Map()
      return epoch
    },
    epoch: () => epoch,
  }
}
