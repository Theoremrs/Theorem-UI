// SOURCING: bun:test over the SDK's served entry (app-library-sources.ts) and
// what it exports. The entry is the whole authoring surface an App or another
// agent imports: the orchestration modules (`run.ts`, `interaction.ts`,
// `coupled.ts`, `science.ts`) and the adapter CONTRACT, never the engines behind
// it. The rule these tests hold is the one the serving mechanism cannot express
// by itself: a module served here becomes source in every App that imports it,
// so a served module may name only this library, its sibling libraries and the
// runtime — and an engine or app-internal import would be an App's dependency.
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import { APP_LIBRARIES } from '../app-libraries'
import { libraryModule, librarySources } from '../app-library-sources'
import * as feedback from './feedback/index'
import type { EvidenceBinding as AnnotateEvidence } from '../annotate/evidence'
import type { EvidenceBinding as PortEvidence } from './ports'
import * as sdk from './index'

const served = librarySources['@theorem/sdk'] ?? {}
const entry = served['index.ts'] ?? ''

/** Every module specifier a source's own import and export statements write. */
const specifiers = (source: string): Array<string> => {
  const file = ts.createSourceFile(
    'module.tsx',
    source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TSX,
  )
  const found: Array<string> = []
  const walk = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      found.push(node.moduleSpecifier.text)
    node.forEachChild(walk)
  }
  walk(file)
  return found
}

/** The module a `./` or `../` specifier names from `from`, as the served map keys it. */
const resolveServed = (from: string, specifier: string) => {
  const parts = from.split('/').slice(0, -1)
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  const base = parts.join('/')
  return [base, `${base}.ts`, `${base}.tsx`].find((file) => file in served)
}

