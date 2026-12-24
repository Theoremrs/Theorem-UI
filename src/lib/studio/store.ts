// SOURCING: lib/theorem/artifact-store.ts: content-addressed blobs and a
// source head that is moved only from the revision it is known to be at. An
// interface is two immutable blobs, its `.op` source and the record naming it,
// and one head. A page or a panel names the record it shows by digest, so a
// later save changes nothing that already runs until it is moved on purpose.
import { z } from 'zod'
import { ArtifactRefused, artifactStore } from '@/lib/theorem/artifact-store'
import type { ArtifactStore } from '@/lib/theorem/artifact-store'
import { subscribeSessionOwner } from '@/lib/theorem/client'
import { INTERFACE_SCHEMA, studioBindings } from './contract'
import type { StudioBindings } from './contract'
import { DESIGN_MEDIA_TYPE, designText, readDesign } from './design'
import type { StudioInterface } from './interface'
import { bindingsOf } from './interface'
import { PLAN_SCHEMA, compilePlan } from './plan'
import type { RenderPlan } from './plan'

/** The renderers a stored plan was made for. */
export const DOM_RENDERER = 'theorem.dom/1'
export const INTERFACE_MEDIA_TYPE = 'application/vnd.theorem.studio-interface+json'

const record = z.looseObject({
  schema: z.literal(INTERFACE_SCHEMA),
  title: z.string().min(1).max(120),
  bindings: studioBindings,
  /** Derived from the design; kept so a page draws it without reading the source. */
  plan: z.looseObject({ schema: z.literal(PLAN_SCHEMA) }),
  designMediaType: z.literal(DESIGN_MEDIA_TYPE),
  renderers: z.array(z.string()),
  /** The record this one was made from. */
  parent: z.string().optional(),
})

/** What draws and runs an interface: no design source, and nothing of the editor. */
export interface StoredInterface {
  digest: string
  title: string
  bindings: StudioBindings
  plan: RenderPlan
  parent?: string
}

/** Where a saved interface stands: its head's revision and the record it names. */
export interface SavedAt {
  revision: string
  digest: string
}

/** Someone saved it since: `current` is what is there, and nothing was written over it. */
export class InterfaceConflict extends Error {
  constructor(readonly current: SavedAt) {
    super('This interface was changed somewhere else since you opened it.')
    this.name = 'InterfaceConflict'
  }
}

type Digest = `sha256:${string}`
const headId = (id: string) => `studio.interface.${id}`
export const newInterfaceId = () => crypto.randomUUID()

export function interfaceStore(artifacts: ArtifactStore = artifactStore()) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const head = async (id: string): Promise<SavedAt | undefined> => {
    try {
      const found = await artifacts.sourceHead(headId(id))
      return found.target.kind === 'blob' && !found.retired
        ? { revision: found.revision, digest: found.target.digest }
        : undefined
    } catch (error) {
      if (error instanceof ArtifactRefused && error.status === 404) return undefined
      throw error
    }
  }

  return {
    head,
    /** The record `digest` names, for showing and running. */
    async read(digest: string): Promise<StoredInterface> {
      const text = decoder.decode(await artifacts.blob(digest as Digest))
      const parsed = record.safeParse(JSON.parse(text))
      if (!parsed.success)
        throw new Error('This saved interface cannot be read by this version.')
      const { title, bindings, plan, parent } = parsed.data
      return { digest, title, bindings, plan: plan as unknown as RenderPlan, parent }
    },
    /** The interface as it is edited: the record with its design source. */
    async edit(stored: StoredInterface): Promise<StudioInterface> {
      const { bindings, title } = stored
      const source = await artifacts.blob(bindings.design.source as Digest)
      return {
        title,
        design: readDesign(decoder.decode(source)),
        artboard: bindings.design.artboard,
        program: bindings.program,
        controls: bindings.controls,
      }
    },
    /**
     * Saves over `base`, the head this was opened from, or as a new interface
     * without one. The plan is compiled first, so a design a page could not
     * draw is refused before anything is written.
     */
    async save(id: string, held: StudioInterface, base?: SavedAt): Promise<SavedAt> {
      const draft = bindingsOf(held, `sha256:${'0'.repeat(64)}`)
      const plan = compilePlan(held.design, draft)
      const design = await artifacts.putBlob(encoder.encode(designText(held.design)))
      const bindings = studioBindings.parse(bindingsOf(held, design.digest))
      const { digest } = await artifacts.putBlob(
        encoder.encode(
          JSON.stringify({
            schema: INTERFACE_SCHEMA,
            title: held.title,
            bindings,
            plan,
            designMediaType: DESIGN_MEDIA_TYPE,
            renderers: [DOM_RENDERER],
            ...(base && { parent: base.digest }),
          }),
        ),
      )
      try {
        const moved = await artifacts.putSourceHead({
          headId: headId(id),
          ...(base && { expectedRevision: base.revision }),
          target: { kind: 'blob', digest },
          mediaType: INTERFACE_MEDIA_TYPE,
        })
        return { revision: moved.revision, digest }
      } catch (error) {
        if (!(error instanceof ArtifactRefused) || error.status !== 409) throw error
        const current = await head(id)
        // The answer to this same save was lost: it is there, and it is ours.
        if (current?.digest === digest) return current
        if (current) throw new InterfaceConflict(current)
        throw error
      }
    },
  }
}

