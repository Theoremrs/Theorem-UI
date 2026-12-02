// SOURCING: bun:test over the App type check (app-check.ts) with tsrs's Node
// build and the declarations from node_modules (test/blocks/check-library.ts).
import { describe, expect, test } from 'bun:test'
import { tsc } from '@tsrs/wasm'
import { generatedModule, GENERATED } from '../../../scripts/app-declarations'
import { checkLibraryFromDisk } from '../../../test/blocks/check-library'
import { typescriptApp } from '../../../test/blocks/typescript-app'
import { checkAppSources } from './app-check'
import { appSourcesOf } from './app-source'

const library = checkLibraryFromDisk()
const check = (files: Record<string, string>) =>
  checkAppSources(appSourcesOf(typescriptApp(files))!, tsc, library)

const TABLE = `import { useEffect, useState } from 'react'
import type { Org } from './types'

export function Table() {
  const [orgs, setOrgs] = useState<Array<Org>>([])
  useEffect(() => {
    let stop = () => {}
    void theorem.db('records').then((db) => {
      stop = db.subscribe<Array<{ id: string; properties: Record<string, unknown> }>>(
        { method: 'queryNodes', args: { label: 'Org' } },
        (nodes) => setOrgs(nodes.map((node) => ({ id: node.id, name: String(node.properties.name) }))),
      )
    })
    return () => stop()
  }, [])
  return (
    <table>
      <tbody>
        {orgs.map((org) => (
          <tr key={org.id} data-row-id={org.id}>
            <td>{org.name}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}`

const APP = {
  'main.tsx': `import { createRoot } from 'react-dom/client'
import * as d3 from 'd3'
import { Table } from './Table'
import './look.css'

await window.theorem.ready
console.log(d3.max([1, 2]))
createRoot(document.getElementById('root')!).render(<Table />)`,
  'Table.tsx': TABLE,
  'types.ts': 'export interface Org { id: string; name: string }',
  'look.css': 'table { width: 100% }',
}

