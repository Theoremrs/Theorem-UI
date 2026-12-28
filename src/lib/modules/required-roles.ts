// SOURCING: hand-rolled. Which modules a mode cannot do without, and what may
// stand in for one, are this app's own rules (SPEC-THEOREM-BLOCK-SYSTEM-1.0,
// BS-019). A stand-in is judged by the ports the module already declares, so
// nothing new has to be written in a manifest for it.
import type { LayoutData, PortSpec } from './contract'
import { components, pageComponents, resolveModuleType } from './layout'
import type { ModuleDefinition } from './registry'

type Lookup = (type: string) => ModuleDefinition | undefined

const offers = (has: readonly PortSpec[], needs: readonly PortSpec[]) =>
  needs.every((need) =>
    has.some((port) => port.name === need.name && port.type === need.type),
  )

/**
 * Whether a module of `type` does the job of `role`: it is that module, holds
 * one, or takes and sends everything that one does. A role with no ports has
 * nothing to compare, so only the module itself fills it.
 */
function fills(type: string, role: string, lookup: Lookup): boolean {
  if (resolveModuleType(type) === role) return true
  const module = lookup(type)
  if (!module) return false
  if (
    module.implementation.kind === 'composite' &&
    [...components(module.implementation.content)].some(
      (part) => resolveModuleType(part.type) === role,
    )
  )
    return true
  const wanted = lookup(role)
  if (!wanted) return false
  const needs = [...wanted.actions, ...wanted.events, ...wanted.outputs]
  return (
    needs.length > 0 &&
    offers(module.actions, wanted.actions) &&
    offers(module.events, wanted.events) &&
    offers(module.outputs, wanted.outputs)
  )
}

const filled = (role: string, layout: LayoutData, lookup: Lookup) =>
  [...pageComponents(layout)].some((one) => fills(one.type, role, lookup))

/**
 * The `required` modules `before` had that `after` neither keeps nor replaces.
 * A page that was already without one (saved before it was required) is not
 * held to it, so its other changes still save.
 */
export const removedRoles = (
  required: readonly string[],
  before: LayoutData,
  after: LayoutData,
  lookup: Lookup,
): string[] =>
  required.filter(
    (role) => filled(role, before, lookup) && !filled(role, after, lookup),
  )
