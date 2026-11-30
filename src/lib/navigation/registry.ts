// SOURCING: zustand, in the shape of the Pages module catalog
// (src/lib/modules/registry.ts) and the file handler registry: a contribution
// registers and gets back its removal, and whatever is open re-renders. No
// sidebar library models contributions per application with personal
// placement, so the catalog and its resolver (./resolve) are hand-rolled.
import type { ComponentType, ReactNode } from 'react'
import { create } from 'zustand'

/** What a module is for, which decides how the shell may group and describe it. */
export type NavRole =
  | 'create'
  | 'destinations'
  | 'objects'
  | 'activity'
  | 'history'
  | 'utility'
  | 'view'

/** One placed module, as the person's composition (or a default) keeps it. */
export type ModuleInstance = {
  /** Stable placed identity; a module placed twice has two. */
  id: string
  /** The contributed module it shows. */
  module: string
  /**
   * The module's name when it was placed, so a placement whose module has
   * gone can still say what it was. A display copy, never the module's data.
   */
  label?: string
  hidden?: boolean
  config?: Readonly<Record<string, unknown>>
}

/** What a module's view receives from the compositor. */
export type NavModuleProps = {
  instance: ModuleInstance
  /** The composition it is placed in (an application, or the files view). */
  composition: string
  config: Readonly<Record<string, unknown>>
}

/** A setting the module offers in the customize menu. */
export type NavModuleOption = {
  key: string
  label: string
  choices: ReadonlyArray<{ value: string; label: string }>
  default: string
}

export type NavModule = {
  id: string
  label: string
  /** The provider that contributed it (a NavProvider id). */
  provider: string
  role: NavRole
  /** The compositions it may be placed in; '*' is any. */
  scopes: readonly string[] | '*'
  /** Takes the height the other modules leave (a long list). */
  grow?: boolean
  /** Sits under the scrolling body, as the Librarian does. */
  placement?: 'body' | 'footer'
  options?: readonly NavModuleOption[]
  Component: ComponentType<NavModuleProps>
}

/**
 * Who contributes modules. Its scope wraps every module of a composition once,
 * so modules of one provider share a query, a drag or a selection without the
 * compositor knowing what they share.
 */
export type NavProvider = {
  id: string
  label: string
  Scope?: ComponentType<{ composition: string; children: ReactNode }>
}

/** What the header's search offers: its scope is in its label. */
export type NavSearch = {
  label: string
  Component: ComponentType<{
    query: string
    onQueryChange: (query: string) => void
    onDone: () => void
  }>
}

/**
 * An application's default navigation: its header and the modules it opens
 * with until the person changes them.
 */
export type NavComposition = {
  id: string
  label: string
  /** The header's identity (a workspace or project menu); the label otherwise. */
  Title?: ComponentType
  search?: NavSearch
  /** Its one view draws its own header (a panel kept whole), with NavHeaderControls in it. */
  ownHeader?: boolean
  /** Header controls the application adds beside its title (a wider search). */
  Actions?: ComponentType
  /** Providers whose scope wraps the header too, whatever modules are placed. */
  providers?: readonly string[]
  /** Stays mounted while another composition shows, so its search, scroll and open branches survive. */
  keepMounted?: boolean
  modules: readonly ModuleInstance[]
}

type Catalog = {
  providers: readonly NavProvider[]
  modules: readonly NavModule[]
  compositions: readonly NavComposition[]
}

export const useNavigationCatalog = create<Catalog>()(() => ({
  providers: [],
  modules: [],
  compositions: [],
}))

function register<TKey extends keyof Catalog>(
  key: TKey,
  entry: Catalog[TKey][number],
): () => void {
  useNavigationCatalog.setState((catalog) => {
    const list: ReadonlyArray<{ id: string }> = catalog[key]
    const at = list.findIndex((item) => item.id === entry.id)
    return { [key]: at < 0 ? [...list, entry] : list.with(at, entry) }
  })
  return () =>
    useNavigationCatalog.setState((catalog) => {
      const list: ReadonlyArray<unknown> = catalog[key]
      return { [key]: list.filter((item) => item !== entry) }
    })
}

/** Adds a provider, replacing one with the same id. Returns its removal. */
export const registerNavProvider = (provider: NavProvider) =>
  register('providers', provider)
/** Adds a module, replacing one with the same id. Returns its removal. */
export const registerNavModule = (module: NavModule) =>
  register('modules', module)
/** Adds a composition, replacing one with the same id. Returns its removal. */
export const registerComposition = (composition: NavComposition) =>
  register('compositions', composition)

export const placeable = (module: NavModule, composition: string) =>
  module.scopes === '*' || module.scopes.includes(composition)