describe('the entry an App imports', () => {
  test('is the orchestration surface, in its runtime values', () => {
    // What a page, a test or an agent needs to watch and steer a run, to say who
    // has the wheel, to couple motion and measurement, to analyse artifact
    // state, and to name what an adapter is.
    const expected = [
      'RunCoordinator',
      'SharedControl',
      'Coupling',
      'boundaryCounts',
      'COUPLING_SCHEMA',
      'Science',
      'bindingOf',
      'stillBinds',
      'computeRequestOf',
      'reopenAnalysis',
      'SCIENCE_SCHEMA',
      'SCIENCE_LIMITS',
      'modelView',
      'objectAnchor',
      'keeps',
      'requireCapability',
      'ADAPTER_SCHEMA',
      // The boundary a staged edit is activated at (AC-08).
      'Activation',
      // The two acts a scene that can be re-arranged needs (AC-12).
      'CONSTRUCTION_CONNECT',
      'CONSTRUCTION_DISCONNECT',
      'connectObjects',
      'disconnectObjects',
    ]
    for (const name of expected)
      expect({ name, exported: name in sdk }).toEqual({ name, exported: true })
    // The six acts are named once, in the table an agent or a surface reads.
    expect(Object.keys(sdk.CONSTRUCTION_ACTS)).toEqual([
      'create',
      'duplicate',
      'delete',
      'extract',
      'connect',
      'disconnect',
    ])
  })

  test('lets an author reach the visible half of an operation', () => {
    // The primitives an author would otherwise invent a button for: what an
    // object looks like while it is grabbed, where a wire can go, what a reading
    // means, how two readings differ, and what an edit will do (WP-Pendulum's
    // `feedback/`, published so it is reachable).
    const primitives = [
      'grabbable',
      'GRAB_ENTRY',
      'GrabFeedback',
      'connectionPoint',
      'ConnectionPoint',
      'instrument',
      'MeasurementInstrument',
      'MEASUREMENT_SCHEMA',
      'digestOfMeasurement',
      'format',
      'comparison',
      'Comparison',
      'COMPARISON_SCHEMA',
      'editable',
      'EditFeedback',
    ]
    for (const name of primitives)
      expect({ name, exported: name in sdk }).toEqual({ name, exported: true })
    // The entry is the layer: a primitive the feedback barrel adds is on the
    // entry the day it is in the barrel, so nothing an author can import from
    // `@theorem/sdk/feedback` is missing from `@theorem/sdk`.
    const missing = Object.keys(feedback).filter((name) => !(name in sdk))
    expect(missing).toEqual([])
    // And the types it answers with are named on the entry.
    for (const name of [
      'GrabLook',
      'GrabPhase',
      'GrabConstraint',
      'ConnectionLook',
      'ConnectionPointOptions',
      'InstrumentDeclaration',
      'Measurement',
      'SeriesReading',
      'SamplingState',
      'ComparisonLook',
      'EditPreview',
      'EditUndo',
    ])
      expect({ name, named: entry.includes(name) }).toEqual({
        name,
        named: true,
      })
    // A measurement is bound with the annotation layer's own evidence, without
    // the SDK naming that layer: the port's shape is what a claim keeps.
    const asClaim = (binding: PortEvidence): AnnotateEvidence => binding
    expect(typeof asClaim).toBe('function')
  })

  test('carries the adapter contract and not the engines behind it', () => {
    // The CONTRACT is two interfaces, a checkpoint and a capability list: it has
    // no engine library, so an App may name it. The concrete adapters do have
    // one each, and are neither served nor exported — an App that wants a
    // world builds it, or imports a library that carries the engine it chose.
    expect(entry).toContain("'./adapters/contract'")
    for (const engine of [
      'adapters/rapier',
      'adapters/three',
      'adapters/phaser',
      // A Phaser GAME, not the contract: it imports `phaser` itself.
      'adapters/phaser-execution',
    ])
      expect({ engine, exported: entry.includes(`'./${engine}'`) }).toEqual({
        engine,
        exported: false,
      })
    for (const name of [
      'adapters/rapier.ts',
      'adapters/three.ts',
      'adapters/phaser.ts',
      'adapters/phaser-execution.ts',
    ])
      expect({ name, served: name in served }).toEqual({ name, served: false })
    // The game is a Phaser module's source: an App that loaded it from the
    // served map would be given a `phaser` import it never declared.
    expect(
      libraryModule('@theorem/sdk', 'adapters/phaser-execution'),
    ).toBeUndefined()
    // The package reader is the host's: `fflate` and `node:fs` never reach an App.
    expect(entry).not.toContain("'./package")
  })

  test('serves every module it exports', () => {
    const missing = specifiers(entry)
      .filter((specifier) => specifier.startsWith('.'))
      .filter((specifier) => !resolveServed('index.ts', specifier))
    expect(missing).toEqual([])
  })

  test('serves modules that name no engine and no app-internal module', () => {
    // A served module becomes source in every App that imports the SDK. Its bare
    // specifiers may be the runtime and the SDK's sibling libraries, which are
    // served beside it; anything else would be an App's npm or path dependency,
    // and an `@/...` import would not even resolve outside this repository.
    const allowed = new Set(['@theorem/runtime', '@theorem/annotate'])
    expect(Object.keys(APP_LIBRARIES)).toContain('@theorem/annotate')
    const borrowed: Array<string> = []
    for (const [file, source] of Object.entries(served))
      for (const specifier of specifiers(source))
        if (!specifier.startsWith('.') && !allowed.has(specifier))
          borrowed.push(`${file} imports ${specifier}`)
    expect(borrowed).toEqual([])
  })

  test('is served whole: every module of it is a file an import can name', () => {
    for (const [file, source] of Object.entries(served))
      for (const specifier of specifiers(source).filter((each) =>
        each.startsWith('.'),
      )) {
        const found = resolveServed(file, specifier)
        expect({ file, specifier, found: found !== undefined }).toEqual({
          file,
          specifier,
          found: true,
        })
      }
  })
})

test('a module the SDK serves is found by its path, at any depth', () => {
  expect(libraryModule('@theorem/sdk', 'science')?.file).toBe('science.ts')
  expect(libraryModule('@theorem/sdk', 'adapters/contract')?.file).toBe(
    'adapters/contract.ts',
  )
  expect(libraryModule('@theorem/sdk', 'adapters/rapier')).toBeUndefined()
})
