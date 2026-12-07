import { describe, expect, test } from 'bun:test'
import { ProceduralWorld, summarizeGeometry } from './index'
import type { AuthoredOperatorSpec, SceneGeometryStream } from './index'

function createSampleWorld() {
  return new ProceduralWorld({
    id: 'test-procedural-scene',
    title: 'Test Procedural Scene',
    timeline: { duration: 10, fps: 30, seed: 7, currentTime: 0 },
    shots: [
      { id: 'plan', label: 'Plan', time: 0 },
      { id: 'room', label: 'Room', time: 5 },
    ],
    nodes: [
      { id: 'clock', opType: 'time.clock', family: 'TIMING', label: 'Clock', params: {} },
      {
        id: 'cables_mod',
        opType: 'cables.signal',
        family: 'SIGNAL',
        label: 'cables.gl Pulse',
        params: {
          opName: 'Ops.Theorem.Test.Pulse',
          a: 0.2,
          b: 1.0,
          source: `const x = op.inFloat("x", 0);
const a = op.inFloat("a", 0.2);
const b = op.inFloat("b", 1.0);
const out = op.outNumber("out");
function u() { out.set(Number(b.get()) + Math.sin(Number(x.get())) * Number(a.get())); }
x.onChange = u; a.onChange = u; b.onChange = u; u();`,
        },
      },
      {
        id: 'hall',
        opType: 'geom.box',
        family: 'GEOMETRY',
        label: 'Hall Shell',
        params: { width: 14, height: 6, depth: 24, groupId: 'hall', openFront: true },
      },
      {
        id: 'kiosk_base',
        opType: 'geom.cylinder',
        family: 'GEOMETRY',
        label: 'Kiosk Drum',
        params: { radiusTop: 1.1, height: 1.2, groupId: 'kiosk' },
      },
      {
        id: 'kiosk_rows',
        opType: 'geom.instance',
        family: 'GEOMETRY',
        label: 'Kiosk Instancer',
        params: { countPerSide: 3, spacingZ: 5, offsetX: 4.2, groupId: 'kiosks' },
      },
      {
        id: 'merge',
        opType: 'geom.merge',
        family: 'GEOMETRY',
        label: 'Scene Merge',
        params: {},
      },
      {
        id: 'cam',
        opType: 'camera.rig',
        family: 'CAMERA',
        label: 'Camera Rig',
        params: {
          waypoints: [
            { t: 0, position: [0, 20, 0.1], target: [0, 0, 0], orthoBlend: 1 },
            { t: 10, position: [0, 2, -8], target: [0, 2, -14], orthoBlend: 0 },
          ],
        },
      },
      {
        id: 'render',
        opType: 'render.lineScene',
        family: 'RENDER',
        label: 'Line Renderer',
        params: {},
      },
      {
        id: 'comp',
        opType: 'comp.imageBlend',
        family: 'COMP',
        label: 'Plate Composite',
        params: { assetId: 'plate-1', opacity: 0.4 },
      },
    ],
    edges: [
      { id: 'e0', fromNode: 'clock', fromPort: 'time', toNode: 'cables_mod', toPort: 'x' },
      { id: 'e1', fromNode: 'kiosk_base', fromPort: 'geometry', toNode: 'kiosk_rows', toPort: 'geometry' },
      { id: 'e2', fromNode: 'hall', fromPort: 'geometry', toNode: 'merge', toPort: 'g0' },
      { id: 'e3', fromNode: 'kiosk_rows', fromPort: 'geometry', toNode: 'merge', toPort: 'g1' },
      { id: 'e4', fromNode: 'merge', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' },
      { id: 'e5', fromNode: 'clock', fromPort: 'time', toNode: 'cam', toPort: 'time' },
      { id: 'e6', fromNode: 'cam', fromPort: 'camera', toNode: 'render', toPort: 'camera' },
      { id: 'e7', fromNode: 'cables_mod', fromPort: 'out', toNode: 'render', toPort: 'lineBrightness' },
      { id: 'e8', fromNode: 'render', fromPort: 'render', toNode: 'comp', toPort: 'scene' },
    ],
    outputNodeId: 'comp',
  })
}

describe('@theorem/procedural live procedural engine', () => {
  test('LCR-02: upstream disconnect & bypass causally change output while unrelated branches stay stable', () => {
    const world = createSampleWorld()
    const before = world.evaluateAt(5)
    const beforeGeom = before.renderScene!.geometry
    const beforeSum = summarizeGeometry(beforeGeom)
    expect(beforeSum.groups).toContain('kiosks')
    expect(beforeSum.groups).toContain('hall')
    expect(before.renderScene!.lineBrightness).toBeCloseTo(1 + Math.sin(5) * 0.2, 5)

    // Disconnect kiosk instancer -> kiosks disappear, hall remains intact
    world.disconnect('e3')
    const afterDisconnect = world.evaluateAt(5)
    const afterSum = summarizeGeometry(afterDisconnect.renderScene!.geometry)
    expect(afterSum.groups).not.toContain('kiosks')
    expect(afterSum.groups).toContain('hall')
    expect(afterSum.edgeCount).toBeLessThan(beforeSum.edgeCount)

    // Undo restores exact prior graph
    expect(world.undo()).toBe(true)
    const restored = world.evaluateAt(5)
    expect(summarizeGeometry(restored.renderScene!.geometry).edgeCount).toBe(beforeSum.edgeCount)
    world.dispose()
  })

  test('LCR-05 & LCR-07: shared clock across multiple views and deterministic time seek', () => {
    const world = createSampleWorld()
    const u1 = world.mountView('stage')
    const u2 = world.mountView('graph')
    const u3 = world.mountView('inspector')
    expect(world.mountedViewCount()).toBe(3)

    const at3A = world.seek(3.25)
    world.seek(8.0)
    const at3B = world.seek(3.25)
    expect(at3A.stateDigest).toBe(at3B.stateDigest)
    expect(at3A.renderScene!.camera.position).toEqual(at3B.renderScene!.camera.position)

    // Single clock advance moves time once regardless of 3 mounted views
    const stepped = world.advanceClock(0.5, false)
    expect(stepped.time).toBeCloseTo(3.75, 6)

    u1()
    u2()
    u3()
    expect(world.mountedViewCount()).toBe(0)
    world.dispose()
  })

  test('LCR-03, LCR-04, LCR-06 & LCR-08: dual-fence authored operator preserves human edit, extracts for cross-domain reuse, and survives durable reopen', () => {
    const world = createSampleWorld()
    const authored: AuthoredOperatorSpec = {
      id: 'authored-proximity-reveal-v1',
      opType: 'authored.proximityReveal',
      family: 'GEOMETRY',
      label: 'Proximity Reveal',
      description: 'Modulates edge and point visibility smoothly by distance to camera position.',
      inputs: [
        { name: 'geometry', kind: 'geometry' },
        { name: 'camera', kind: 'camera' },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: { revealRadius: 12, softness: 4 },
      source: `
        const geom = inputs.geometry ? ctx.geometry.clone(inputs.geometry) : ctx.geometry.empty();
        const camPos = inputs.camera ? inputs.camera.position : [0, 0, 0];
        const radius = Number(params.revealRadius) || 12;
        const soft = Math.max(0.5, Number(params.softness) || 4);
        const factor = (pt) => {
          const d = ctx.math.dist3(pt, camPos);
          return 1 - ctx.math.smoothstep(radius - soft, radius + soft, d);
        };
        for (const m of geom.meshes) {
          m.edges = m.edges.map((e) => {
            const mid = [(e.a[0] + e.b[0]) * 0.5, (e.a[1] + e.b[1]) * 0.5, (e.a[2] + e.b[2]) * 0.5];
            return { ...e, alpha: e.alpha * factor(mid) };
          });
        }
        for (const pc of geom.points) {
          pc.alphas = pc.points.map((pt, i) => (pc.alphas[i] ?? 1) * factor(pt));
        }
        return { geometry: geom };
      `,
    }

    // Prepare while live time advances and human edits an unrelated node (kiosk_rows)
    const prep = world.prepareExtension({
      operator: authored,
      addNodes: [
        {
          id: 'reveal_node',
          opType: 'authored.proximityReveal',
          family: 'GEOMETRY',
          label: 'Proximity Reveal',
          params: { revealRadius: 10, softness: 3 },
        },
      ],
      rewireTarget: {
        existingEdgeId: 'e4',
        insertNodeId: 'reveal_node',
        inPort: 'geometry',
        outPort: 'geometry',
      },
      addEdges: [
        { id: 'e_rev_cam', fromNode: 'cam', fromPort: 'camera', toNode: 'reveal_node', toPort: 'camera' },
      ],
      touchedNodeIds: ['reveal_node'],
    })

    // Advance time & perform concurrent unrelated human edit
    world.seek(6.0)
    world.setNodeParams('kiosk_rows', { countPerSide: 5 })

    // Activate: unrelated human edit survives AND new operator activates cleanly!
    const act = world.activateExtension(prep.preparedId)
    expect(act.status).toBe('applied')
    expect(act.preservedConcurrentEdits).toContain('kiosk_rows')
    expect(world.getNode('kiosk_rows')!.params.countPerSide).toBe(5)

    // Verify proximity reveal actually alters visible edge counts vs camera position
    const evalRevealed = world.evaluateAt(6.0)
    const sumRevealed = summarizeGeometry(evalRevealed.renderScene!.geometry)
    expect(sumRevealed.visibleEdgeCount).toBeLessThan(sumRevealed.edgeCount)

    // Extract reusable component and install in a structurally different 3D point-field world (LCR-04)
    const compPkg = world.extractReusableComponent({
      opType: 'authored.proximityReveal',
      nodeId: 'reveal_node',
      name: 'Camera Proximity Reveal',
      description: 'Reusable distance-based visibility modulator for meshes and point clouds.',
    })
    expect(compPkg.schema).toBe('theorem.procedural-component/1')

    const secondWorld = new ProceduralWorld({
      id: 'point-field-observatory',
      title: '3D Point Field Observatory',
      nodes: [
        { id: 'pf', opType: 'geom.pointField', family: 'GEOMETRY', label: 'Helix Field', params: { count: 400, radius: 7 } },
        { id: 'orbit', opType: 'camera.orbit', family: 'CAMERA', label: 'Orbit Cam', params: { radius: 9 } },
        { id: 'out', opType: 'render.lineScene', family: 'RENDER', label: 'Render', params: {} },
      ],
      edges: [
        { id: 's1', fromNode: 'orbit', fromPort: 'camera', toNode: 'out', toPort: 'camera' },
      ],
      outputNodeId: 'out',
    })
    secondWorld.installReusableComponent(compPkg)
    secondWorld.addNode({
      id: 'pf_reveal',
      opType: compPkg.operator.opType,
      family: 'GEOMETRY',
      label: 'Point Reveal',
      params: { revealRadius: 8, softness: 2.5 },
    })
    secondWorld.connect({ id: 's2', fromNode: 'pf', fromPort: 'geometry', toNode: 'pf_reveal', toPort: 'geometry' })
    secondWorld.connect({ id: 's3', fromNode: 'orbit', fromPort: 'camera', toNode: 'pf_reveal', toPort: 'camera' })
    secondWorld.connect({ id: 's4', fromNode: 'pf_reveal', fromPort: 'geometry', toNode: 'out', toPort: 'geometry' })

    const pfEval = secondWorld.evaluateAt(2.5)
    const pfSum = summarizeGeometry(pfEval.renderScene!.geometry as SceneGeometryStream)
    expect(pfSum.pointCount).toBe(400)
    expect(pfSum.visiblePointCount).toBeGreaterThan(0)
    expect(pfSum.visiblePointCount).toBeLessThan(400)

    // Durable package export + fresh-instance reopen preserves authored source & identical evaluation (LCR-08)
    const saved = world.exportPackage()
    const rawJson = JSON.stringify(saved)
    const reopened = ProceduralWorld.fromPackage(JSON.parse(rawJson))
    expect(reopened.listAuthoredOperators().length).toBe(1)
    expect(reopened.getNode('kiosk_rows')!.params.countPerSide).toBe(5)
    const reopenedEval = reopened.evaluateAt(6.0)
    expect(reopenedEval.stateDigest).toBe(evalRevealed.stateDigest)

    world.dispose()
    secondWorld.dispose()
    reopened.dispose()
  })
})
