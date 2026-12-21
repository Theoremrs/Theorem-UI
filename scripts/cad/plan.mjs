import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { LOCK_FILE, UNIT_NAMES, canonical, lockProblems } from './identity.mjs'

export async function plan(root) {
  const problems = await lockProblems(fileURLToPath(root))
  const lock = await readFile(new URL(LOCK_FILE, root), 'utf8')
    .then(JSON.parse).catch(() => ({}))
  const outputs = {}
  const selected = []
  for (const unit of UNIT_NAMES) {
    const entry = lock?.units?.[unit]
    const hit = entry?.releaseId && !problems.some((p) => !p.unit || p.unit === unit)
    outputs[unit] = hit ? 'selected' : 'build'
    if (hit) {
      const run = entry.provenance.run
      if (!run) throw new Error(`qualification_transport: ${unit} has no artifact run`)
      selected.push({ unit, run: run.id, attempt: run.attempt })
    }
  }
  return { ...outputs, selected }
}

export function verifyJobs(needs, expected) {
  const outputs = needs.identity?.outputs
  let matrix
  try {
    matrix = JSON.parse(outputs?.selected)
  } catch {
    throw new Error('invalid qualification matrix')
  }
  if (canonical(matrix) !== canonical(expected.selected) ||
      UNIT_NAMES.some((unit) => outputs[unit] !== expected[unit]))
    throw new Error('qualification plan differs from the verified selection')
  const results = {
    identity: 'success',
    scripts: 'success',
    ...Object.fromEntries(UNIT_NAMES.map((unit) => [
      unit, expected[unit] === 'build' ? 'success' : 'skipped',
    ])),
    selected: expected.selected.length ? 'success' : 'skipped',
  }
  for (const [job, result] of Object.entries(results))
    if (needs[job]?.result !== result)
      throw new Error(`${job}: expected ${result}, got ${needs[job]?.result}`)
}
