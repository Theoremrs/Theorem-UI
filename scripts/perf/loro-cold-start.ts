// TR-L06 startup: module load and the first transaction, on both runtime builds
// of loro-crdt, for the pinned version and for the one before it.
//
//   bun scripts/perf/loro-cold-start.ts --old <loro-crdt@1.16.4 package dir> \
//     --new <loro-crdt package dir> [--reps 20]
//
// Each repetition is a fresh process (`bun` for the bundler build, `node` for the
// nodejs build), because a module load in a warm process measures the cache. The
// bundler build is what the server bundle and the browser worker load; the nodejs
// build is what node scripts and the e2e helpers load.
const argument = (name: string, fallback?: string): string => {
  const index = process.argv.indexOf(name)
  if (index === -1) {
    if (fallback !== undefined) return fallback
    console.error(`usage: --${name.slice(2)} <value>`)
    process.exit(64)
  }
  return process.argv[index + 1]!
}

type Sample = {
  importMs: number
  firstTransactionMs: number
  totalMs: number
  snapshotBytes: number
}

const measure = (runtime: string, entry: string): Sample[] => {
  const samples: Sample[] = []
  for (let run = 0; run < reps; run += 1) {
    const output = Bun.spawnSync(
      [runtime, 'scripts/perf/cold-start-child.mjs', entry],
      {
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    if (output.exitCode !== 0)
      throw new Error(`${runtime} ${entry} failed: ${output.stderr.toString()}`)
    samples.push(JSON.parse(output.stdout.toString().trim()) as Sample)
  }
  return samples
}

const percentile = (values: number[], fraction: number): number => {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[
    Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))
  ]!
}

const summary = (samples: Sample[], key: keyof Sample) => {
  const values = samples.map((sample) => sample[key])
  return {
    median: Number(percentile(values, 0.5).toFixed(3)),
    p95: Number(percentile(values, 0.95).toFixed(3)),
    min: Number(Math.min(...values).toFixed(3)),
    max: Number(Math.max(...values).toFixed(3)),
  }
}

const oldDir = argument('--old')
const newDir = argument('--new')
const reps = Number(argument('--reps', '20'))

const targets = [
  ['bun', `${oldDir}/bundler/index.js`, '1.16.4', 'bundler'],
  ['bun', `${newDir}/bundler/index.js`, '1.19.1', 'bundler'],
  ['node', `${oldDir}/nodejs/index.js`, '1.16.4', 'nodejs'],
  ['node', `${newDir}/nodejs/index.js`, '1.19.1', 'nodejs'],
] as const

console.log(
  JSON.stringify({
    kind: 'cold-start',
    reps,
    host: `${process.platform} ${process.arch}`,
    runtime: process.versions.bun
      ? `bun ${Bun.version}`
      : `node ${process.version}`,
  }),
)
for (const [runtime, entry, version, build] of targets) {
  const samples = measure(runtime, entry)
  console.log(
    JSON.stringify({
      metric: 'cold-start',
      loroCrdt: version,
      build,
      process: runtime,
      import: summary(samples, 'importMs'),
      firstTransaction: summary(samples, 'firstTransactionMs'),
      total: summary(samples, 'totalMs'),
      snapshotBytes: samples[0]!.snapshotBytes,
    }),
  )
}
