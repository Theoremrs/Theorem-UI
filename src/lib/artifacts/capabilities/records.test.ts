import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { styledGenerativeUILibrary } from '@/components/assistant-ui/elements/generative-ui'
import { presentation } from '@/lib/generative/a2ui'
import { inVocabulary } from '@/lib/generative/operations'
import { cellProblems, transpileCell } from '@/lib/notebooks/cells'
import { recordProblems } from './contract'
import {
  DISPLAYED_CAPABILITIES,
  INTERFACE_RECORDS,
  PRESENT_EXAMPLES,
  RENDERER_VERSION,
  VOCABULARY_EXAMPLES,
} from './records'

type Node = Record<string, unknown>
const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every node with a `_type` in a tree, depth first. */
function nodesOf(tree: unknown): Array<Node> {
  if (Array.isArray(tree)) return tree.flatMap(nodesOf)
  if (!isNode(tree)) return []
  return [
    ...(typeof tree._type === 'string' ? [tree] : []),
    ...nodesOf(tree.children),
  ]
}

const examples = INTERFACE_RECORDS.flatMap((record) =>
  (record.examples ?? []).map((example) => ({ record: record.id, ...example })),
)

describe('interface capability records', () => {
  test('stay inside the bounds the server admits', () => {
    expect(recordProblems(INTERFACE_RECORDS)).toEqual([])
  })

  test('name only records that exist', () => {
    const ids = new Set([
      ...INTERFACE_RECORDS.map((record) => record.id),
      ...DISPLAYED_CAPABILITIES,
    ])
    const dangling = INTERFACE_RECORDS.flatMap((record) =>
      [
        ...(record.related ?? []),
        ...('formats' in record ? record.formats : []),
      ]
        .filter((id) => !ids.has(id))
        .map((id) => `${record.id} -> ${id}`),
    )
    expect(dangling).toEqual([])
  })

  test('hold one record per vocabulary component, with its real schema', () => {
    for (const name of Object.keys(styledGenerativeUILibrary)) {
      const record = INTERFACE_RECORDS.find(
        (entry) => entry.id === `component:${name}`,
      )
      expect(record?.kind).toBe('component')
      if (record?.kind === 'component')
        expect(record.props).toMatchObject({ type: 'object' })
    }
  })

  test('pin the renderer version that is installed', () => {
    const installed = JSON.parse(
      readFileSync(
        'node_modules/@assistant-ui/generative-ui/package.json',
        'utf8',
      ),
    ) as { version: string }
    expect(RENDERER_VERSION).toBe(installed.version)
  })

  test('every Observable example compiles and will run as written', () => {
    const views = examples.flatMap((example) =>
      nodesOf(example.arguments).filter((node) => node._type === 'View'),
    )
    expect(views.length).toBeGreaterThan(4)
    for (const view of views) {
      const cells = view.cells as Array<string>
      cells.forEach((cell, index) =>
        expect(() => transpileCell(cell, index)).not.toThrow(),
      )
      expect(cellProblems(cells)).toEqual([])
    }
  })

  test('every composed example validates against the vocabulary', () => {
    const trees = [
      ...Object.values(VOCABULARY_EXAMPLES),
      PRESENT_EXAMPLES.decision,
    ]
    for (const tree of trees)
      for (const node of nodesOf(tree)) {
        const definition = styledGenerativeUILibrary[node._type as string]
        expect(definition).toBeDefined()
        const { _type, _action, _key, children, ...props } = node
        const parsed = definition!.properties.safeParse(props)
        if (!parsed.success)
          throw new Error(`${String(_type)}: ${parsed.error.message}`)
      }
  })

  test('every present example paints with no warnings', () => {
    for (const example of examples.filter(
      (entry) => entry.operation === 'ui.present',
    )) {
      const painted = presentation(example.arguments as Node, inVocabulary)
      expect({
        id: example.record,
        painted: painted.painted.length > 0,
        warnings: painted.warnings,
      }).toEqual({
        id: example.record,
        painted: true,
        warnings: [],
      })
    }
  })

  test('A2UI names marked undrawn are drawn from their properties, and mapped ones are not', () => {
    const surface = (component: string) => ({
      a2ui: [
        {
          version: 'v0.9',
          createSurface: { surfaceId: 's', catalogId: 'basic' },
        },
        {
          version: 'v0.9',
          updateComponents: {
            surfaceId: 's',
            components: [{ id: 'root', component, text: 'x', label: 'x' }],
          },
        },
      ],
    })
    const undrawn = INTERFACE_RECORDS.filter(
      (record) => record.kind === 'component' && !record.implemented,
    )
    expect(undrawn.map((record) => record.id)).toEqual([
      'component:a2ui.Video',
      'component:a2ui.AudioPlayer',
      'component:a2ui.Modal',
    ])
    for (const record of undrawn) {
      const name = record.id.slice('component:a2ui.'.length)
      expect(
        presentation(surface(name), inVocabulary).warnings.join(' '),
      ).toContain(`"${name}" is not in the vocabulary`)
    }
    for (const name of ['Text', 'Column', 'Card', 'Divider', 'Slider', 'Tabs'])
      expect(
        presentation(surface(name), inVocabulary).warnings.join(' '),
      ).not.toContain('is not in the vocabulary')
  })

  test('the page displays its formats and components, not its libraries', () => {
    expect(DISPLAYED_CAPABILITIES).toContain('format:observable')
    expect(DISPLAYED_CAPABILITIES).toContain('component:views.graph')
    expect(DISPLAYED_CAPABILITIES).toContain('format:html-app')
    expect(DISPLAYED_CAPABILITIES).not.toContain('library:plot')
  })

  test("a task's words find the record it needs", () => {
    // What Theorem's capability search reads: the record's name, title and kind,
    // its summary and its affordances. A term kept only in a section body is
    // not findable, so the words a task would use live in those fields.
    const find = (term: string) =>
      INTERFACE_RECORDS.filter((record) =>
        [
          record.id,
          record.title,
          record.kind,
          record.summary,
          ...(record.affordances ?? []),
        ].some((field) => field.toLowerCase().includes(term)),
      ).map((record) => record.id)
    const found = (term: string, id: string) =>
      expect({ term, id, finds: find(term).includes(id) }).toEqual({
        term,
        id,
        finds: true,
      })

    // An annotation is found by the words a task would use for one.
    for (const term of [
      'callout',
      'anchor',
      'note on a scene',
      'floating controls',
      'safe region',
      'exclusion',
    ])
      found(term, 'library:@theorem/annotate')
    // The kit that fills a workspace, and keeps clear of what the host lays over it.
    for (const term of [
      'floating controls',
      'fill workspace',
      'safe region',
      'presentation',
    ])
      found(term, 'library:@theorem/ui')
    // A durable artifact's references.
    for (const term of [
      'durable artifact',
      'reuse verdict',
      'evaluation receipt',
    ])
      found(term, 'library:@theorem/runtime')
    // The authoring layer's orchestration: steering a run, taking it from the
    // agent, an adapter, and an analysis of what the artifact holds.
    for (const term of [
      'steer a run',
      'take control',
      'execution adapter',
      'renderer adapter',
      'couple motion and measurement',
      'analyse artifact state',
    ])
      found(term, 'library:@theorem/sdk')

    // Every record that draws inside a frame can be found by where the frame is.
    const framed = [
      'library:@theorem/ui',
      'library:@theorem/annotate',
      'format:observable',
      'format:generative-ui',
      'format:a2ui',
    ]
    expect(framed.filter((id) => find('presentation').includes(id))).toEqual(
      framed,
    )
  })

  test('the requirement an explorable artifact is held to is in the words a turn reads', () => {
    // The authoring contract's one sentence, where a turn's capability search
    // and the standing guidance read it: the record's title, summary and
    // affordances. A task that asks to investigate something finds each record
    // that answers with an artifact.
    const indexed = (id: string) => {
      const record = INTERFACE_RECORDS.find((entry) => entry.id === id)!
      return [record.title, record.summary, ...(record.affordances ?? [])]
        .join(' ')
        .toLowerCase()
    }
    for (const id of [
      'library:@theorem/ui',
      'library:@theorem/sdk',
      'format:observable',
    ])
      expect({
        id,
        finds: indexed(id).includes('investigate a claim'),
      }).toEqual({
        id,
        finds: true,
      })

    // A control is an input to an operation on the subject, and the words that
    // advertised a control panel as the artifact are in no searched field.
    expect(indexed('library:@theorem/ui')).toContain(
      'not the interaction model',
    )
    for (const record of INTERFACE_RECORDS)
      expect(
        `${record.id}: ${[record.summary, ...(record.affordances ?? [])].join(' ')}`,
      ).not.toContain('parameter panel')
  })

  test('the requirement decides before it controls, and names the parts that carry it', () => {
    const body =
      (
        INTERFACE_RECORDS.find((record) => record.id === 'library:@theorem/sdk')
          ?.sections ?? []
      ).find((section) => section.id === 'investigate')?.body ?? ''
    expect(body).toContain(
      'Give the person a way to investigate the claim the explanation makes.',
    )

    // The decisions, in the order they come before any control.
    const order = [
      'the question',
      'the representation',
      'what the person changes in the subject',
      'the consequence that follows',
      'the words that tie that consequence',
    ].map((decision) => {
      expect(body).toContain(decision)
      return body.indexOf(decision)
    })
    expect(order).toEqual([...order].sort((a, b) => a - b))

    // A simpler composition stays a valid artifact, and the pieces the section
    // names are the ones the feedback layer really exports.
    expect(body).toContain('asks nothing of the person')
    const feedback = readFileSync(
      'src/lib/blocks/sdk/feedback/index.ts',
      'utf8',
    )
    const modules = new Set(
      [...feedback.matchAll(/from '\.\/(\w+)'/g)].map((match) => match[1]!),
    )
    expect([...modules].sort()).toEqual([
      'compare',
      'connection',
      'edit',
      'grabbable',
      'measure',
    ])
    for (const name of modules)
      expect({ name, said: body.includes(`\`${name}\``) }).toEqual({
        name,
        said: true,
      })
  })

  test('each keep-clear piece is named by the library that exports it', () => {
    // `@theorem/ui` exports `keepClear`, the function a region registers from
    // inside a frame; `@theorem/annotate` exports `KeepClear`, the component
    // that wraps it. Only annotate re-exports from the other, never the
    // reverse (ui/index.ts, annotate/index.ts).
    expect(readFileSync('src/lib/blocks/ui/index.ts', 'utf8')).toMatch(
      /export \{[^}]*\bkeepClear\b/,
    )
    expect(readFileSync('src/lib/blocks/annotate/index.ts', 'utf8')).toMatch(
      /export \{[^}]*\bKeepClear\b/,
    )
    const body = (id: string) =>
      (INTERFACE_RECORDS.find((record) => record.id === id)?.sections ?? [])
        .map((section) => section.body)
        .join('\n')
    const ui = body('library:@theorem/ui')
    expect(ui).toContain('keepClear')
    const naming = ui
      .split(/(?<=\n)|\.\s/)
      .filter((sentence) => sentence.includes('KeepClear'))
    expect(naming.length).toBeGreaterThan(0)
    for (const sentence of naming) {
      expect(sentence).toContain('@theorem/annotate')
      // Not this library's component: ui's is the function it calls.
      expect(sentence).not.toContain('@theorem/ui')
    }
  })

  test('the libraries Theorem ships describe what they export', () => {
    const said = (id: string) =>
      JSON.stringify(INTERFACE_RECORDS.find((record) => record.id === id) ?? {})
    // The names src/lib/blocks/annotate/index.ts exports.
    for (const name of [
      'anchorStore',
      'Anchor',
      'Box',
      'AnnotationLayer',
      'KeepClear',
      'Label',
      'Note',
      'Glass',
    ])
      expect({
        name,
        inRecord: said('library:@theorem/annotate').includes(name),
      }).toEqual({ name, inRecord: true })
    // The names src/lib/blocks/sdk/index.ts exports: the authoring layer, and
    // now the orchestration over it — the run, who has the wheel, the coupling,
    // the adapter contract and the analysis of artifact state.
    for (const name of [
      'Construction',
      'SemanticOperation',
      'readState',
      'discoverOperations',
      'RunCoordinator',
      'SharedControl',
      'Coupling',
      'CoupledStepper',
      'ExecutionAdapter',
      'RendererAdapter',
      'ModelView',
      'Checkpoint',
      'Science',
      'ScienceBinding',
      'AnalysisReceipt',
      'reopenAnalysis',
    ])
      expect({
        name,
        inRecord: said('library:@theorem/sdk').includes(name),
      }).toEqual({ name, inRecord: true })
    // The names src/lib/blocks/artifact-runtime/index.ts exports.
    for (const name of [
      'ContextBinding',
      'SubjectRef',
      'RunRef',
      'ResultRef',
      'ArtifactSourceRef',
      'Operations',
      'Invocation',
      'ReuseVerdict',
    ])
      expect({
        name,
        inRecord: said('library:@theorem/runtime').includes(name),
      }).toEqual({ name, inRecord: true })
  })

  test('every record that draws inside a frame says where the frame is shown', () => {
    const framed = [
      'library:@theorem/ui',
      'library:@theorem/annotate',
      'format:observable',
      'format:generative-ui',
      'format:a2ui',
    ]
    for (const id of framed) {
      const body = (
        INTERFACE_RECORDS.find((record) => record.id === id)?.sections ?? []
      )
        .map((section) => section.body)
        .join('\n')
      for (const said of [
        'theorem.presentation',
        'data-theorem-presentation',
        '--theorem-available-width',
        '--theorem-available-height',
        'inline',
        'panel',
        'expanded',
      ])
        expect({ id, said, found: body.includes(said) }).toEqual({
          id,
          said,
          found: true,
        })
    }
  })
})