export type InterfaceStore = ReturnType<typeof interfaceStore>

/** Work not saved yet, kept on this device so a reload or a lost editor returns it. */
export interface InterfaceDraft {
  held: StudioInterface
  base?: SavedAt
  at: number
}

const DRAFTS = 'theorem.studio.draft.'

/** This window, through its reloads: two windows on one interface keep a draft each. */
function windowId(): string {
  const key = 'theorem.studio.window'
  try {
    const held = sessionStorage.getItem(key) ?? crypto.randomUUID()
    sessionStorage.setItem(key, held)
    return held
  } catch {
    return 'window'
  }
}

/**
 * Who is signed in, as their work is kept under. What one person left unsaved here is
 * never offered to the next one at this browser. A session that could not be read again
 * is still theirs: signing out loads the page anew.
 */
let person = 'nobody'
let hadOwner = false
subscribeSessionOwner((owner) => {
  if (owner) {
    hadOwner = true
    person = encodeURIComponent(`${owner.tenantId}/${owner.personKey ?? owner.principalId}`)
  } else if (hadOwner) {
    hadOwner = false
    person = 'nobody'
  }
})

const draftKey = (id: string, owner = windowId()) => `${DRAFTS}${person}/${id}/${owner}`

function readDraft(key: string): InterfaceDraft | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as InterfaceDraft | null
    if (!kept) return undefined
    return { ...kept, held: { ...kept.held, design: readDesign(designText(kept.held.design)) } }
  } catch {
    return undefined
  }
}

export const interfaceDrafts = {
  keep(id: string, draft: Omit<InterfaceDraft, 'at'>) {
    try {
      localStorage.setItem(draftKey(id), JSON.stringify({ ...draft, at: Date.now() }))
      return true
    } catch {
      // No room, or no storage: the caller says the draft is not kept.
      return false
    }
  },
  /** What this window left unsaved. */
  read: (id: string) => readDraft(draftKey(id)),
  drop: (id: string, owner?: string) => localStorage.removeItem(draftKey(id, owner)),
  /** What other windows left unsaved, newest first: offered to the person, never taken up unasked. */
  others(id: string): Array<InterfaceDraft & { owner: string }> {
    const prefix = draftKey(id, '')
    const mine = windowId()
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix) && key !== `${prefix}${mine}`)
      .flatMap((key) => {
        const draft = readDraft(key)
        return draft ? [{ ...draft, owner: key.slice(prefix.length) }] : []
      })
      .toSorted((a, b) => b.at - a.at)
  },
}

const CANVAS = 'theorem.studio.canvas.'
const canvasKey = (id: string) => `${CANVAS}${person}/${id}/${windowId()}`

/**
 * What the design canvas holds and has not applied, kept so a lost editor or a
 * reload returns it. It is a `.op` source and no draft of the interface: only
 * applying it makes it one.
 */
export const canvasWork = {
  keep(id: string, text: string) {
    try {
      localStorage.setItem(canvasKey(id), text)
      return true
    } catch {
      return false
    }
  },
  read: (id: string) => localStorage.getItem(canvasKey(id)) ?? undefined,
  drop: (id: string) => localStorage.removeItem(canvasKey(id)),
}
