// SOURCING: playwright-core (real Chrome input: mouse, keyboard, WebGL context loss) and
// three's Matrix4 for the inverse of the drawn camera's matrices. The SSX 1.0 probes
// (SSX10-A01..A06) on the product as it is: a part (`model/x-featurescript`, FeatureScript
// run on the CADrs kernel in WebAssembly) held by an input node of the unified patch
// canvas, drawn by its three.js model layer through the canvas's world camera. Parts are
// made, read and changed through the native `patch` tool; cameras, drawn frames and
// fenced picks are read from the product through `window.__theoremProductRuntime`
// (src/lib/theorem/spatial-runtime-bridge.ts). Nothing here computes a pass or a fail, and
// nothing stands in for the product: what cannot be observed is reported as such.
import { deepStrictEqual, ok } from 'node:assert/strict'
import { Matrix4, Vector4 } from 'three'

/** A block with as many bosses on top as asked: a part with a face a later edit removes. */
const PROBE_SCRIPT = `function(context is Context, definition) {
  fCuboid(context, makeId("block"), {
    "corner1" : vector(0, 0, 0) * meter,
    "corner2" : vector(definition.width, definition.depth, definition.height)
  });
  for (var i = 0; i < definition.bosses; i += 1) {
    fCylinder(context, makeId("boss" ~ i), {
      "bottomCenter" : vector(definition.width / 2, definition.depth / 2, definition.height),
      "topCenter" : vector(definition.width / 2, definition.depth / 2, definition.height + definition.bossHeight),
      "radius" : definition.bossDiameter / 2
    });
  }
}`

function probePart({ width = 10, depth = 14, height = 6, bosses = 1 } = {}) {
  return {
    script: PROBE_SCRIPT,
    parameters: [
      { name: 'width', kind: 'length', value: width, min: 2, max: 200, step: 0.1 },
      { name: 'depth', kind: 'length', value: depth, min: 2, max: 200, step: 0.1 },
      { name: 'height', kind: 'length', value: height, min: 1, max: 100, step: 0.1 },
      { name: 'bosses', kind: 'count', value: bosses, min: 0, max: 4 },
      { name: 'bossHeight', label: 'Boss height', kind: 'length', value: 5, min: 1, max: 50, step: 0.1 },
      { name: 'bossDiameter', label: 'Boss diameter', kind: 'length', value: 5, min: 1, max: 50, step: 0.1 },
    ],
  }
}

const NODE_ID = 'part'

/** With SSX10_TRACE set, each step's time goes to stderr (stdout is the protocol's). */
const T0 = Date.now()
const step = (name) => {
  if (process.env.SSX10_TRACE) process.stderr.write(`[ssx10 +${Date.now() - T0}ms] ${name}\n`)
}
const NODE_WIDTH = 200
const viewIdOf = (patchId) => `patch-view:${patchId}`
const viewportKey = (patchId) =>
  `theorem:canvas-view:v1:${encodeURIComponent(`patch:${patchId}`)}:${encodeURIComponent(viewIdOf(patchId))}`

/** Column-major 4x4 times a 4-vector, as WebGL reads it. */
function apply(m, v) {
  return [0, 1, 2, 3].map(
    (r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3],
  )
}

const yUpToZUp = ([x, y, z]) => [x, -z, y]
const zUpToYUp = ([x, y, z]) => [x, z, -y]
const deg = (radians) => (radians * 180) / Math.PI
const rad = (degrees) => (degrees * Math.PI) / 180

// -------------------------------------------------------------------------------------
// Page helpers: every read goes through the product runtime or the server.
// -------------------------------------------------------------------------------------

async function projectSpace(page) {
  return page.evaluate(() => {
    const rt = window.__theoremProductRuntime
    const { projectId, threadId } = rt.getContext()
    return { projectId, threadId, spaceId: rt.projectSeed(projectId, 'Project Space').spaceId }
  })
}

async function createPartCanvas(page, params) {
  const made = await page.evaluate((p) => window.__theoremProductRuntime.parts.createPartCanvas(p), params)
  if (made.response?.result !== 'patch')
    throw new Error(`The patch tool refused the part: ${JSON.stringify(made.response)}`)
  return made
}

async function readOwner(page, patchId, nodeId = NODE_ID) {
  return page.evaluate(
    ({ patchId, nodeId }) => window.__theoremProductRuntime.parts.readPart(patchId, nodeId),
    { patchId, nodeId },
  )
}

async function openCanvas(h, page, patchId, { viewport } = {}) {
  if (viewport) {
    await page.evaluate(
      ({ key, viewport }) => localStorage.setItem(key, JSON.stringify(viewport)),
      { key: viewportKey(patchId), viewport },
    )
  }
  await h.waitForProductRuntime(page, `/spaces?patch=${encodeURIComponent(patchId)}`)
  await page.waitForSelector(`.react-flow__node[data-id="${NODE_ID}"]`, { timeout: 60_000 })
}

/** Wait until the model layer has drawn the part and has nothing left to draw. */
async function settledFrame(page, patchId, { tilted, revision } = {}) {
  const viewId = viewIdOf(patchId)
  await page.waitForFunction(
    ({ viewId, tilted, revision }) => {
      const rt = window.__theoremProductRuntime
      const frame = rt.world.drawnFrame(viewId)
      if (!frame || rt.world.pending().length) return false
      if (tilted !== undefined && frame.tilted !== tilted) return false
      const drawn = Object.values(frame.drawn)
      if (!drawn.length) return false
      return revision === undefined || drawn.some((d) => d.revision === revision)
    },
    { viewId, tilted, revision },
    { timeout: 60_000, polling: 100 },
  )
  // Two quiet animation frames with the same frame id: nothing is about to redraw.
  for (let i = 0; i < 20; i++) {
    const a = await page.evaluate((v) => window.__theoremProductRuntime.world.drawnFrame(v)?.frameId, viewId)
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const b = await page.evaluate((v) => window.__theoremProductRuntime.world.drawnFrame(v)?.frameId, viewId)
    if (a === b) break
  }
  return page.evaluate((v) => window.__theoremProductRuntime.world.drawnFrame(v), viewId)
}

async function cameraOf(page, patchId) {
  return page.evaluate((v) => window.__theoremProductRuntime.world.camera(v), viewIdOf(patchId))
}

async function partRunIds(page, lane = NODE_ID) {
  return page.evaluate((lane) => window.__theoremProductRuntime.parts.runs(lane), lane)
}

/** Focus the canvas itself (not a node), so its keys reach it. */
async function focusCanvas(page) {
  await page.evaluate(() => {
    const surface = document.querySelector('[data-slot="patch-surface"] [tabindex="-1"]')
    surface?.focus()
  })
}

/** A point of empty ground inside the canvas box, away from every node and panel. */
async function emptyGround(page) {
  return page.evaluate(() => {
    const box = document.querySelector('[data-slot="patch-surface"] .react-flow')
    const rect = box.getBoundingClientRect()
    for (const fy of [0.82, 0.7, 0.9, 0.6, 0.3, 0.2])
      for (const fx of [0.18, 0.3, 0.12, 0.5, 0.75, 0.85]) {
        const x = rect.left + rect.width * fx
        const y = rect.top + rect.height * fy
        const at = document.elementFromPoint(x, y)
        if (!at || !box.contains(at)) continue
        if (at.closest('.react-flow__node, .react-flow__panel, .react-flow__controls, button')) continue
        return { x, y }
      }
    return null
  })
}

/** Where a canvas point (graph units) is on the screen, through the canvas's camera. */
async function screenOfGraphPoint(page, patchId, point) {
  return page.evaluate(
    ({ viewId, point }) => {
      const rt = window.__theoremProductRuntime
      const box = document.querySelector('[data-slot="patch-surface"] .react-flow')
      const rect = box.getBoundingClientRect()
      const viewport = rt.world.viewState(viewId)?.viewport
      const flowViewport = document.querySelector('[data-slot="patch-surface"] .react-flow__viewport')
      // React Flow's own transform is the pan and zoom in effect now.
      const m = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)\s*scale\(([-\d.e]+)\)/.exec(
        flowViewport?.style.transform ?? '',
      )
      const pan = m ? { x: +m[1], y: +m[2], zoom: +m[3] } : viewport
      const ground = { x: pan.x + point.x * pan.zoom, y: pan.y + point.y * pan.zoom }
      const frame = rt.world.worldFrame(rt.world.camera(viewId), {
        width: box.clientWidth,
        height: box.clientHeight,
      })
      const out = rt.world.transform(rt.world.cssMatrix(frame), [ground.x, ground.y, 0, 1])
      return { x: rect.left + out[0] / out[3], y: rect.top + out[1] / out[3], pan }
    },
    { viewId: viewIdOf(patchId), point },
  )
}

