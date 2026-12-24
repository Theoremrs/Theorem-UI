/**
 * Concise public author recipes for `@theorem/scenery` + direct `scenerystack/*`
 * imports. Uses only public App imports (`@theorem/scenery`, `@theorem/sdk`,
 * `scenerystack/*`, `react`) — never host-internal helpers or slider widgets.
 */

export interface SceneryRecipe {
  readonly id: string
  readonly title: string
  readonly role:
    | 'grab'
    | 'paint'
    | 'connect'
    | 'probe'
    | 'compare'
    | 'edit'
    | 'controls'
    | 'scene'
  readonly summary: string
  readonly code: string
}

export const SCENERY_RECIPES: ReadonlyArray<SceneryRecipe> = [
  {
    id: 'grab-constrained',
    title: 'Direct-manipulation grab handle (constrained arc or bounds)',
    role: 'grab',
    summary:
      'Bind a canonical Construction subject to a real Scenery RichDragListener with pointer + keyboard parity and SI-02 Escape cancellation.',
    code: `import { Bounds2, Vector2 } from 'scenerystack/dot'
import { ScenerySurface, createSceneryVectorHandle } from '@theorem/scenery'
import { MASS_MOVE } from '@theorem/sdk'

export function PendulumStage({ construction, control }) {
  return (
    <ScenerySurface
      artifactId="art:pendulum"
      domainBounds={new Bounds2(-4, -4, 4, 4)}
      onMount={(surface) => {
        const handle = createSceneryVectorHandle({
          surface,
          construction,
          control,
          subjectId: 'obj:bob',
          operation: MASS_MOVE,
          origin: { x: 0, y: 0 },
          dragBounds: new Bounds2(-4, -4, 4, 4),
          mapPosition: (p) => {
            const len = Math.hypot(p.x, p.y) || 1
            return new Vector2((p.x / len) * 2.5, (p.y / len) * 2.5)
          },
          readPosition: (s) => s.position,
          toArgs: (pt) => ({ x: pt.x, y: pt.y }),
        })
        return () => handle.dispose()
      }}
    />
  )
}`,
  },
  {
    id: 'region-brush',
    title: 'Direct cell-grid region painting',
    role: 'paint',
    summary:
      'Paint spatial cells with live stroke preview and one coherent canonical dispatch on release.',
    code: `import { Bounds2 } from 'scenerystack/dot'
import { createSceneryRegionBrush } from '@theorem/scenery'

const brush = createSceneryRegionBrush({
  surface,
  construction,
  subjectId: 'obj:field',
  operation: 'field.paint',
  width: 8,
  height: 6,
  gridBounds: new Bounds2(0, 0, 8, 6),
  radius: 0.5,
  readCell: (state, col, row) => state.cells[row][col],
  toArgs: ({ cells, value }) => ({ cells, value }),
})`,
  },
  {
    id: 'port-connection',
    title: 'Port-to-port relationship wiring with named refusals',
    role: 'connect',
    summary:
      'Drag from source port to target port with live rubber-band compatibility preview, named refusals, and click-to-disconnect edges.',
    code: `import { createSceneryConnection } from '@theorem/scenery'

const wiring = createSceneryConnection({
  surface,
  construction,
  from: { id: 'obj:source', definition: { id: 'signal.source', version: '1' } },
  fromPort: 'out',
  kind: 'signal-connection',
  points: () => [{ object: targetRef, port: 'in' }],
  name: (pt) => \`wire:source->\${pt.object.id}:\${pt.port}\`,
  portPosition: (id, port) => layout.get(\`\${id}:\${port}\`) ?? { x: 0, y: 0 },
})`,
  },
  {
    id: 'probe-gate',
    title: 'Compact-by-default draggable canonical measurement probe',
    role: 'probe',
    summary:
      'Starts as a compact screen-sized live reading pill near the measured subject; expands via click, touch, or keyboard for assumptions and Freeze/Arm while avoiding the subject and floating composer.',
    code: `import { createSceneryProbeGate } from '@theorem/scenery'
import { instrument } from '@theorem/sdk'

const speedProbe = instrument({
  id: 'speed',
  name: 'Bob speed',
  unit: 'm/s',
  subject: bobRef,
  assumes: 'frictionless pivot',
  read: ({ state }) => Math.hypot(state.vx, state.vy),
})

const gate = createSceneryProbeGate({
  surface,
  instrument: speedProbe,
  site: { run, construction },
  initialPosition: { x: 1.5, y: 0 },
  avoidRects: () => [subjectStageRect()],
})`,
  },
  {
    id: 'compare-keep',
    title: 'Keep-first outcome comparison & baseline delta disclosure',
    role: 'compare',
    summary:
      'Starts as a single Keep Outcome button; once kept, reveals screen-sized Compare/Clear controls and expandable, exclusion-aware delta rows with construction revision and run identity intact.',
    code: `import { createSceneryCompareKeep } from '@theorem/scenery'

const panel = createSceneryCompareKeep({
  surface,
  subjectId: 'obj:bob',
  readCurrentMeasurements: () => speedProbe.observe({ run, construction }),
  avoidRects: () => [subjectStageRect()],
})`,
  },
  {
    id: 'contextual-action-bar',
    title: 'Contextual screen-sized action bar & subject framing',
    role: 'controls',
    summary:
      'Frame the active subject with transform.fitSubject + surface.exclusions and present one primary action, quiet undo, and contextual disclosure using real RectangularPushButton controls (never down-scaled on mobile).',
    code: `import { Bounds2 } from 'scenerystack/dot'
import { createSceneryActionBar } from '@theorem/scenery'

const frame = () => {
  surface.transform.fitSubject(new Bounds2(-3, -3, 3, 3), {
    padding: 20,
    exclusions: surface.exclusions,
  })
}
frame()

const undoState = () => ({
  enabled: construction.canUndo,
  count: construction.undoDepth,
  onUndo: undoLast,
})
const actions = createSceneryActionBar({
  surface,
  primary: { id: 'run', label: 'Run', icon: 'play', onPress: toggleRun },
  secondary: [{ id: 'step', label: 'Step', icon: 'step', onPress: stepOnce }],
  undo: undoState(),
  disclosure: {
    label: 'More',
    items: [{ id: 'reset', label: 'Reset', icon: 'reset', onPress: resetScene }],
  },
  preferredAnchor: 'subject-below',
  subjectRect: () => activeSubjectStageRect(),
})
const unsubUndo = construction.subscribe(() => actions.update({ undo: undoState() }))`,
  },
  {
    id: 'structural-edit',
    title: 'Structural create / delete / undo with live reconciliation',
    role: 'edit',
    summary:
      'Preview and commit construction creates/deletes with expectedRevision guards while reconcileScenerySubjects mounts new subjects automatically.',
    code: `import { createSceneryStructuralEdit, reconcileScenerySubjects } from '@theorem/scenery'

const reconciler = reconcileScenerySubjects({
  surface,
  construction,
  mount: (inst) => {
    const h = createSceneryGrabHandle({ surface, construction, subjectId: inst.id, ...opts })
    return () => h.dispose()
  },
})

const toolbar = createSceneryStructuralEdit({
  surface,
  construction,
  nextCreateSpec: () => ({ id: \`obj:m-\${++n}\`, definition: MASS_REF, args: { x: 0, y: 0 } }),
})`,
  },
  {
    id: 'custom-scenery-node',
    title: 'Direct scenerystack/* vector geometry bound to Construction',
    role: 'scene',
    summary:
      'Compose custom Scenery Path/Circle/Text nodes inside ScenerySurface and project canonical state via bindScenerySubject.',
    code: `import { Shape } from 'scenerystack/kite'
import { Path } from 'scenerystack/scenery'
import { bindScenerySubject } from '@theorem/scenery'

const orbit = new Path(new Shape().circle(0, 0, 80), { stroke: '#94a3b8', lineWidth: 1.5 })
surface.root.addChild(orbit)
const binding = bindScenerySubject({
  surface,
  construction,
  subjectId: 'obj:planet',
  node: orbit,
  project: (state, node) => {
    const v = surface.transform.modelToViewXY(state.position.x, state.position.y)
    node.setTranslation(v.x, v.y)
  },
})`,
  },
]
