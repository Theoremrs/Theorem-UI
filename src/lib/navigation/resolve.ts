// SOURCING: plain functions over ./registry; the order is the spec's
// (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D5): the person's explicit placement,
// then the application's default, then the shipped fallback.
import { placeable } from './registry'
import type {
  ModuleInstance,
  NavComposition,
  NavModule,
  NavPlacement,
} from './registry'

/** Why a placed module cannot show, kept so the placement can be restored. */
export type Unavailable = 'missing' | 'out-of-scope'

export type ResolvedInstance = ModuleInstance & {
  /** The contributed module, unless it is unavailable. */
  definition?: NavModule
  unavailable?: Unavailable
}

export type ResolvedComposition = {
  id: string
  composition: NavComposition | undefined
  /** Every placed instance in order, hidden ones included. */
  instances: readonly ResolvedInstance[]
  /** Whether the person has changed this composition (Restore applies). */
  customized: boolean
}

/** The shipped fallback: a composition nobody registered shows nothing. */
const FALLBACK: readonly ModuleInstance[] = []

export function resolveComposition(
  id: string,
  compositions: readonly NavComposition[],
  modules: readonly NavModule[],
  override: readonly ModuleInstance[] | undefined,
  knownModules?: readonly string[],
): ResolvedComposition {
  const composition = compositions.find((entry) => entry.id === id)
  let placed = override ?? composition?.modules ?? FALLBACK
  // When the user customized this composition earlier and Theorem later ships
  // a brand-new default module not seen at that time, append it rather than
  // permanently hiding new default sections behind an older snapshot.
  if (override && composition && knownModules) {
    const known = new Set(knownModules)
    const present = new Set(override.map((instance) => instance.module))
    const newcomers = composition.modules.filter(
      (instance) => !known.has(instance.module) && !present.has(instance.module),
    )
    if (newcomers.length > 0) placed = [...override, ...newcomers]
  }
  const instances = placed.map((instance): ResolvedInstance => {
    const definition = modules.find((module) => module.id === instance.module)
    if (!definition) return { ...instance, unavailable: 'missing' }
    if (!placeable(definition, id))
      return { ...instance, unavailable: 'out-of-scope' }
    return { ...instance, definition }
  })
  return { id, composition, instances, customized: override !== undefined }
}

/** Modules that may be added here: in scope, and not placed already. */
export function addable(
  id: string,
  modules: readonly NavModule[],
  placed: readonly ModuleInstance[],
) {
  const taken = new Set(placed.map((instance) => instance.module))
  return modules.filter(
    (module) => placeable(module, id) && !taken.has(module.id),
  )
}

/** A module's options as configured, each falling back to its default. */
export function configOf(
  definition: NavModule | undefined,
  instance: ModuleInstance,
): Readonly<Record<string, unknown>> {
  const defaults = Object.fromEntries(
    (definition?.options ?? []).map((option) => [option.key, option.default]),
  )
  return { ...defaults, ...instance.config }
}

/** Where an instance is drawn: the person's choice when the module offers it, else the module's own place. */
export function placementOf(
  definition: NavModule | undefined,
  instance: ModuleInstance,
): NavPlacement {
  const own = definition?.placement ?? 'body'
  const chosen = instance.placement
  return chosen && (chosen === own || definition?.placements?.includes(chosen))
    ? chosen
    : own
}

/** Edits to a composition, each returning the new explicit placement. */
export const edit = {
  move(
    placed: readonly ModuleInstance[],
    instanceId: string,
    by: -1 | 1,
  ): readonly ModuleInstance[] {
    const from = placed.findIndex((instance) => instance.id === instanceId)
    const to = from + by
    if (from < 0 || to < 0 || to >= placed.length) return placed
    const next = [...placed]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved!)
    return next
  },
  setHidden(
    placed: readonly ModuleInstance[],
    instanceId: string,
    hidden: boolean,
  ): readonly ModuleInstance[] {
    return placed.map((instance) =>
      instance.id === instanceId
        ? hidden
          ? { ...instance, hidden: true }
          : withoutKey(instance, 'hidden')
        : instance,
    )
  },
  configure(
    placed: readonly ModuleInstance[],
    instanceId: string,
    key: string,
    value: unknown,
  ): readonly ModuleInstance[] {
    return placed.map((instance) =>
      instance.id === instanceId
        ? { ...instance, config: { ...instance.config, [key]: value } }
        : instance,
    )
  },
  place(
    placed: readonly ModuleInstance[],
    instanceId: string,
    placement: NavPlacement,
  ): readonly ModuleInstance[] {
    return placed.map((instance) =>
      instance.id === instanceId ? { ...instance, placement } : instance,
    )
  },
  add(
    placed: readonly ModuleInstance[],
    module: string,
    label?: string,
  ): readonly ModuleInstance[] {
    const ids = new Set(placed.map((instance) => instance.id))
    let id = module
    for (let n = 2; ids.has(id); n++) id = `${module}#${n}`
    return [...placed, label ? { id, module, label } : { id, module }]
  },
  remove(
    placed: readonly ModuleInstance[],
    instanceId: string,
  ): readonly ModuleInstance[] {
    return placed.filter((instance) => instance.id !== instanceId)
  },
}

function withoutKey<T extends object, TKey extends keyof T>(
  value: T,
  key: TKey,
): Omit<T, TKey> {
  const { [key]: _, ...rest } = value
  return rest
}
