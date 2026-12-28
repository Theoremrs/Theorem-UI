// Whether a film's glTF shows how the film ends: every mark still written is there, no wiped
// one, and every board stands where its last key, and the last recorded frame, have it.
// The file is Y up: a point (x, y, z) of the film is (x, z, -y) in it.

const multiply = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
]
const turned = (q, [x, y, z]) =>
  multiply(multiply(q, [x, y, z, 0]), [-q[0], -q[1], -q[2], q[3]]).slice(0, 3)
const upright = ([x, y, z, ...w]) => [x, z, -y, ...w]
const apart = (a, b) => Math.max(...a.map((value, at) => Math.abs(value - b[at])))
/** A turn and its negative are one turn. */
const turnApart = (a, b) =>
  Math.min(
    apart(a, b),
    apart(
      a,
      b.map((value) => -value),
    ),
  )

/** @param {Buffer} glb  @param {object} scene  @param {object} poses A clip's stop before the end. */
export function filmEnd(glb, scene, poses) {
  const { nodes } = JSON.parse(
    glb.subarray(20, 20 + glb.readUInt32LE(12)).toString(),
  )
  const named = new Map(nodes.map((node, at) => [node.name, at]))
  const parents = new Map(
    nodes.flatMap((node, at) =>
      (node.children ?? []).map((child) => [child, at]),
    ),
  )
  const world = (at) => {
    const { translation = [0, 0, 0], rotation = [0, 0, 0, 1] } = nodes[at]
    if (!parents.has(at)) return { at: translation, turn: rotation }
    const parent = world(parents.get(at))
    return {
      at: turned(parent.turn, translation).map((v, axis) => v + parent.at[axis]),
      turn: multiply(parent.turn, rotation),
    }
  }

  const keys = new Map(
    scene.tracks.map((track) => [`${track.target} ${track.channel}`, track.keys]),
  )
  const last = (target, channel, rest) =>
    keys.get(`${target} ${channel}`)?.at(-1).value ?? rest
  const boards = new Map(scene.boards.map((board) => [board.boardId, board]))
  const hangs = (id) =>
    !id || (last(id, 'visible', 1) !== 0 && hangs(boards.get(id).parent))
  const written = ({ markId, boardId }) =>
    last(markId, 'reveal', 1) > 0.5 &&
    last(markId, 'erase', 0) <= 0.5 &&
    hangs(boardId)

  const wrong = []
  const live = scene.marks.filter(written)
  for (const mark of scene.marks)
    if (written(mark) !== named.has(mark.markId))
      wrong.push(`${mark.markId} ${written(mark) ? 'is missing' : 'was wiped'}`)
  let hinged = 0
  for (const id of boards.keys()) {
    const turn = last(id, 'rotation')
    if (!turn || !hangs(id)) continue
    hinged++
    const node = nodes[named.get(id)]
    if (!node || turnApart(node.rotation ?? [0, 0, 0, 1], upright(turn)) > 1e-4)
      wrong.push(`${id} is not turned as it ends`)
  }
  const end = poses.poses.at(-1)
  const whole = end.frame + 1 >= Math.floor(scene.film.durationS * scene.film.fps)
  const stood = whole ? end.parts : []
  for (const { partId, translationM, rotationXyzw } of stood) {
    const found = named.has(partId) && world(named.get(partId))
    if (
      !found ||
      apart(found.at, upright(translationM)) > 1e-4 ||
      turnApart(found.turn, upright(rotationXyzw)) > 1e-4
    )
      wrong.push(`${partId} is not where it ends`)
  }
  return {
    ok: wrong.length === 0 && live.length > 0,
    said: `${live.length} of ${scene.marks.length} marks, ${hinged} hinged boards, ${stood.length} recorded parts${wrong.length ? `; ${wrong.length} wrong: ${wrong.slice(0, 6).join(', ')}` : ''}`,
  }
}
