// Runs only in the uncredentialed build job. The trusted publisher verifies
// the resulting observation as data against its approved candidate recipe.
import { execFileSync } from 'node:child_process'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeIdentity, sha256Hex, verifyBuildTools } from '../identity.mjs'

export function runVerifiedBuild(units, unit, observation, input, compile) {
  verifyBuildTools(units, unit, observation, input)
  return compile()
}

async function main() {
  const unit = process.env.CAD_UNIT
  const setup = process.env.CAD_MEASURE_ROOT
  if (!['spatial', 'studio'].includes(unit) || setup !== '/tmp/theorem-cad-builder-measure')
    throw new Error('unsupported builder setup')
  const { units, identity } = await computeIdentity()
  const [record] = execFileSync('/usr/bin/python3', [
    '-I', '-B', 'scripts/cad/builder-measure/measure.py',
  ], { encoding: 'utf8' }).split('\n')
  const observation = JSON.parse(record)

  const rust = join(homedir(), '.rustup/toolchains',
    `${units.units[unit].toolchain}-x86_64-unknown-linux-gnu`)
  const bindgen = join(setup, 'install/bin/wasm-bindgen')
  const linker = join(rust, 'lib/rustlib/x86_64-unknown-linux-gnu/bin/rust-lld')
  const env = {
    HOME: homedir(),
    PATH: '/usr/bin:/bin',
    LC_ALL: 'C',
    CARGO_HOME: join(setup, 'build-cargo'),
    CAD_NODE: process.execPath,
    CAD_CARGO: join(rust, 'bin/cargo'),
    RUSTC: join(rust, 'bin/rustc'),
    CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER: linker,
    CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER: '/usr/bin/cc',
    CC_wasm32_unknown_unknown: '/usr/bin/clang-18',
    AR_wasm32_unknown_unknown: '/usr/bin/llvm-ar-18',
    CC: '/usr/bin/cc',
    CAD_GZIP: '/usr/bin/gzip',
    CADRS_WASM_BINDGEN: bindgen,
    SPATIAL_WASM_BINDGEN: bindgen,
    STUDIO_OUT: join(process.env.RUNNER_TEMP, 'cad/studio'),
    SPATIAL_OUT: join(process.env.RUNNER_TEMP, 'cad/spatial'),
  }
  if (sha256Hex(await readFile(process.execPath)) !== observation.node?.sha256)
    throw new Error('build Node executable differs from the observed Node')
  const hostLd = execFileSync('/usr/bin/cc', ['-print-prog-name=ld'], { env, encoding: 'utf8' }).trim()
  if (await realpath(hostLd === 'ld' ? '/usr/bin/ld' : hostLd) !== await realpath('/usr/bin/ld'))
    throw new Error('host C compiler selects a different linker')
  runVerifiedBuild(units, unit, observation, identity[unit].input, () =>
    execFileSync('/bin/sh', [`${unit}/build.sh`], { env, stdio: 'inherit' }),
  )
  await writeFile(join(setup, 'observation.json'), record + '\n', { flag: 'wx' })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main()
