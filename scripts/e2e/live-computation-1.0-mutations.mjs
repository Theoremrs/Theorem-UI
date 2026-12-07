/**
 * Targeted Product Mutation Sensitivity Runner (EVIDENCE-POLICY.md §Generative tests and fault sensitivity).
 *
 * Clones the SDK live-computation files into an isolated temporary directory,
 * applies 5 specific product faults one at a time (without ever modifying the
 * working tree), runs the real test suite against each mutant, and records the
 * exact diff, command, exit code, failing test message, and disposition.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const WORKTREE_ROOT = resolve(__dirname, '../..')
const OUT_PATH = resolve(
  WORKTREE_ROOT,
  'docs/plans/evidence/live-computation-1.0/mutation-report.json',
)

const MUTANTS = [
  {
    id: 'M1-cpu-constant-step',
    criterion: 'LC-AC-01',
    file: 'src/lib/blocks/sdk/live-compute.ts',
    description: 'Zero out gradient descent step so x_{k+1} = x_k (constant optimizer output)',
    find: 'next[i] = position[i]! - alpha * grad',
    replace: 'next[i] = position[i]! /* MUTANT M1: constant optimizer output */',
  },
  {
    id: 'M2-drop-active-binding-fence',
    criterion: 'LC-AC-07',
    file: 'src/lib/blocks/sdk/live-compute.ts',
    description: 'Omit active-binding revision fence on prepared activation',
    find: 'if (prep.expectedActiveBindingRevision !== this.activeBindingRevision)',
    replace: 'if (false && prep.expectedActiveBindingRevision !== this.activeBindingRevision) /* MUTANT M2 */',
  },
  {
    id: 'M3-apply-stale-cancelled-async',
    criterion: 'LC-AC-06',
    file: 'src/lib/blocks/sdk/live-compute.ts',
    description: 'Apply cancelled async completion as active instead of historical/cancelled',
    find: 'if (rec.cancelRequested) {',
    replace: 'if (false && rec.cancelRequested) { /* MUTANT M3 */',
  },
  {
    id: 'M4-duplicate-effect-on-retry',
    criterion: 'LC-AC-10',
    file: 'src/lib/blocks/sdk/live-compute.ts',
    description: 'Ignore idempotency key lookup in DurableAssetEffectLedger so retries duplicate external effects',
    find: 'const existing = this.effects.get(given.operationId)',
    replace: 'const existing = undefined /* MUTANT M4: bypass idempotency */',
  },
  {
    id: 'M5-bypass-port-compatibility-verdict',
    criterion: 'LC-AC-04',
    file: 'src/lib/blocks/sdk/live-compute.ts',
    description: 'Bypass typed port compatibility/unit/shape verdict so incompatible ports connect silently',
    find: 'if (!verdict.ok) {',
    replace: 'if (false && !verdict.ok) { /* MUTANT M5 */',
  },
]

async function main() {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'lc1-mutants-'))
  try {
    // Copy only what bun test needs (symlink node_modules so zero heavy copy)
    await cp(resolve(WORKTREE_ROOT, 'src/lib/blocks'), resolve(scratchRoot, 'src/lib/blocks'), {
      recursive: true,
    })
    await cp(resolve(WORKTREE_ROOT, 'packages'), resolve(scratchRoot, 'packages'), {
      recursive: true,
    })
    await cp(resolve(WORKTREE_ROOT, 'tsconfig.json'), resolve(scratchRoot, 'tsconfig.json'))
    await cp(resolve(WORKTREE_ROOT, 'package.json'), resolve(scratchRoot, 'package.json'))
    execFileSync('ln', ['-s', resolve(WORKTREE_ROOT, 'node_modules'), resolve(scratchRoot, 'node_modules')])

    // Baseline check in isolated copy must pass cleanly first
    const baseline = spawnSync('bun', ['test', 'src/lib/blocks/sdk/live-compute.test.ts'], {
      cwd: scratchRoot,
      encoding: 'utf8',
    })
    if (baseline.status !== 0) {
      throw new Error(`Isolated baseline failed before mutation:\n${baseline.stdout}\n${baseline.stderr}`)
    }

    const results = []
    for (const m of MUTANTS) {
      const targetPath = resolve(scratchRoot, m.file)
      const original = await readFile(targetPath, 'utf8')
      if (!original.includes(m.find)) {
        results.push({
          id: m.id,
          criterion: m.criterion,
          file: m.file,
          description: m.description,
          disposition: 'inapplicable',
          reason: `Target snippet not found in ${m.file}`,
        })
        continue
      }
      const mutated = original.replace(m.find, m.replace)
      await writeFile(targetPath, mutated, 'utf8')
      try {
        const cmd = ['test', 'src/lib/blocks/sdk/live-compute.test.ts']
        const run = spawnSync('bun', cmd, { cwd: scratchRoot, encoding: 'utf8' })
        const combined = `${run.stdout ?? ''}\n${run.stderr ?? ''}`
        const failingLines = combined
          .split('\n')
          .filter((l) => l.includes('(fail)') || l.includes('error:') || l.includes('Expected:'))
          .slice(0, 6)
        results.push({
          id: m.id,
          criterion: m.criterion,
          file: m.file,
          description: m.description,
          diff: `- ${m.find}\n+ ${m.replace}`,
          command: `bun ${cmd.join(' ')}`,
          exitCode: run.status,
          disposition: run.status !== 0 ? 'killed' : 'survived',
          failingEvidence: failingLines,
        })
      } finally {
        await writeFile(targetPath, original, 'utf8')
      }
    }

    const summary = {
      schema: 'theorem.live-computation.mutation-report/1',
      recordedAt: new Date().toISOString(),
      isolatedCopy: true,
      baselinePassed: true,
      total: results.length,
      killed: results.filter((r) => r.disposition === 'killed').length,
      survived: results.filter((r) => r.disposition === 'survived').length,
      inapplicable: results.filter((r) => r.disposition === 'inapplicable').length,
      mutants: results,
    }

    await mkdir(dirname(OUT_PATH), { recursive: true })
    await writeFile(OUT_PATH, JSON.stringify(summary, null, 2) + '\n')
    console.log(JSON.stringify(summary, null, 2))
    if (summary.killed !== summary.total) {
      process.exitCode = 1
    }
  } finally {
    await rm(scratchRoot, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