describe('checking an App', () => {
  test('a correct App has no problems', async () => {
    const result = await check(APP)
    expect(result.problems).toEqual([])
    expect(result.memoryBytes).toBeGreaterThan(0)
  }, 120_000)

  test('a wrong field is a problem at its file, line and column', async () => {
    const result = await check({
      ...APP,
      'Table.tsx': TABLE.replace('<td>{org.name}</td>', '<td>{org.title}</td>'),
    })
    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]).toMatchObject({
      kind: 'type',
      code: 'TS2339',
      file: 'Table.tsx',
      line: 21,
    })
    expect(result.problems[0]!.message).toContain("'title'")
    expect(result.problems[0]!.column).toBeGreaterThan(1)
  }, 120_000)

  test('a call the bridge does not have, or a wrong argument to one it has, is a problem', async () => {
    const result = await check({
      'main.ts': `const db = await theorem.db('records')
await db.upsert({ id: 'a' })
await db.neighbors({ nodeId: 'a', direction: 'sideways' })
await theorem.files.text(1)
const rows = await theorem.state('rows')
await rows.set('key')
export {}`,
    })
    expect(
      result.problems.map((problem) => [problem.line, problem.code]),
    ).toEqual([
      [2, 'TS2339'],
      [3, 'TS2322'],
      [4, 'TS2345'],
      [6, 'TS2554'],
    ])
  }, 120_000)

  test('a page module reaches a capability through typed bridge calls', async () => {
    const result = await check({
      'main.ts': `const open = await theorem.capability.query({ instanceId: 'tracker/main', viewKey: 'open' })
if (open.ok) console.log(open.value)
else console.log(open.error.code)
await theorem.capability.invoke({ instanceId: 'tracker/main', actionKey: 'complete', recordId: 'rec-1', inputs: {} })
await theorem.capability.invoke({ instanceId: 'tracker/main' })
await theorem.capability.describe(3)
export {}`,
    })
    expect(
      result.problems.map((problem) => [problem.line, problem.code]),
    ).toEqual([
      [5, 'TS2739'],
      [6, 'TS2345'],
    ])
  }, 120_000)

  test('an App is checked against the SDK\u2019s declarations, as an author writes them', async () => {
    const DRAW = `import { Construction, MASS_DEFINITION, attachDrag, massMove, place } from '@theorem/sdk'
import type { Point } from '@theorem/sdk'

const source = { kind: 'document' as const, documentId: 'immersive', position: '1', contentDigest: 'sha256:d' }
const construction = new Construction({ definitions: [MASS_DEFINITION], source })
construction.define(massMove)
construction.instantiate({
  id: 'mass/a',
  definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
})
const drag = attachDrag<Point>({
  construction,
  operation: 'mass.move',
  target: 'mass/a',
  surface: document.body,
  toArgs: (pointer) => ({ x: pointer.x, y: place(pointer.y) }),
  grab: () => true,
})
drag.stop()
export {}`
    expect((await check({ 'main.ts': DRAW })).problems).toEqual([])
    // A call the SDK does not have is a problem at its line, like any other.
    const wrong = await check({
      'main.ts': DRAW.replace(
        "  operation: 'mass.move',",
        "  operations: 'mass.move',",
      ),
    })
    expect(wrong.problems).toHaveLength(1)
    expect(wrong.problems[0]).toMatchObject({
      kind: 'type',
      code: 'TS2561',
      file: 'main.ts',
      line: 13,
    })
    expect(wrong.problems[0]!.message).toContain(
      "Did you mean to write 'operation'",
    )
  }, 120_000)

  test('an App that steers a run and couples it is checked clean', async () => {
    // The orchestration surface is the entry's: what a page shows and steers
    // (RunCoordinator), who has the wheel (SharedControl), a coupling of motion
    // and measurement (Coupling), the analysis of artifact state (Science), and
    // the contract an adapter is written to.
    const ORCHESTRATE = `import {
  ADAPTER_SCHEMA,
  COUPLING_SCHEMA,
  Construction,
  Coupling,
  MASS_DEFINITION,
  RunCoordinator,
  SCIENCE_LIMITS,
  Science,
  SharedControl,
  boundaryCounts,
  keeps,
  modelView,
  objectAnchor,
  requireCapability,
} from '@theorem/sdk'
import type {
  AdapterCheckpoint,
  Checkpoint,
  CoupledStepper,
  ExecutionAdapter,
  ModelView,
  RendererAdapter,
  Sample,
  ScienceBinding,
} from '@theorem/sdk'

const source = { kind: 'document' as const, documentId: 'immersive', position: '1', contentDigest: 'sha256:d' }
const construction = new Construction({ definitions: [MASS_DEFINITION], source })
const view: ModelView = modelView(construction)
const control = new SharedControl({ construction })
const science = new Science({ timeoutMs: 30_000 })

export function steer(run: RunCoordinator, adapter: ExecutionAdapter): Sample | undefined {
  return keeps(adapter.engine, 'step') ? run.latest() : undefined
}

export function draw(renderer: RendererAdapter): Array<string> {
  renderer.present(view)
  return renderer.drawn().map((object) => objectAnchor(object.id))
}

export function support(adapter: ExecutionAdapter): Array<string> {
  requireCapability(adapter.engine, 'step')
  return adapter.engine.capabilities.map(String)
}

export function resume(checkpoint: Checkpoint, at: AdapterCheckpoint): string {
  return [checkpoint.ref.engine.kind, checkpoint.ref.runId, at.construction, science.targets()[0]?.limits.durability ?? SCIENCE_LIMITS.browser.durability].join(' ')
}

export function stepperOf(run: RunCoordinator): CoupledStepper {
  return { steps: run.steps, step: (count) => run.step(count), latest: () => run.latest() }
}

export function bound(binding: ScienceBinding): string {
  return binding.digest
}

export const kinds = [typeof Coupling, boundaryCounts, COUPLING_SCHEMA, ADAPTER_SCHEMA, typeof control]
export {}`
    expect((await check({ 'main.ts': ORCHESTRATE })).problems).toEqual([])
    // A name the entry does not export is a problem that names the one it does.
    const misspelled = await check({
      'main.ts': ORCHESTRATE.replace('RunCoordinator,', 'RunCoordiantor,'),
    })
    expect(misspelled.problems[0]).toMatchObject({
      kind: 'type',
      code: 'TS2724',
      file: 'main.ts',
      line: 7,
    })
    // The one it names is the one that exists, not only the one that did not.
    expect(misspelled.problems[0]!.message).toContain('RunCoordiantor')
    expect(misspelled.problems[0]!.message).toContain('RunCoordinator')
  }, 120_000)

  test('a wrong prop to a component is a problem', async () => {
    const result = await check({
      'main.tsx': `function Label({ text }: { text: string }) { return <span>{text}</span> }
export const view = <Label text={3} />`,
    })
    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]).toMatchObject({ file: 'main.tsx', line: 2 })
  }, 120_000)
})

test('the declarations for window.theorem are the ones its source gives', async () => {
  // Run `bun scripts/app-declarations.ts` after changing the bridge.
  expect(await Bun.file(GENERATED).text()).toBe(generatedModule())
}, 120_000)