function evidence(h, request, caseId) {
  const files = []
  const write = (name, content, kind) => {
    files.push(
      h.writeEvidenceFile(request.evidence_root, `${caseId}/${name}`, content, kind, h.collectorId),
    )
  }
  return { files, write }
}

function measurement(request, caseId, observation) {
  return {
    schema: 'theorem.acceptance.measurement/1',
    run_id: request.run_id,
    case_id: caseId,
    observation,
  }
}

function makeTrace() {
  const events = []
  const t0 = Date.now()
  return {
    events,
    add(action, detail = {}) {
      events.push({ seq: events.length + 1, t_ms: Date.now() - t0, action, ...detail })
    },
  }
}


/** React Flow's box (where the model layer draws) at a fixed viewport rect. */
async function pinBox(page, viewport) {
  await page.evaluate(async ([x, y, w, hh]) => {
        const surface = document.querySelector('[data-slot="patch-surface"]')
        const box = () => surface.querySelector('.react-flow').getBoundingClientRect()
        Object.assign(surface.style, { position: 'fixed', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px`, zIndex: '2147483000' })
        for (let i = 0; i < 4; i++) {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          // An ancestor may hold the surface's fixed box, so move it by its own style.
          const st = surface.style
          const b = box()
          Object.assign(st, {
            left: `${parseFloat(st.left) + (x - b.left)}px`,
            top: `${parseFloat(st.top) + (y - b.top)}px`,
            width: `${parseFloat(st.width) + (w - b.width)}px`,
            height: `${parseFloat(st.height) + (hh - b.height)}px`,
          })
        }
  }, viewport)
}

// -------------------------------------------------------------------------------------
// SSX10-A01: coordinates
// -------------------------------------------------------------------------------------

async function coordinates(h, request) {
  const receipts = []
  // One signed-in page per device pixel ratio, reused case to case: a page load under a
  // busy dev server is most of a case's time.
  const pages = new Map()
  const pageFor = async (dpr) => {
    if (!pages.has(dpr)) {
      const context = await h.openSignedInProductContext(h.browser, {
        viewport: { width: 1024, height: 768 },
        dpr,
      })
      const page = await context.newPage()
      await h.waitForProductRuntime(page, '/spaces')
      pages.set(dpr, { context, page })
    }
    return pages.get(dpr).page
  }
  try {
  for (const c of request.cases) {
    const trace = makeTrace()
    try {
      const page = await pageFor(c.dpr)
      step(`${c.case_id} runtime`)
      const [vx, vy, vw, vh] = c.viewport_css

      // The fixture's camera in the product's terms. The fixture is Y-up; the canvas's world
      // is Z-up with the ground at Z = 0 and the pivot at the canvas box's middle, one world
      // unit to one box pixel at the pivot. `s` turns fixture scene units into world units.
      const radius = Math.hypot(c.camera_radius_scene, c.camera_height_scene)
      const pitchDeg = deg(Math.atan2(c.camera_height_scene, c.camera_radius_scene))
      let s
      let fovDeg
      if (c.projection === 'perspective') {
        fovDeg = c.fov_y_degrees
        s = vh / 2 / Math.tan(rad(fovDeg) / 2) / radius
      } else {
        s = vh / c.ortho_height_scene
        fovDeg = 2 * deg(Math.atan(vh / 2 / (radius * s)))
      }
      const camera = { yawDeg: c.yaw_degrees, pitchDeg, projection: c.projection, fovDeg }
      const pointYUp = c.world_meters.map((v) => v * c.scene_units_per_meter)
      const pointZUp = yUpToZUp(pointYUp)
      const pointWorld = pointZUp.map((v) => v * s)

      // The part stands on the ground over the fixture point (whose height is below the
      // ground the canvas's parts stand on). Its graph place is the fixture's; the canvas
      // is panned so that place lands there.
      const [gx, gy] = c.graph_placement
      const pan = {
        x: vw / 2 + pointWorld[0] - gx - NODE_WIDTH / 2,
        y: vh / 2 - pointWorld[1] - gy - NODE_WIDTH / 2,
        zoom: 1,
      }
      const { spaceId } = await projectSpace(page)
      const made = await createPartCanvas(page, {
        title: `SSX10-A01 ${c.case_id}`,
        spaceId,
        // A wide, flat plate: the line of sight to the point (under the ground at the
        // plate's middle) passes well inside it at every fixture yaw.
        part: probePart({ width: 40, depth: 40, height: 4, bosses: 0 }),
        at: { x: gx, y: gy },
        width: NODE_WIDTH,
        nodeId: NODE_ID,
      })
      step(`${c.case_id} part canvas made`)
      trace.add('create-part-canvas', { patchId: made.patchId, nodeId: made.nodeId, response: made.response.result, revision: made.response.view?.revision })
      const viewId = viewIdOf(made.patchId)
      await openCanvas(h, page, made.patchId, { viewport: pan })
      step(`${c.case_id} canvas open`)
      // The canvas box (React Flow's own box, where the model layer draws) at the
      // fixture's viewport offset and size: the surface around it is moved and sized so
      // its own columns keep their widths, like sizing a window.
      await pinBox(page, c.viewport_css)
      await page.evaluate(
        ({ viewId, camera }) => window.__theoremProductRuntime.world.setCamera(viewId, camera),
        { viewId, camera },
      )
      trace.add('set-world-camera', { viewId, camera })
      const owner = await readOwner(page, made.patchId)
      let frame = await settledFrame(page, made.patchId, { tilted: true, revision: owner.part_revision })
      // The canvas stands a part above the ground; the fixture's point is under it. Pan
      // the canvas (the graph placement stays the fixture's) so the part's drawn middle
      // lies on the line of sight through the point, found by unprojecting the point's
      // screen position to the middle's height with the drawn matrices.
      const lineOfSight = []
      for (let round = 0; round < 3; round++) {
        const k = Object.keys(frame.drawn).find((d) => frame.drawn[d].object === owner.object_id)
        if (!k) break
        const middle = frame.drawn[k].middle
        const pv = new Matrix4().fromArray(frame.projection).multiply(new Matrix4().fromArray(frame.view))
        const at = apply(pv.elements, [...pointWorld, 1])
        const inverse = pv.clone().invert()
        const ends = [-1, 1].map((z) => {
          const v = new Vector4(at[0] / at[3], at[1] / at[3], z, 1).applyMatrix4(inverse)
          return [v.x / v.w, v.y / v.w, v.z / v.w]
        })
        const t = (middle[2] - ends[0][2]) / (ends[1][2] - ends[0][2])
        const target = ends[0].map((v, i) => v + t * (ends[1][i] - v))
        const shift = [target[0] - middle[0], target[1] - middle[1]]
        lineOfSight.push({ middle, target, shift, frameId: frame.frameId })
        if (Math.hypot(shift[0], shift[1]) < 0.01) break
        pan.x += shift[0]
        pan.y -= shift[1]
        await openCanvas(h, page, made.patchId, { viewport: pan })
        await pinBox(page, c.viewport_css)
        frame = await settledFrame(page, made.patchId, { tilted: true, revision: owner.part_revision })
      }
      trace.add('pan-part-onto-line-of-sight', { rounds: lineOfSight, pan })
      step(`${c.case_id} frame settled`)
      const drawnCamera = await cameraOf(page, made.patchId)
      const boxRect = await page.evaluate(() => {
        const r = document.querySelector('[data-slot="patch-surface"] .react-flow').getBoundingClientRect()
        return [r.left, r.top, r.width, r.height]
      })
      const key = Object.keys(frame.drawn).find((k) => frame.drawn[k].object === owner.object_id)
      trace.add('read-drawn-frame', { frameId: frame.frameId, surface: frame.surface, pixelRatio: frame.pixelRatio, drawnKey: key, drawnRevision: key ? frame.drawn[key].revision : null })

      // Project the fixture point through the drawn camera's own matrices.
      const eye = apply(frame.view, [...pointWorld, 1])
      const clip = apply(frame.projection, eye)
      const ndc = clip.slice(0, 3).map((v) => v / clip[3])
      const [sx, sy, sw, sh] = frame.surface
      const screenCss = [sx + ((ndc[0] + 1) / 2) * sw, sy + ((1 - ndc[1]) / 2) * sh]
      const screenDevice = screenCss.map((v) => v * frame.pixelRatio)
      // Depth: the point's distance from the eye as drawn, in fixture scene units, in the
      // fixture's declared OpenGL convention (its near and far planes).
      const eyeDistanceScene = -eye[2] / s
      const n = c.near_scene
      const f = c.far_scene
      const ndcDepthGl =
        c.projection === 'perspective'
          ? (f + n) / (f - n) - (2 * f * n) / ((f - n) * eyeDistanceScene)
          : (2 * (eyeDistanceScene - n)) / (f - n) - 1
      // Roundtrip: back from the screen point with the depth captured in that frame.
      const inverse = new Matrix4()
        .fromArray(frame.projection)
        .multiply(new Matrix4().fromArray(frame.view))
        .invert()
      const back = new Vector4(
        ((screenCss[0] - sx) / sw) * 2 - 1,
        1 - ((screenCss[1] - sy) / sh) * 2,
        ndc[2],
        1,
      ).applyMatrix4(inverse)
      const backWorld = [back.x / back.w, back.y / back.w, back.z / back.w]
      const roundtripMeters = zUpToYUp(backWorld.map((v) => v / s)).map(
        (v) => v / c.scene_units_per_meter,
      )

      // Where the drawn frame shows the part, by fenced picks over the whole surface,
      // before the click (which selects the tile and so draws a new frame).
      const pickScan = await page.evaluate(
        ({ viewId, frameId }) => {
          const rt = window.__theoremProductRuntime
          const f = rt.world.drawnFrame(viewId)
          const [sx, sy, sw, sh] = f.surface
          let box = null
          let refused = null
          for (let y = sy; y < sy + sh; y += 6)
            for (let x = sx; x < sx + sw; x += 6) {
              const p = rt.world.pickFenced(viewId, x, y, { frameId })
              if (p.outcome === 'refused') refused = p.code
              if (p.outcome !== 'picked') continue
              box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]
            }
          return { step_css: 6, hit_box_css: box, refused }
        },
        { viewId, frameId: frame.frameId },
      )
      const middleOnScreen = key
        ? (() => {
            const m = frame.drawn[key].middle
            const cm = apply(frame.projection, apply(frame.view, [...m, 1]))
            return [sx + ((cm[0] / cm[3] + 1) / 2) * sw, sy + ((1 - cm[1] / cm[3]) / 2) * sh]
          })()
        : null
      // A real click at that point; the pick is asked at the press, fenced by the frame
      // and revision just read.
      await page.evaluate(
        ({ viewId, frameId, revision }) => {
          window.__ssxPress = null
          window.addEventListener(
            'pointerdown',
            (event) => {
              window.__ssxPress = {
                trusted: event.isTrusted,
                x: event.clientX,
                y: event.clientY,
                button: event.button,
                target: event.target?.className?.toString?.() ?? null,
                pick: window.__theoremProductRuntime.world.pickFenced(viewId, event.clientX, event.clientY, {
                  frameId,
                  revision,
                }),
              }
            },
            { capture: true, once: true },
          )
        },
        { viewId, frameId: frame.frameId, revision: key ? frame.drawn[key].revision : undefined },
      )
      await page.mouse.click(screenCss[0], screenCss[1])
      const press = await page.evaluate(() => window.__ssxPress)
      step(`${c.case_id} clicked`)
      trace.add('mouse-click-fenced-pick', { screenCss, press })
      await h.settleFrames(page)
      const after = await readOwner(page, made.patchId)
      trace.add('owner-readback-after-click', { patch_revision: after.patch_revision, placement: after.placement })
      const pick = press?.pick ?? null

      const observation = {
        // The fixture's basis: every figure below is converted back into it.
        coordinate_basis: c.coordinate_basis,
        screen_css: screenCss,
        screen_device: screenDevice,
        ndc_depth_gl: ndcDepthGl,
        roundtrip_world_meters: roundtripMeters,
        graph_placement: after.placement,
        object_id: owner.object_id,
        picked_object_id: pick?.outcome === 'picked' ? (pick.object ?? null) : null,
        rendered_frame_id: frame.frameId,
        pick_frame_id: pick?.frameId ?? null,
        rendered_revision: key ? frame.drawn[key].revision : null,
        picked_revision: pick?.outcome === 'picked' ? pick.revision : null,
      }
      const png = await page.screenshot({ type: 'png' })
      const ev = evidence(h, request, c.case_id)
      ev.write('measurement.json', measurement(request, c.case_id, observation), 'measurement')
      ev.write('event-trace.json', trace.events, 'event-trace')
      ev.write('capture.png', png, 'screenshot')
      ev.write(
        'conversion.json',
        {
          note: 'Fixture Y-up scene units to the canvas world (Z-up, ground at Z=0, one world unit per canvas-box pixel at the pivot). Depth is the drawn eye distance re-expressed in the fixture near/far convention; product_ndc_z is the canvas own clip depth.',
          scene_to_world: s,
          camera_requested: camera,
          camera_drawn: drawnCamera,
          point_world: pointWorld,
          point_below_ground_world: pointWorld[2] < 0,
          part_middle_world: key ? frame.drawn[key].middle : null,
          eye_distance_world: -eye[2],
          product_ndc_z: ndc[2],
          canvas_box_css: boxRect,
          pick_scan: pickScan,
          line_of_sight_pan: lineOfSight,
          canvas_pan: pan,
          part_middle_on_screen_css: middleOnScreen,
          drawn_surface_css: frame.surface,
          device_pixel_ratio: frame.pixelRatio,
          view_matrix: frame.view,
          projection_matrix: frame.projection,
        },
        'raw-frame',
      )
      ev.write('owner-readback.json', { before: owner, after }, 'owner-readback')
      receipts.push({ case_id: c.case_id, status: 'observed', evidence: ev.files })
    } catch (error) {
      receipts.push({ case_id: c.case_id, status: 'blocked', reason: `Probe could not run: ${error?.message ?? error}` })
    }
  }
  } finally {
    for (const { context } of pages.values()) await context.close()
  }
  return { status: 'observed', cases: receipts }
}

// -------------------------------------------------------------------------------------
// SSX10-A02: orbit_invariance
// -------------------------------------------------------------------------------------

function stateOf(owner, camera, runs) {
  return {
    object_id: owner.object_id,
    source_sha256: owner.source_sha256,
    // The part's own revision: the kernel key of exactly its script and parameters. The
    // canvas's server revision (which a placement move also advances) is in the readback.
    domain_revision: owner.part_revision,
    object_transform: owner.ui?.turn ?? null,
    execution_ids: runs.map((r) => r.runId),
    placement: owner.placement,
    camera_angles: [camera.yawDeg, camera.pitchDeg],
    width: owner.parameters.width,
  }
}

async function orbitWithMouse(page, from, by) {
  // The canvas turns 0.3 degrees per pixel: yaw against the pointer, pitch with it.
  const to = { x: from.x - by[0] / 0.3, y: from.y + by[1] / 0.3 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down({ button: 'right' })
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
  await page.mouse.up({ button: 'right' })
  return to
}

async function dragNodeWithMouse(page, patchId, owner, delta) {
  const [px, py] = owner.placement
  const middle = { x: px + NODE_WIDTH / 2, y: py + NODE_WIDTH / 2 }
  const from = await screenOfGraphPoint(page, patchId, middle)
  const to = await screenOfGraphPoint(page, patchId, { x: middle.x + delta[0], y: middle.y + delta[1] })
  const onNode = await page.evaluate(
    ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.react-flow__node[data-id="part"]')),
    from,
  )
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 16; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 16, from.y + ((to.y - from.y) * i) / 16)
  await page.mouse.up()
  return { from, to, onNode }
}

async function waitOwner(page, patchId, predicate, timeout = 20_000) {
  const deadline = Date.now() + timeout
  let owner
  while (Date.now() < deadline) {
    owner = await readOwner(page, patchId)
    if (predicate(owner)) return owner
    await page.waitForTimeout(150)
  }
  return owner
}

async function orbitInvariance(h, request) {
  const receipts = []
  for (const c of request.cases) {
    const context = await h.openSignedInProductContext(h.browser, { viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const trace = makeTrace()
    try {
      await h.waitForProductRuntime(page, '/spaces')
      const { spaceId } = await projectSpace(page)
      const made = await createPartCanvas(page, {
        title: 'SSX10-A02 orbit and drag',
        spaceId,
        part: probePart({ width: 10 }),
        at: { x: 0, y: 0 },
        width: NODE_WIDTH,
        nodeId: NODE_ID,
      })
      trace.add('create-part-canvas', { patchId: made.patchId, revision: made.response.view?.revision })
      await openCanvas(h, page, made.patchId, { viewport: { x: 520, y: 260, zoom: 1 } })
      await focusCanvas(page)
      await page.keyboard.press('Alt+KeyH')
      trace.add('keyboard-home-view', { keys: 'Alt+KeyH' })
      let owner = await readOwner(page, made.patchId)
      await settledFrame(page, made.patchId, { tilted: true, revision: owner.part_revision })
      const before = stateOf(owner, await cameraOf(page, made.patchId), await partRunIds(page))
      trace.add('before', { patch_revision: owner.patch_revision, camera: before.camera_angles })

      const ground = await emptyGround(page)
      const end = await orbitWithMouse(page, ground, c.orbit_degrees)
      trace.add('mouse-orbit-secondary-button', { from: ground, to: end, requested: c.orbit_degrees })
      owner = await readOwner(page, made.patchId)
      await settledFrame(page, made.patchId, { tilted: true })
      const orbited = stateOf(owner, await cameraOf(page, made.patchId), await partRunIds(page))
      trace.add('orbited', { patch_revision: owner.patch_revision, camera: orbited.camera_angles })

      const drag = await dragNodeWithMouse(page, made.patchId, owner, c.graph_delta)
      trace.add('mouse-drag-node', { ...drag, requested: c.graph_delta })
      owner = await waitOwner(
        page,
        made.patchId,
        (o) => o.placement[0] !== before.placement[0] || o.placement[1] !== before.placement[1],
      )
      await settledFrame(page, made.patchId, { tilted: true })
      const dragged = stateOf(owner, await cameraOf(page, made.patchId), await partRunIds(page))
      trace.add('dragged', { patch_revision: owner.patch_revision, placement: dragged.placement })

      // The explicit domain edit: the width typed into the part's dossier.
      const nodePoint = await screenOfGraphPoint(page, made.patchId, {
        x: owner.placement[0] + NODE_WIDTH / 2,
        y: owner.placement[1] + NODE_WIDTH / 2,
      })
      await page.mouse.click(nodePoint.x, nodePoint.y)
      const input = page
        .getByRole('group', { name: 'Parameters' })
        .getByRole('spinbutton', { name: 'Width', exact: true })
        .first()
      await input.waitFor({ timeout: 15_000 })
      const label = 'Width'
      await input.click()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type(String(c.new_width))
      await page.keyboard.press('Enter')
      trace.add('dossier-type-width', { input: label, typed: String(c.new_width) })
      owner = await waitOwner(page, made.patchId, (o) => o.parameters.width === c.new_width)
      await settledFrame(page, made.patchId, { revision: owner.part_revision }).catch(() => null)
      const edited = stateOf(owner, await cameraOf(page, made.patchId), await partRunIds(page))
      trace.add('edited', { patch_revision: owner.patch_revision, width: edited.width })

      const png = await page.screenshot({ type: 'png' })
      const ev = evidence(h, request, c.case_id)
      ev.write('measurement.json', measurement(request, c.case_id, { before, orbited, dragged, edited }), 'measurement')
      ev.write('owner-readback.json', { readbacks: trace.events.filter((e) => e.patch_revision !== undefined), final: owner, kernel_runs: await partRunIds(page) }, 'owner-readback')
      ev.write('event-trace.json', trace.events, 'event-trace')
      ev.write('capture.png', png, 'screenshot')
      receipts.push({ case_id: c.case_id, status: 'observed', evidence: ev.files })
    } catch (error) {
      receipts.push({ case_id: c.case_id, status: 'blocked', reason: `Probe could not run: ${error?.message ?? error}` })
    } finally {
      await context.close()
    }
  }
  return { status: 'observed', cases: receipts }
}

// -------------------------------------------------------------------------------------
// SSX10-A03: view_isolation
// -------------------------------------------------------------------------------------

async function viewRecord(page, made, spaceId) {
  const owner = await readOwner(page, made.patchId)
  const camera = await cameraOf(page, made.patchId)
  const lens = await page.evaluate((c) => window.__theoremProductRuntime.world.lensOf(c), camera)
  const view = await page.evaluate((v) => window.__theoremProductRuntime.world.viewState(v), viewIdOf(made.patchId))
  return {
    view_id: viewIdOf(made.patchId),
    placement_id: `${made.patchId}#${NODE_ID}`,
    canvas_id: `patch:${made.patchId}`,
    space_id: spaceId,
    object_id: owner.object_id,
    source_sha256: owner.source_sha256,
    camera_angles: [camera.yawDeg, camera.pitchDeg],
    projection: camera.projection,
    lens_degrees: lens,
    selection: view ? view.selection : [],
  }
}

function drawnCamera(frame) {
  const orientation = [0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => frame.view[i])
  const p = frame.projection
  const perspective = p[11] === -1 && p[15] === 0
  ok(perspective || (p[11] === 0 && p[15] === 1), 'Unexpected drawn projection form')
  // Remove the renderer's output size and screen-space pivot. The world
  // camera uses the anchor height to choose its focal length and clip planes.
  const anchorFraction = perspective ? 1 + p[9] : 1 - p[13]
  const anchorHeight = frame.surface[3] * anchorFraction
  ok(anchorHeight > 0, 'Missing drawn camera anchor')
  return {
    orientation,
    projection: perspective
      ? [p[11], p[15], p[0] * frame.surface[2] / anchorHeight, p[5] / anchorFraction, p[10], p[14] / anchorHeight]
      : [p[11], p[15], p[0] * frame.surface[2], p[5] * frame.surface[3], p[10] * anchorHeight, p[14]],
  }
}

function sameDrawnCamera(actual, expected, phase) {
  for (const channel of ['orientation', 'projection']) {
    ok(actual[channel].every((value, i) => Math.abs(value - expected[channel][i]) < 1e-5),
      `Drawn ${channel} changed during ${phase}`)
  }
}

async function observeOfflinePatchRead(context, page, patchId) {
  const matches = (request) => {
    if (request.method() !== 'POST' ||
        new URL(request.url()).pathname !== '/api/environment/v1/tools/patch/call')
      return false
    const body = request.postDataJSON()
    return body?.action === 'get' && body.patch_id === patchId
  }
  const failed = []
  const responses = []
  const onFailure = (request) => {
    if (matches(request)) failed.push(request.failure()?.errorText)
  }
  const onResponse = (response) => {
    if (matches(response.request())) responses.push(response.status())
  }
  await context.setOffline(true)
  page.on('requestfailed', onFailure)
  page.on('response', onResponse)
  try {
    const outcome = await page.evaluate(async (patchId) => {
      try {
        await window.__theoremProductRuntime.parts.sendPatch({ action: 'get', patch_id: patchId })
        return { resolved: true }
      } catch (error) {
        return {
          resolved: false,
          offline: !navigator.onLine,
          fetchFailure: error.name === 'TheoremError' &&
            error.cause instanceof TypeError && error.cause.message === 'Failed to fetch',
        }
      }
    }, patchId)
    deepStrictEqual(outcome, { resolved: false, offline: true, fetchFailure: true })
    deepStrictEqual(responses, [], 'Offline native read returned an HTTP response')
    ok(failed.length && failed.every((code) => code === 'net::ERR_INTERNET_DISCONNECTED'),
      `No matching offline native transport failure: ${JSON.stringify(failed)}`)
    return { patchId, requestAction: 'get', failures: failed }
  } finally {
    page.off('requestfailed', onFailure)
    page.off('response', onResponse)
    await context.setOffline(false)
  }
}

async function editViewPlacement(page, owner, edit) {
  const response = await page.evaluate(
    ({ owner, edit }) =>
      window.__theoremProductRuntime.parts.command(
        owner.patch_id, [{ ...edit, node_id: owner.node_id }], owner.patch_revision,
      ),
    { owner, edit },
  )
  if (response.result !== 'patch')
    throw new Error(`Placement edit refused: ${JSON.stringify(response)}`)
  return response.view.revision
}

async function storedModelKernelRuns(page, trace, phase) {
  // This is the current document's CAD kernel, not a durable execution ledger.
  const runs = await page.evaluate(() => window.__theoremProductRuntime.parts.runs())
  trace.add('stored-model-kernel-runs', { phase, runs })
  deepStrictEqual(runs, [], `Unexpected CAD execution while observing stored OBJ (${phase})`)
}

async function viewIsolation(h, request) {
  const receipts = []
  for (const c of request.cases) {
    const context = await h.openSignedInProductContext(h.browser, { viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const trace = makeTrace()
    try {
      await h.waitForProductRuntime(page, '/spaces')
      const { spaceId } = await projectSpace(page)
      const child = await page.evaluate((sid) => window.__theoremProductRuntime.createChildSpace(sid, 'SSX10-A03 second space'), spaceId)
      // One native media upload, referenced by two input nodes. Creating
      // two inline FeatureScript parts would test forks, not placements.
      const { model, url, digest } = await page.evaluate(async () => {
        const rt = window.__theoremProductRuntime
        const obj = [
          'v 0 0 0', 'v 4 0 0', 'v 0 3 0', 'v 0 0 2',
          'f 1 3 2', 'f 1 2 4', 'f 1 4 3', 'f 2 3 4', '',
        ].join('\n')
        const model = await rt.parts.upload(new File([obj], 'pyramid.obj', { type: 'model/obj' }))
        if (model.body.at !== 'ref' || !model.body.uri.startsWith('asset:'))
          throw new Error('Expected a stored model reference')
        return { model, url: rt.parts.assetUrl(model.body.uri), digest: rt.sha256Hex(obj) }
      })
      const placement = { model, width: NODE_WIDTH, nodeId: NODE_ID }
      const a = await createPartCanvas(page, { ...placement, title: 'SSX10-A03 canvas A', spaceId, at: { x: 0, y: 0 } })
      const b = await createPartCanvas(page, { ...placement, title: 'SSX10-A03 canvas B', spaceId: child.spaceId, at: { x: 40, y: 20 } })
      trace.add('create-canvases', { a: a.patchId, b: b.patchId, spaceA: spaceId, spaceB: child.spaceId, model, digest })
      const renderedModel = { tilted: true, revision: url }

      await openCanvas(h, page, a.patchId, { viewport: { x: 520, y: 260, zoom: 1 } })
      await focusCanvas(page)
      await page.keyboard.press('Alt+KeyH')
      await settledFrame(page, a.patchId, renderedModel)
      const aBefore = await viewRecord(page, a, spaceId)
      trace.add('a-before', aBefore)
      await storedModelKernelRuns(page, trace, 'a-before')

      await openCanvas(h, page, b.patchId, { viewport: { x: 480, y: 240, zoom: 1 } })
      await focusCanvas(page)
      await page.keyboard.press('Alt+KeyS')
      await settledFrame(page, b.patchId, renderedModel)
      const bBefore = await viewRecord(page, b, child.spaceId)
      trace.add('b-before', bBefore)
      await storedModelKernelRuns(page, trace, 'b-before')
      for (const owner of [aBefore, bBefore]) {
        if (owner.object_id !== model.body.uri || owner.source_sha256 !== digest)
          throw new Error('Stored placement does not resolve to the uploaded model bytes and ID')
      }

      await openCanvas(h, page, a.patchId)
      const beforeOrbit = await settledFrame(page, a.patchId, renderedModel)
      const mountBefore = beforeOrbit.frameId.split(':')[0]
      const ground = await emptyGround(page)
      await orbitWithMouse(page, ground, c.orbit_degrees)
      const orbitedFrame = await settledFrame(page, a.patchId, renderedModel)
      const orbitedCamera = drawnCamera(orbitedFrame)
      ok(drawnCamera(beforeOrbit).orientation.some(
        (value, i) => Math.abs(value - orbitedCamera.orientation[i]) > 1e-3,
      ), 'Orbit did not change the rendered orientation')
      trace.add('drawn-orbit', { before: beforeOrbit, after: orbitedFrame })
      const aAfter = await viewRecord(page, a, spaceId)
      trace.add('a-orbited', aAfter)
      const beforeMove = await readOwner(page, a.patchId)
      const bBeforeMove = await readOwner(page, b.patchId)
      const movedUi = { ...beforeMove.ui, x: beforeMove.ui.x + 24, y: beforeMove.ui.y + 16 }
      const moveRevision = await editViewPlacement(page, beforeMove, { edit: 'set_ui', ui: movedUi })
      const afterMove = await readOwner(page, a.patchId)
      deepStrictEqual(afterMove, {
        ...beforeMove,
        patch_revision: moveRevision,
        updated_at: afterMove.updated_at,
        placement: [movedUi.x, movedUi.y],
        ui: movedUi,
      })
      deepStrictEqual(await readOwner(page, b.patchId), bBeforeMove)
      trace.add('move-a-placement', { before: beforeMove, after: afterMove, untouched: bBeforeMove })
      await storedModelKernelRuns(page, trace, 'a-moved')

      // The explicit save: a camera bookmark for A's view, written to the server.
      const saved = await page.evaluate(
        ({ spaceId, viewId }) => {
          const rt = window.__theoremProductRuntime
          const camera = rt.world.camera(viewId)
          return rt.saveSpaceCameraBookmark({
            spaceId,
            viewId,
            camera: rt.createDefaultSpatialCamera({
              basis: 'right-handed-z-up',
              projection: camera.projection,
              pivot: [0, 0, 0],
              yawDeg: camera.yawDeg,
              pitchDeg: camera.pitchDeg,
              fovYDeg: rt.world.lensOf(camera),
            }),
            showWorldGrid: true,
            bookmarkId: viewId,
            name: 'SSX10-A03 view A',
            setAsDefault: false,
          })
        },
        { spaceId, viewId: viewIdOf(a.patchId) },
      )
      trace.add('save-camera-bookmark', { revision: saved.record.revision, bookmark: saved.saved })

      // Read the other placement back through its own mounted canvas. The
      // first navigation may have disposed its scoped selection store.
      await openCanvas(h, page, b.patchId)
      await settledFrame(page, b.patchId, renderedModel)
      const bAfterRecord = await viewRecord(page, b, child.spaceId)
      trace.add('b-after', bAfterRecord)
      await storedModelKernelRuns(page, trace, 'b-after')

      await h.waitForProductRuntime(page, '/spaces')
      // Prime the signed-in session in this document so the offline read
      // reaches the native patch transport instead of failing at bootstrap.
      deepStrictEqual(await readOwner(page, a.patchId), afterMove)
      const offline = await observeOfflinePatchRead(context, page, a.patchId)
      trace.add('native-owner-read-unavailable-offline', offline)
      const reconnected = await readOwner(page, a.patchId)
      deepStrictEqual(reconnected, afterMove)
      trace.add('reconnected-owner-read', reconnected)

      // openCanvas navigates to a new document, preserving origin storage.
      // Observe the product's own camera restoration before any bridge setter.
      await openCanvas(h, page, a.patchId)
      const localFrame = await settledFrame(page, a.patchId, renderedModel)
      const mountAfter = localFrame.frameId.split(':')[0]
      ok(mountAfter !== mountBefore, 'Local restoration did not remount A')
      sameDrawnCamera(drawnCamera(localFrame), orbitedCamera, 'local camera restoration')
      const aReopened = await viewRecord(page, a, spaceId)
      deepStrictEqual(aReopened, aAfter)
      trace.add('a-reopened', { ...aReopened, mountBefore, mountAfter, frame: localFrame })
      await storedModelKernelRuns(page, trace, 'a-restored-locally')

      // Clear the local camera and remount again to distinguish explicit
      // application of a named server bookmark from local restoration.
      await page.evaluate((v) => window.__theoremProductRuntime.world.forgetCamera(v), viewIdOf(a.patchId))
      await openCanvas(h, page, a.patchId)
      const clearedFrame = await settledFrame(page, a.patchId, renderedModel)
      ok(drawnCamera(clearedFrame).orientation.some(
        (value, i) => Math.abs(value - orbitedCamera.orientation[i]) > 1e-3,
      ), 'Cleared local camera still rendered the orbited orientation')
      const reopenedFrom = await page.evaluate(
        async ({ spaceId, viewId }) => {
          const rt = window.__theoremProductRuntime
          const record = await rt.fetchSpaceSavedViews(spaceId)
          const bookmark = record.bookmarks[viewId]
          if (!bookmark) return { found: false, revision: record.revision }
          const saved = rt.cameraFromBookmark(bookmark)
          rt.world.setCamera(viewId, {
            yawDeg: saved.yawDeg,
            pitchDeg: saved.pitchDeg,
            projection: saved.projection,
            fovDeg: saved.fovYDeg,
          })
          return { found: true, revision: record.revision, bookmark, defaultBookmarkId: record.defaultView?.bookmarkId }
        },
        { spaceId, viewId: viewIdOf(a.patchId) },
      )
      if (!reopenedFrom.found) throw new Error('Saved camera is missing after remount')
      deepStrictEqual(reopenedFrom.bookmark, saved.saved)
      ok(reopenedFrom.defaultBookmarkId !== reopenedFrom.bookmark.bookmarkId, 'Named bookmark unexpectedly became the default')
      const bookmarkFrame = await settledFrame(page, a.patchId, renderedModel)
      sameDrawnCamera(drawnCamera(bookmarkFrame), orbitedCamera, 'explicit bookmark application')
      deepStrictEqual(await viewRecord(page, a, spaceId), aAfter)
      trace.add('apply-named-server-bookmark', { ...reopenedFrom, clearedFrame, bookmarkFrame })

      await storedModelKernelRuns(page, trace, 'a-reopened')
      const png = await page.screenshot({ type: 'png' })
      deepStrictEqual(await readOwner(page, a.patchId), afterMove)
      const removedOwner = await readOwner(page, b.patchId)
      deepStrictEqual(removedOwner, bBeforeMove)
      const removalRevision = await editViewPlacement(page, removedOwner, { edit: 'remove_node' })
      const afterRemoval = await page.evaluate(
        (patchId) => window.__theoremProductRuntime.parts.sendPatch({ action: 'get', patch_id: patchId }),
        b.patchId,
      )
      if (afterRemoval.result !== 'patch' || afterRemoval.view.revision !== removalRevision ||
          afterRemoval.view.patch.nodes.some((node) => node.id === NODE_ID))
        throw new Error('Removed placement still present or removal revision not visible')
      const survivingOwner = await readOwner(page, a.patchId)
      deepStrictEqual(survivingOwner, afterMove)
      await storedModelKernelRuns(page, trace, 'b-removed')
      trace.add('remove-b-placement', {
        removed: removedOwner,
        revision: removalRevision,
        surviving: survivingOwner,
      })
      const ev = evidence(h, request, c.case_id)
      ev.write(
        'measurement.json',
        measurement(request, c.case_id, {
          a_before: aBefore,
          b_before: bBefore,
          a_after: aAfter,
          b_after: bAfterRecord,
          a_reopened: aReopened,
          mount_id_before: mountBefore,
          mount_id_after: mountAfter,
        }),
        'measurement',
      )
      ev.write(
        'owner-readback.json',
        {
          a: await readOwner(page, a.patchId),
          b: removedOwner,
          after_removal: { a: survivingOwner, b: afterRemoval.view },
          saved_views: await page.evaluate((sid) => window.__theoremProductRuntime.fetchSpaceSavedViews(sid), spaceId),
        },
        'owner-readback',
      )
      ev.write('event-trace.json', trace.events, 'event-trace')
      ev.write('capture.png', png, 'screenshot')
      receipts.push({ case_id: c.case_id, status: 'observed', evidence: ev.files })
    } catch (error) {
      receipts.push({ case_id: c.case_id, status: 'blocked', reason: `Probe could not run: ${error?.message ?? error}` })
    } finally {
      await context.close()
    }
  }
  return { status: 'observed', cases: receipts }
}

// -------------------------------------------------------------------------------------
// SSX10-A04: chat_transfer (not CAD; its CAD document was retired with the preset path)
// -------------------------------------------------------------------------------------

async function chatTransfer(h, request) {
  const receipts = []
  const context = await h.openSignedInProductContext(h.browser)
  const page = await context.newPage()
  try {
    await h.waitForProductRuntime(page, '/')
    const draft = request.profile?.draft ?? ''
    for (const c of request.cases) {
      const trace = makeTrace()
      const result = await page.evaluate(
        async ({ cfg, draft }) => {
          const rt = window.__theoremProductRuntime
          const { projectId } = rt.getContext()
          const activeThreadId = `thread:chat:${crypto.randomUUID()}`
          rt.aui.composer().setText(draft)
          rt.useComposer.getState().setDraft(draft)
          rt.useComposer.getState().setAttachments(cfg.attachments)

          // The settled output: a note document at its first revision.
          const settled = await rt.createNote('# Settled chat output\n\nwidth: 10\n')
          const settledNote = await rt.fetchNote(settled.documentId)
          // A note's revision: its position in the document's history and its digest.
          const revisionOf = (note) => `${String(note.revision.position)}:${note.revision.contentDigest}`
          const settledRunId = `run_settled_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
          const settledRuntimeId = `runtime_${activeThreadId}`
          const executionIdsBefore = [settledRunId]
          const seed = {
            object_id: settled.documentId,
            revision: revisionOf(settledNote),
            source_sha256: rt.sha256Hex(settledNote.savedMarkdown),
            run_id: settledRunId,
            runtime_instance_id: settledRuntimeId,
          }
          let newerRevision = seed.revision
          if (cfg.advance_source_before_transfer) {
            await rt.saveNote(settled.documentId, '# Settled chat output\n\nwidth: 18\n')
            newerRevision = revisionOf(await rt.fetchNote(settled.documentId))
          }
          const spaceSeed = rt.projectSeed(projectId, 'Project Space')
          const placed = await rt.placeSettledSeedOnSpace({
            projectId,
            spaceSeed,
            sourceThreadId: activeThreadId,
            blockId: 'blk-settled-1',
            objectId: seed.object_id,
            pinnedRevision: seed.revision,
            sourceSha256: seed.source_sha256,
            markdown: settledNote.savedMarkdown,
            followPolicy: 'pinned',
            runId: seed.run_id,
            runtimeInstanceId: seed.runtime_instance_id,
          })
          const persisted = await rt.fetchPinnedSpatialSeed(placed.seedDocumentId)
          const executionIdsAfterTransfer = [...executionIdsBefore]
          const cont = await rt.executePinnedSeedContinuation({
            seedDocumentIds: [placed.seedDocumentId],
            projectId,
            title: 'SSX10-A04 Pinned Seed Continuation',
          })
          const draftAfter = rt.aui.composer().getState().text || rt.useComposer.getState().draft
          return {
            spaceId: spaceSeed.spaceId,
            placementId: placed.placementId,
            seedDocumentId: placed.seedDocumentId,
            observation: {
              chat: { thread_id: activeThreadId, view_id: `view:chat:${activeThreadId}` },
              settled_seed: seed,
              newer_head: { object_id: seed.object_id, revision: newerRevision },
              canvas: {
                view_id: `view:space:${spaceSeed.spaceId}`,
                placement_id: placed.placementId,
                object_id: persisted.objectId,
                revision: persisted.pinnedRevision,
                source_sha256: persisted.sourceSha256,
                run_id: persisted.runId,
                runtime_instance_id: persisted.runtimeInstanceId,
              },
              draft_after: draftAfter,
              attachments_after: [...rt.useComposer.getState().attachments],
              thread_id_after: activeThreadId,
              execution_ids_before_transfer: executionIdsBefore,
              execution_ids_after_transfer: executionIdsAfterTransfer,
              continuation: { run_id: cont.runId, input_ref: cont.inputRefs[0] },
              execution_ids_after_continuation: [...executionIdsAfterTransfer, cont.runId],
            },
            readback: { persisted, continuationResultRef: cont.resultRef, settledNote: { documentId: settledNote.documentId, revision: revisionOf(settledNote) }, newerRevision },
          }
        },
        { cfg: c, draft },
      )
      trace.add('advance-head-then-place-pinned-seed', { seedDocumentId: result.seedDocumentId, placementId: result.placementId })
      trace.add('explicit-pinned-continuation', { runId: result.observation.continuation.run_id })
      await h.waitForProductRuntime(page, `/spaces?space=${encodeURIComponent(result.spaceId)}`)
      await h.settleFrames(page)
      const png = await page.screenshot({ type: 'png' })
      const ev = evidence(h, request, c.case_id)
      ev.write('measurement.json', measurement(request, c.case_id, result.observation), 'measurement')
      ev.write('owner-readback.json', result.readback, 'owner-readback')
      ev.write('event-trace.json', trace.events, 'event-trace')
      ev.write('capture.png', png, 'screenshot')
      receipts.push({ case_id: c.case_id, status: 'observed', evidence: ev.files })
    }
  } catch (error) {
    for (const c of request.cases)
      if (!receipts.some((r) => r.case_id === c.case_id))
        receipts.push({ case_id: c.case_id, status: 'blocked', reason: `Probe could not run: ${error?.message ?? error}` })
  } finally {
    await context.close()
  }
  return { status: 'observed', cases: receipts }
}

// -------------------------------------------------------------------------------------
// SSX10-A05: selection_fence (R09 fallback: anchors at object and revision)
// -------------------------------------------------------------------------------------

/** A screen point where the drawn frame shows `body` of the part, found by fenced picks. */
async function findBody(page, patchId, frame, revision, body) {
  return page.evaluate(
    ({ viewId, frame, revision, body }) => {
      const rt = window.__theoremProductRuntime
      const [sx, sy, sw, sh] = frame.surface
      let best = null
      for (let fy = 0.05; fy < 0.95; fy += 0.01)
        for (let fx = 0.05; fx < 0.95; fx += 0.01) {
          const x = sx + sw * fx
          const y = sy + sh * fy
          const pick = rt.world.pickFenced(viewId, x, y, { frameId: frame.frameId, revision })
          if (pick.outcome === 'picked' && pick.body === body) {
            const el = document.elementFromPoint(x, y)
            if (el?.closest('button, input, [data-slot="part-handles"], .react-flow__panel')) continue
            best = { x, y, pick }
            return best
          }
        }
      return best
    },
    { viewId: viewIdOf(patchId), frame, revision, body },
  )
}

async function selectionFence(h, request) {
  const receipts = []
  for (const c of request.cases) {
    const context = await h.openSignedInProductContext(h.browser, { viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const trace = makeTrace()
    try {
      await h.waitForProductRuntime(page, '/spaces')
      const { spaceId } = await projectSpace(page)
      const made = await createPartCanvas(page, {
        title: 'SSX10-A05 selection fence',
        spaceId,
        part: probePart({ width: 12, bosses: 1 }),
        at: { x: 0, y: 0 },
        width: NODE_WIDTH,
        nodeId: NODE_ID,
      })
      trace.add('create-part-canvas', { patchId: made.patchId })
      await openCanvas(h, page, made.patchId, { viewport: { x: 520, y: 260, zoom: 1.6 } })
      await focusCanvas(page)
      await page.keyboard.press('Alt+KeyH')
      let owner = await readOwner(page, made.patchId)
      const frame = await settledFrame(page, made.patchId, { tilted: true, revision: owner.part_revision })

      // Select a face of the boss (body 1) with a real double-click: the product's own pick.
      const boss = await findBody(page, made.patchId, frame, owner.part_revision, 1)
      if (!boss) throw new Error('No point of the drawn frame shows the boss')
      await page.mouse.dblclick(boss.x, boss.y)
      await h.settleFrames(page)
      const solid = await page.evaluate((k) => window.__theoremProductRuntime.parts.solid(k), owner.part_revision)
      const face = solid?.bodies[boss.pick.body]?.triangleFaces[boss.pick.triangle] ?? null
      const lit = await page.evaluate(() => [...document.querySelectorAll('[aria-label="Parameters"] input')].map((i) => i.labels?.[0]?.textContent ?? null))
      const selected = {
        object_id: owner.object_id,
        revision: owner.patch_revision,
        part_revision: owner.part_revision,
        // R09 fallback: the anchor is the object at its revision; the face index is kept
        // only as what was under the pointer, never as an identity. Face names (cadrs
        // name_body / resolveFace) are not on this branch.
        anchor: { object_id: owner.object_id, revision: owner.patch_revision, face_name: null },
        under_pointer: { body: boss.pick.body, triangle: boss.pick.triangle, face },
        frame_id: boss.pick.frameId,
      }
      trace.add('dblclick-select-face', { at: { x: boss.x, y: boss.y }, selected, dossier_rows: lit, owners: solid?.owners?.[`${boss.pick.body}:${face}`] ?? null })

      // A separate canonical edit removes the boss and with it the selected face.
      const removal = await page.evaluate(
        async ({ patchId, owner }) => {
          const rt = window.__theoremProductRuntime
          const view = await rt.parts.sendPatch({ action: 'get', patch_id: patchId })
          const node = view.view.patch.nodes.find((n) => n.id === owner.node_id)
          const item = rt.parts.withParameter(node.params.items[0], 'bosses', 0)
          return rt.parts.command(patchId, [{ edit: 'set_param', node_id: owner.node_id, name: 'items', value: [item] }], owner.patch_revision)
        },
        { patchId: made.patchId, owner },
      )
      trace.add('separate-edit-remove-boss', { result: removal.result, revision: removal.view?.revision, code: removal.code ?? null })
      await page.evaluate((id) => window.__theoremProductRuntime.parts.refreshOpenCanvas(id), made.patchId)
      const current = await readOwner(page, made.patchId)
      const currentFrame = await settledFrame(page, made.patchId, { revision: current.part_revision })
      const currentSolid = await page.evaluate((k) => window.__theoremProductRuntime.parts.solid(k), current.part_revision)
      trace.add('boss-removed', { bodies: currentSolid?.bodies.length ?? null, frameId: currentFrame.frameId })

      // The stale command: set the width against the revision captured with the selection.
      const beforeStale = await readOwner(page, made.patchId)
      const stale = await page.evaluate(
        async ({ patchId, owner, width }) => {
          const rt = window.__theoremProductRuntime
          const view = await rt.parts.sendPatch({ action: 'get', patch_id: patchId })
          const node = view.view.patch.nodes.find((n) => n.id === owner.node_id)
          const item = rt.parts.withParameter(node.params.items[0], 'width', width)
          return rt.parts.command(patchId, [{ edit: 'set_param', node_id: owner.node_id, name: 'items', value: [item] }], owner.patch_revision)
        },
        { patchId: made.patchId, owner, width: c.new_width },
      )
      const afterStale = await readOwner(page, made.patchId)
      trace.add('stale-command', { expected_revision: owner.patch_revision, raw: stale })

      // The same command against the current revision.
      const applied = await page.evaluate(
        async ({ patchId, nodeId, revision, width }) => {
          const rt = window.__theoremProductRuntime
          const view = await rt.parts.sendPatch({ action: 'get', patch_id: patchId })
          const node = view.view.patch.nodes.find((n) => n.id === nodeId)
          const item = rt.parts.withParameter(node.params.items[0], 'width', width)
          return rt.parts.command(patchId, [{ edit: 'set_param', node_id: nodeId, name: 'items', value: [item] }], revision)
        },
        { patchId: made.patchId, nodeId: NODE_ID, revision: current.patch_revision, width: c.new_width },
      )
      trace.add('current-command', { expected_revision: current.patch_revision, result: applied.result, revision: applied.view?.revision, code: applied.code ?? null })
      await page.evaluate((id) => window.__theoremProductRuntime.parts.refreshOpenCanvas(id), made.patchId)
      const currentOwner = await readOwner(page, made.patchId)
      await settledFrame(page, made.patchId, { revision: currentOwner.part_revision })

      // Move the placement without running anything, then ask for one run.
      const runsOf = async (extra) => [...(await partRunIds(page)).map((r) => r.runId), ...extra]
      const patchRuns = []
      const idsBeforePlacement = await runsOf(patchRuns)
      await page.keyboard.press('Escape')
      const drag = await dragNodeWithMouse(page, made.patchId, currentOwner, c.placement_delta)
      owner = await waitOwner(page, made.patchId, (o) => o.placement[0] !== currentOwner.placement[0] || o.placement[1] !== currentOwner.placement[1])
      await settledFrame(page, made.patchId, { tilted: true })
      await page.waitForTimeout(500)
      const idsAfterPlacement = await runsOf(patchRuns)
      trace.add('placement-moved', { drag, placement: owner.placement, patch_revision: owner.patch_revision })
      const run = await page.evaluate(
        async ({ patchId, nodeId }) => {
          const rt = window.__theoremProductRuntime
          const started = await rt.parts.sendPatch({ action: 'run', patch_id: patchId, target: { target: 'node', node_id: nodeId }, force: 'target' })
          if (started.result !== 'run') return { started }
          let status = started
          for (let i = 0; i < 50 && !status.run?.done; i++) {
            await new Promise((r) => setTimeout(r, 200))
            status = await rt.parts.sendPatch({ action: 'run_status', run_id: started.run.run_id })
          }
          return { started, status }
        },
        { patchId: made.patchId, nodeId: NODE_ID },
      )
      if (run.started?.result === 'run') patchRuns.push(run.started.run.run_id)
      await page.waitForTimeout(500)
      const idsAfterRun = await runsOf(patchRuns)
      trace.add('explicit-run', { run })

      const observation = {
        selected_revision: selected.revision,
        current_revision: current.patch_revision,
        stale_attempt: {
          expected_revision: selected.revision,
          outcome: stale.result === 'refused' ? 'rejected' : stale.result === 'patch' ? 'applied' : stale.result,
          reason_code: stale.result === 'refused' ? stale.code : null,
          resolved_selector: null,
        },
        before_stale_attempt: ownerRecord(beforeStale),
        after_stale_attempt: ownerRecord(afterStale),
        current_attempt: {
          outcome: applied.result === 'patch' ? 'applied' : applied.result === 'refused' ? 'rejected' : applied.result,
          expected_revision: current.patch_revision,
        },
        current_owner: ownerRecord(currentOwner),
        execution_ids_before_placement: idsBeforePlacement,
        execution_ids_after_placement: idsAfterPlacement,
        execution_ids_after_explicit_run: idsAfterRun,
      }
      const png = await page.screenshot({ type: 'png' })
      const ev = evidence(h, request, c.case_id)
      ev.write('measurement.json', measurement(request, c.case_id, observation), 'measurement')
      ev.write('owner-readback.json', { selected, beforeStale, afterStale, current, currentOwner, final: owner, raw_stale: stale, raw_applied: applied, anchoring: 'R09 fallback: object and revision; no persistent face names on this branch' }, 'owner-readback')
      ev.write('event-trace.json', trace.events, 'event-trace')
      ev.write('capture.png', png, 'screenshot')
      receipts.push({ case_id: c.case_id, status: 'observed', evidence: ev.files })
    } catch (error) {
      receipts.push({ case_id: c.case_id, status: 'blocked', reason: `Probe could not run: ${error?.message ?? error}` })
    } finally {
      await context.close()
    }
  }
  return { status: 'observed', cases: receipts }
}

function ownerRecord(owner) {
  return {
    object_id: owner.object_id,
    source_sha256: owner.source_sha256,
    revision: owner.patch_revision,
    width: owner.parameters.width,
  }
}

// -------------------------------------------------------------------------------------
// SSX10-A06: gpu_fallback
// -------------------------------------------------------------------------------------

const resourceTotal = (r) => r.renderers + r.geometries + r.textures + r.programs

async function keyboardSelectPart(page) {
  // Leave any selection, then walk the keyboard to the part's tile and choose it.
  await page.keyboard.press('Escape')
  await focusCanvas(page)
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    const on = await page.evaluate(() => document.activeElement?.closest('.react-flow__node')?.getAttribute('data-id') ?? null)
    if (on === NODE_ID) break
  }
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
}

/** Mount the same persisted patch and model layer the spatial scenarios inspect. */
export async function openProfilePart(page, waitForProductRuntime, title) {
  await waitForProductRuntime(page, '/spaces')
  const { spaceId } = await projectSpace(page)
  const made = await createPartCanvas(page, {
    title, spaceId, part: probePart(), at: { x: 0, y: 0 }, width: NODE_WIDTH, nodeId: NODE_ID,
  })
  await openCanvas({ waitForProductRuntime }, page, made.patchId, {
    viewport: { x: 520, y: 260, zoom: 1 },
  })
  await focusCanvas(page)
  await page.keyboard.press('Alt+KeyH')
  await settledFrame(page, made.patchId, { tilted: true })
  await keyboardSelectPart(page)
  const viewId = viewIdOf(made.patchId)
  await page.waitForFunction(
    ({ viewId, nodeId }) => window.__theoremProductRuntime.world.viewState(viewId)?.selection.includes(nodeId),
    { viewId, nodeId: NODE_ID },
  )
  return { patchId: made.patchId, nodeId: NODE_ID, viewId }
}

async function fallbackState(page, made, owner, draft) {
  return page.evaluate(
    ({ viewId, nodeId, owner, draft }) => {
      const rt = window.__theoremProductRuntime
      const renderer = rt.world.renderer(viewId)
      const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`)
      const stand = node?.querySelector('[data-slot="model-stand"]')
      const shown = stand?.getAttribute('data-shown') ?? null
      // Visible words standing for the part: the stand-in's text while the drawing is
      // lost, else the dossier's parameter names when it is chosen, else the tile's name.
      const texts = [...(stand?.querySelectorAll('.td-stand-note') ?? []), ...document.querySelectorAll('[aria-label="Parameters"] [data-slot="part-scrub"]')]
      let bounds = null
      for (const el of texts) {
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0 && (el.textContent ?? '').trim()) {
          bounds = [r.left, r.top, r.width, r.height]
          break
        }
      }
      const selection = rt.world.viewState(viewId)?.selection ?? []
      return {
        layer_renderer: renderer,
        stand_shown: shown,
        renderer: renderer === 'lost' && shown === 'failed' ? 'static-preview' : renderer,
        object_id: owner.object_id,
        source_sha256: owner.source_sha256,
        draft: rt.aui.composer().getState().text || rt.useComposer.getState().draft,
        execution_ids: rt.parts.runs(nodeId).map((r) => r.runId),
        readable_text_bounds: bounds,
        keyboard_selected_object: selection.includes(nodeId) ? owner.object_id : null,
        selection,
        draft_matches: (rt.aui.composer().getState().text || rt.useComposer.getState().draft) === draft,
      }
    },
    { viewId: viewIdOf(made.patchId), nodeId: NODE_ID, owner, draft },
  )
}

async function gpuFallback(h, request) {
  const receipts = []
  const draft = request.profile?.draft ?? ''
  for (const c of request.cases) {
    const context = await h.openSignedInProductContext(h.browser, { viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const trace = makeTrace()
    try {
      await h.waitForProductRuntime(page, '/spaces')
      const baseline = await page.evaluate(() => window.__theoremProductRuntime.world.resources())
      trace.add('baseline-resources', baseline)
      const { spaceId } = await projectSpace(page)
      const made = await createPartCanvas(page, { title: 'SSX10-A06 GPU loss', spaceId, part: probePart(), at: { x: 0, y: 0 }, width: NODE_WIDTH, nodeId: NODE_ID })
      await openCanvas(h, page, made.patchId, { viewport: { x: 520, y: 260, zoom: 1 } })
      await page.evaluate((d) => {
        const rt = window.__theoremProductRuntime
        rt.aui.composer().setText(d)
        rt.useComposer.getState().setDraft(d)
      }, draft)
      await focusCanvas(page)
      await page.keyboard.press('Alt+KeyH')
      const owner = await readOwner(page, made.patchId)
      await settledFrame(page, made.patchId, { tilted: true, revision: owner.part_revision })
      const glInfo = await page.evaluate(() => {
        const canvas = document.querySelector('canvas[data-slot="ground-models"]')
        const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl')
        const debug = gl?.getExtension('WEBGL_debug_renderer_info')
        return {
          version: gl?.getParameter(gl.VERSION) ?? null,
          renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
          vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null,
        }
      })
      trace.add('mounted', { glInfo, resources: await page.evaluate(() => window.__theoremProductRuntime.world.resources()) })
      await keyboardSelectPart(page)
      const before = await fallbackState(page, made, owner, draft)
      trace.add('before', before)

      // The real loss: WEBGL_lose_context on the model layer's own context.
      const lostAt = await page.evaluate(() => {
        const canvas = document.querySelector('canvas[data-slot="ground-models"]')
        const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
        const ext = gl.getExtension('WEBGL_lose_context')
        window.__ssxLoseContext = ext
        ext.loseContext()
        return { isContextLost: gl.isContextLost() }
      })
      trace.add('webgl-lose-context', lostAt)
      await page.waitForFunction((v) => window.__theoremProductRuntime.world.renderer(v) === 'lost', viewIdOf(made.patchId), { timeout: 10_000 })
      await h.settleFrames(page)
      await keyboardSelectPart(page)
      const lost = await fallbackState(page, made, owner, draft)
      trace.add('lost', lost)
      const lostPng = await page.screenshot({ type: 'png' })

      await page.evaluate(() => window.__ssxLoseContext.restoreContext())
      await page.waitForFunction((v) => window.__theoremProductRuntime.world.renderer(v) !== 'lost', viewIdOf(made.patchId), { timeout: 10_000 })
      await settledFrame(page, made.patchId, { tilted: true }).catch(() => null)
      await keyboardSelectPart(page)
      const recovered = await fallbackState(page, made, owner, draft)
      trace.add('recovered', recovered)

      // Unmount the canvas and count what the model layers still own.
      await h.waitForProductRuntime(page, '/spaces')
      await page.waitForFunction(() => window.__theoremProductRuntime.world.resources().renderers === 0, null, { timeout: 10_000 }).catch(() => null)
      await h.settleFrames(page)
      const afterUnmount = await page.evaluate(() => ({
        resources: window.__theoremProductRuntime.world.resources(),
        pending: window.__theoremProductRuntime.world.pending(),
        kernel: window.__theoremProductRuntime.parts.unsettledRuns(),
      }))
      trace.add('after-unmount', afterUnmount)

      const strip = ({ layer_renderer, stand_shown, selection, draft_matches, ...rest }) => rest
      const observation = {
        loss_injection: lostAt.isContextLost ? 'webgl-lose-context' : null,
        before: strip(before),
        lost: strip(lost),
        recovered: strip(recovered),
        live_renderer_resources_baseline: resourceTotal(baseline),
        live_renderer_resources_after_unmount: resourceTotal(afterUnmount.resources),
        unsettled_jobs_after_cancel: [...afterUnmount.pending, ...afterUnmount.kernel],
      }
      const png = await page.screenshot({ type: 'png' })
      const ev = evidence(h, request, c.case_id)
      ev.write('measurement.json', measurement(request, c.case_id, observation), 'measurement')
      ev.write('owner-readback.json', { owner, after: await readOwner(page, made.patchId), states: { before, lost, recovered }, baseline, afterUnmount, glInfo }, 'owner-readback')
      ev.write('event-trace.json', trace.events, 'event-trace')
      ev.write('capture.png', lostPng, 'screenshot')
      ev.write('after-unmount.png', png, 'raw-capture')
      receipts.push({ case_id: c.case_id, status: 'observed', evidence: ev.files })
    } catch (error) {
      receipts.push({ case_id: c.case_id, status: 'blocked', reason: `Probe could not run: ${error?.message ?? error}` })
    } finally {
      await context.close()
    }
  }
  return { status: 'observed', cases: receipts }
}

const PROBES = {
  'SSX10-A01': coordinates,
  'SSX10-A02': orbitInvariance,
  'SSX10-A03': viewIsolation,
  'SSX10-A04': chatTransfer,
  'SSX10-A05': selectionFence,
  'SSX10-A06': gpuFallback,
}

export async function runSsx10OnParts(scenarioId, helpers) {
  const probe = PROBES[scenarioId]
  if (!probe)
    return { status: 'blocked', reason: `No probe for ${scenarioId}`, cases: [] }
  return probe(helpers, helpers.request)
}
