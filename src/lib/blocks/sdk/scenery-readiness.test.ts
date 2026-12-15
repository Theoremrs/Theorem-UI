import { describe, expect, test } from 'bun:test'
import type { Sample } from './adapters/contract'
import * as contract from './adapters/contract'
import { Construction } from './construction'
import { defineConstructionOperations } from './construction-ops'
import { connectionPoint } from './feedback/connection'
import { instrument } from './feedback/measure'
import { MASS_DEFINITION, massMove } from './mass'

const SOURCE = {
  kind: 'document' as const,
  documentId: 'art:test',
  position: '1',
  contentDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
}

const MASS_REF = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

describe('SDK 1.1 readiness fixes', () => {
  test('Construction exposes canUndo and undoDepth', async () => {
    const construction = new Construction({ definitions: [MASS_DEFINITION], source: SOURCE })
    construction.define(massMove)
    const bob = construction.instantiate({ id: 'bob', definition: MASS_REF, args: { x: 0, y: 0 } })
    expect(construction.canUndo).toBe(false)
    expect(construction.undoDepth).toBe(0)
    const receipt = await construction.dispatch(massMove.name, {
      target: { id: bob.id, definition: bob.definition },
      args: { x: 1, y: 2 },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('accepted')
    expect(construction.canUndo).toBe(true)
    expect(construction.undoDepth).toBe(1)
    construction.undo()
    expect(construction.canUndo).toBe(false)
    expect(construction.undoDepth).toBe(0)
  })

  test('ConnectionPoint supports visual-containment and disconnect()', async () => {
    const construction = new Construction({ definitions: [MASS_DEFINITION], source: SOURCE })
    defineConstructionOperations(construction)
    const parent = construction.instantiate({ id: 'group', definition: MASS_REF, args: { x: 0, y: 0 } })
    const child = construction.instantiate({ id: 'item', definition: MASS_REF, args: { x: 1, y: 0 } })
    const cp = connectionPoint({
      construction,
      from: { id: parent.id, definition: parent.definition },
      kind: 'visual-containment',
      points: () => [{ object: { id: child.id, definition: child.definition }, port: 'body' }],
      name: (pt) => `contain:${pt.object.id}`,
    })
    const commit = await cp.commit({ object: { id: child.id, definition: child.definition }, port: 'body' })
    expect(commit.committed).toBe(true)
    expect(commit.relationship?.kind).toBe('visual-containment')
    expect(construction.containment().length).toBe(1)
    const disconnect = await cp.disconnect(commit.relationship!)
    expect(disconnect.committed).toBe(true)
    expect(construction.containment().length).toBe(0)
  })

  test('MeasurementInstrument.stop() freezes observed readings', () => {
    const construction = new Construction({ definitions: [MASS_DEFINITION], source: SOURCE })
    const bob = construction.instantiate({ id: 'bob', definition: MASS_REF, args: { x: 1, y: 0 } })
    const samples: Array<Sample> = [
      {
        at: { schema: 'theorem.artifact-runtime/1', runId: 'run:1', index: '1', domain: 'physical-time', time: '0.1', stateDigest: 'sha256:a' },
        state: { objects: [{ id: 'bob', definition: bob.definition, state: { position: { x: 1, y: 0 } } }] },
      },
    ]
    const site = { run: { observations: () => samples }, construction }
    const probe = instrument({
      id: 'x',
      name: 'Horizontal position',
      unit: 'm',
      subject: { id: bob.id, definition: bob.definition },
      assumes: 'exact read',
      read: ({ state }) => (state as { position: { x: number } }).position.x,
    })
    expect(probe.look(site).latest?.value).toBe(1)
    probe.stop(site)
    samples.push({
      at: { schema: 'theorem.artifact-runtime/1', runId: 'run:1', index: '2', domain: 'physical-time', time: '0.2', stateDigest: 'sha256:b' },
      state: { objects: [{ id: 'bob', definition: bob.definition, state: { position: { x: 9, y: 0 } } }] },
    })
    expect(probe.look(site).sampling).toBe('stopped')
    expect(probe.look(site).latest?.value).toBe(1)
    probe.arm()
    expect(probe.look(site).latest?.value).toBe(9)
  })

  test('RENDER_LIMITS is exported from adapters/contract without pulling three', () => {
    expect((contract as Record<string, unknown>).RENDER_LIMITS).toBeDefined()
  })
})