describe('the @theorem/procedural grammar section', () => {
  test('names only operators the world registers and functions the library exports', async () => {
    const procedural = await import('@/lib/blocks/procedural')
    const operators = procedural.createBuiltinOperators(new procedural.CablesNodePool())
    const record = INTERFACE_RECORDS.find((each) => each.id === 'library:@theorem/procedural')
    const grammar = record?.sections?.find((section) => section.id === 'grammar')?.body ?? ''
    // A positive control: the section exists and names the operators it teaches.
    expect(grammar).toContain('data.pointAggregate')
    const named = [...grammar.matchAll(/`((?:data|field|draw|state|signal|event|render)\.[A-Za-z]+)`/g)].map((m) => m[1] ?? "")
    expect(named.length).toBeGreaterThan(10)
    expect(named.filter((opType) => !opType || !operators.has(opType))).toEqual([])
    for (const name of [
      'aggregatePoints', 'inspectPointBin', 'normalizeField', 'shadeField', 'pickVisiblePath',
      'resolveVectorPick', 'serializeVisibleSvg', 'saveVisibleSvg', 'ProceduralWorld', 'ProceduralStageView',
    ]) {
      expect(grammar).toContain(name)
      expect(typeof (procedural as Record<string, unknown>)[name]).toBe('function')
    }
    for (const method of ['addNode', 'connect', 'setNodeParamsFenced', 'setPlaying', 'advanceTick', 'seekTick']) {
      expect(grammar).toContain(method)
      expect(typeof (procedural.ProceduralWorld.prototype as unknown as Record<string, unknown>)[method]).toBe('function')
    }
  })
})
