// SOURCING: node:fs; packs the EPG App sources into the App HTML format that
// src/lib/blocks/app-source.ts reads. No upstream packer applies.
//
// What the scripted model sends through native `write_app` and `patch_app` in
// scripts/e2e/expressive-grammar.mjs. Every App here is ordinary authored
// source: the model writes it, the person's page builds and checks it, and the
// store keeps it. Nothing is loaded from a story or a fixture route.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = import.meta.dirname
const read = (name) => readFileSync(join(DIR, name), 'utf8')
// The packer's own provenance line stays out of the App: it is not App source.
const appSource = (name) => read(name).replace(/^\/\/ SOURCING:[^\n]*\n/, '')

export const ATLAS_TITLE = 'Atlas of motion'
export const INSTRUMENT_TITLE = 'Living instrument'

const module = (path, source, entry = false) =>
  `<script type="text/theorem-source" data-path="${path}"${entry ? ' data-entry' : ''}>\n${source}\n</script>`

const page = (title, modules) => `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<style>html, body, #root { margin: 0; width: 100%; height: 100%; overflow: hidden; }</style>
<div id="root"></div>
${modules.join('\n')}
`

/** The Atlas: one module. */
export const atlasHtml = () =>
  page(ATLAS_TITLE, [module('main.tsx', appSource('atlas.tsx'), true)])

/** The Instrument: its construction and the extension seam the agent patches. */
export const instrumentHtml = () =>
  page(INSTRUMENT_TITLE, [
    module('main.tsx', appSource('instrument.tsx'), true),
    module('extensions.ts', appSource('extensions.ts')),
  ])

/**
 * A candidate that does not type-check: the extension list declared as a
 * number. The page must refuse it and the last working revision must stand.
 */
export const BROKEN_EXTENSIONS = `import type { ProceduralWorld } from '@theorem/procedural'

export const EXTENSIONS: ReadonlyArray<(world: ProceduralWorld) => void> = 42
`

/**
 * The durable form of a live extension: the component packages the agent
 * extracted (with their digests, which install verifies again) and the plan it
 * activated, applied by the same owners before the first tick.
 */
export function durableExtensions({ packages, plan, operationKey }) {
  const json = (value) => JSON.stringify(value, null, 2).replace(/<\//g, '<\\/')
  return `import type { ProceduralWorld } from '@theorem/procedural'

type Component = Parameters<ProceduralWorld['installReusableComponent']>[0]
type Plan = Parameters<ProceduralWorld['prepareExtension']>[0]

/** Extracted live from the Atlas; each package's digest is checked on install. */
const PACKAGES = ${json(packages)} as unknown as ReadonlyArray<Component>

/** The plan activated on the running Instrument. */
const PLAN = ${json(plan)} as unknown as Plan

export const EXTENSIONS: ReadonlyArray<(world: ProceduralWorld) => void> = [
  (world) => {
    for (const component of PACKAGES) world.installReusableComponent(component)
    const prepared = world.prepareExtension(PLAN)
    const outcome = world.activateExtension(prepared.preparedId, ${JSON.stringify(operationKey)})
    if (outcome.status !== 'applied' && outcome.status !== 'activated')
      throw new Error(\`The reuse extension did not apply: \${outcome.reason ?? outcome.status}\`)
  },
]
`
}
