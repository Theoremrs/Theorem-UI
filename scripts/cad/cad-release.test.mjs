// The CAD release machinery against a fixture checkout and an in-memory S3
// store that enforces what R2 does for these requests: If-None-Match: * creates
// atomically or answers 412, Content-MD5 is checked, x-amz-meta-* is kept.
// These establish the protocol's ordering and refusals (AC02, AC05, AC06 in
// part); the real-bucket and real-runner cases remain live checks.
//
//   node --test scripts/cad/cad-release.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { computeIdentity, lockProblems, sdkVersion } from './identity.mjs'
import { runVerifiedBuild } from './builder-measure/build.mjs'
import { plan, verifyJobs } from './plan.mjs'
import { packageUnit } from './package.mjs'
import { publish, writeLockEntry } from './publish.mjs'
import { releaseKey, inputKey } from './release.mjs'
import { stage } from './stage.mjs'

test('deploy identity Git receives no CAD credentials', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'cad-git-canary-'))
  const credentials = [
    'THEOREM_CAD_R2_READ_ACCESS_KEY_ID',
    'THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY',
    'THEOREM_CAD_R2_PUBLISH_ACCESS_KEY_ID',
    'THEOREM_CAD_R2_PUBLISH_SECRET_ACCESS_KEY',
  ]
  try {
    await writeFile(
      join(bin, 'git'),
      [
        '#!/bin/sh',
        'test "$1" = ls-files && test "$GIT_OPTIONAL_LOCKS" = 0 || exit 90',
        ...credentials.map(
          (name) => `if test "\${${name}+x}" = x; then echo "${name} present" >&2; else echo "${name} absent" >&2; fi`,
        ),
        'exit 91',
      ].join('\n'),
      { mode: 0o700 },
    )
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./stage.mjs', import.meta.url)), '--deploy'],
      {
        encoding: 'utf8',
        env: {
          PATH: bin,
          GIT_OPTIONAL_LOCKS: '0',
          ...Object.fromEntries(credentials.map((name) => [name, 'dummy'])),
        },
      },
    )
    assert.ifError(result.error)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /CAD release preflight refused/)
    assert.doesNotMatch(result.stderr, / present/)
    for (const name of credentials)
      assert.match(result.stderr, new RegExp(`${name} absent`))
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
})

const repo = fileURLToPath(new URL('../..', import.meta.url))
const scratch = []
after(() =>
  Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true }))),
)

const temp = async (label) => {
  const dir = await mkdtemp(join(tmpdir(), `cad-${label}-`))
  scratch.push(dir)
  return dir
}

/** A copy of the files the CAD identity reads, as its own Git checkout. */
async function fixture() {
  const root = await temp('root')
  const files = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'spatial',
      'studio',
      'vendor/cad',
      'package.json',
      '.gitignore',
      '.github/workflows/cad-wasm.yml',
      'scripts/cad',
      'bun.lock',
      'bunfig.toml',
      'test/happy-dom.ts',
      'test/vite-imports.ts',
      'tsconfig.json',
      'vendor/*.tgz',
      'patches',
      'src/lib/canvas/scoped-views.ts',
      'src/components/patch/patch-canvas.tsx',
      'src/components/canvas-host/shared-canvas-host.tsx',
      'src/components/ui/cdf-profile-scope.tsx',
      'src/lib/patch',
      'src/lib/spatial-xanadu',
      'src/lib/theorem',
      'src/lib/tracker',
      'src/routes/_chat/spaces.tsx',
      'src/stories/patch-canvas-story*',
      'src/server/cad-studio*.ts',
    ],
    { cwd: repo, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean)
  for (const path of files) {
    const info = await stat(join(repo, path)).catch(() => null)
    if (!info?.isFile()) continue
    await mkdir(dirname(join(root, path)), { recursive: true })
    await cp(join(repo, path), join(root, path))
  }
  execFileSync('git', ['init', '-q'], { cwd: root })
  return root
}

const ids = async (root) => {
  const { identity } = await computeIdentity(root)
  return {
    spatial: identity.spatial.inputId,
    studio: identity.studio.inputId,
    spatialQ: identity.spatial.qualificationId,
    studioQ: identity.studio.qualificationId,
  }
}

const edit = async (root, path, change) => {
  const full = join(root, path)
  await mkdir(dirname(full), { recursive: true })
  const before = await readFile(full, 'utf8').catch(() => '')
  await writeFile(full, change(before))
}

/** Fake release outputs for a unit, packaged by the real package step. */
async function candidate(root, unit, salt = '') {
  const dir = await temp(`pkg-${unit}`)
  const units = JSON.parse(
    await readFile(join(root, 'vendor/cad/units.json'), 'utf8'),
  )
  for (const output of units.units[unit].outputs)
    await writeFile(join(dir, output.name), `${unit} ${output.name} ${salt}\n`)
  process.env.GITHUB_SHA = COMMIT
  process.env.GITHUB_REPOSITORY = 'Theoremrs/Theorem-UI'
  await packageUnit(unit, dir, root)
  return dir
}

const COMMIT = 'a'.repeat(40)

// R2's S3 endpoint sits behind Cloudflare's edge, which gzips compressible types
// on the way out unless the client asks for identity. fetch asks for gzip when a
// request names no encoding, and decodes the body itself, so the client sees
// the stored bytes with `Content-Encoding: gzip` still on the response.
const EDGE_COMPRESSES = /^(text\/|application\/(javascript|json))/

/** R2's S3 API, as far as these requests use it, behind Cloudflare's edge. */
function fakeS3({ failAfterPuts = Infinity } = {}) {
  const objects = new Map()
  let puts = 0
  const fetchImpl = async (request) => {
    const url = new URL(request.url)
    const [, bucket, ...rest] = url.pathname.split('/')
    assert.equal(bucket, 'cad-test')
    const authorization = request.headers.get('authorization') ?? ''
    assert.match(authorization, /^AWS4-HMAC-SHA256 /)
    // The edge may rewrite Accept-Encoding, so the signature must not cover it.
    assert.doesNotMatch(authorization, /SignedHeaders=[^,]*accept-encoding/)
    const key = rest.map(decodeURIComponent).join('/')
    if (request.method === 'PUT') {
      if (++puts > failAfterPuts) throw new Error('injected network failure')
      const body = new Uint8Array(await request.arrayBuffer())
      const md5 = createHash('md5').update(body).digest('base64')
      if (request.headers.get('content-md5') !== md5)
        return new Response('BadDigest', { status: 400 })
      if (request.headers.get('if-none-match') === '*' && objects.has(key))
        return new Response('PreconditionFailed', { status: 412 })
      objects.set(key, {
        body,
        type: request.headers.get('content-type'),
        sha256: request.headers.get('x-amz-meta-sha256'),
        encoding: null,
      })
      return new Response(null, { status: 200 })
    }
    const object = objects.get(key)
    if (!object) return new Response('NoSuchKey', { status: 404 })
    const edgeGzips =
      !object.encoding &&
      request.headers.get('accept-encoding') !== 'identity' &&
      EDGE_COMPRESSES.test(object.type ?? '')
    const encoding = object.encoding ?? (edgeGzips ? 'gzip' : null)
    const headers = {
      'content-type': object.type,
      'content-length': String(object.body.length),
      'x-amz-meta-sha256': object.sha256,
      ...(encoding && { 'content-encoding': encoding }),
    }
    return new Response(request.method === 'HEAD' ? null : object.body, {
      headers,
    })
  }
  return { objects, fetchImpl }
}

const ENV = (role) => ({
  THEOREM_CAD_R2_BUCKET: 'cad-test',
  THEOREM_CAD_R2_ENDPOINT: 'https://account.r2.test',
  [`THEOREM_CAD_R2_${role}_ACCESS_KEY_ID`]: 'id',
  [`THEOREM_CAD_R2_${role}_SECRET_ACCESS_KEY`]: 'secret',
})

const refusal = (code) => (error) => {
  assert.equal(error.code, code, error.message)
  return true
}

describe('input identity (AC02)', () => {
  let root
  let base
  before(async () => {
    root = await fixture()
    base = await ids(root)
  })

  test('is stable for an unchanged checkout', async () => {
    assert.deepEqual(await ids(root), base)
  })

  test('a spatial source change invalidates spatial only', async () => {
    const copy = await fixture()
    await edit(copy, 'spatial/src/lib.rs', (text) => `${text}\n// change\n`)
    const next = await ids(copy)
    assert.notEqual(next.spatial, base.spatial)
    assert.equal(next.studio, base.studio)
  })

  test('a Studio source change invalidates Studio only', async () => {
    const copy = await fixture()
    await edit(copy, 'studio/src/lib.rs', (text) => `${text}\n// change\n`)
    const next = await ids(copy)
    assert.equal(next.spatial, base.spatial)
    assert.notEqual(next.studio, base.studio)
  })

  test('the upstream CADrs revision invalidates both', async () => {
    const copy = await fixture()
    await edit(copy, 'spatial/Cargo.toml', (text) =>
      text.replaceAll(/rev = "[0-9a-f]{40}"/g, `rev = "${'b'.repeat(40)}"`),
    )
    const next = await ids(copy)
    assert.notEqual(next.spatial, base.spatial)
    assert.notEqual(next.studio, base.studio)
  })

  test('a new untracked source file is an input', async () => {
    const copy = await fixture()
    await edit(copy, 'spatial/src/added.rs', () => 'pub fn added() {}\n')
    assert.notEqual((await ids(copy)).spatial, base.spatial)
  })

  test('a file outside every unit changes nothing', async () => {
    const copy = await fixture()
    await edit(copy, 'README.md', () => '# chat change\n')
    assert.deepEqual(await ids(copy), base)
  })

  test('a Studio test change is qualification, not input', async () => {
    const copy = await fixture()
    await edit(
      copy,
      'studio/tests/studio.rs',
      (text) => `${text}\n// test change\n`,
    )
    const next = await ids(copy)
    assert.equal(next.studio, base.studio)
    assert.notEqual(next.studioQ, base.studioQ)
  })

  for (const [path, unit, other] of [
    ['spatial/Cargo.lock', 'spatial', 'studio'],
    ['studio/Cargo.lock', 'studio', 'spatial'],
    ['studio/Cargo.toml', 'studio', 'spatial'],
    ['spatial/vendor/cadrs_featurescript/src/lib.rs', 'spatial', 'studio'],
  ]) {
    test(`changing ${path} invalidates only ${unit}`, async () => {
      const copy = await fixture()
      await edit(copy, path, (text) => text + '\n')
      const next = await ids(copy)
      assert.notEqual(next[unit], base[unit])
      assert.equal(next[other], base[other])
    })
  }

  test('a reviewed fingerprint change invalidates only the affected unit', async () => {
    const copy = await fixture()
    await edit(copy, 'vendor/cad/units.json', (text) => {
      const units = JSON.parse(text)
      units.units.studio.toolFingerprint = 'b'.repeat(64)
      return JSON.stringify(units)
    })
    const next = await ids(copy)
    assert.equal(next.spatial, base.spatial)
    assert.notEqual(next.studio, base.studio)
  })

  test('refuses a missing mandatory CADrs revision', async () => {
    const copy = await fixture()
    await edit(copy, 'spatial/Cargo.toml', (text) =>
      text.replace(/, rev = "[0-9a-f]{40}"/, ''),
    )
    await assert.rejects(computeIdentity(copy), refusal('upstream_pin'))
  })

  test('rejects a hosted runner declaration that disagrees with the jobs', async () => {
    const copy = await fixture()
    await edit(copy, 'vendor/cad/units.json', (text) =>
      text.replace('ubuntu-24.04', 'ubuntu-26.04'),
    )
    await assert.rejects(computeIdentity(copy), refusal('declaration_mismatch'))
  })

  test('test dependencies and the workflow recipe affect qualification only', async () => {
    for (const [path, spatial, studio] of [
      ['src/lib/patch/api.test.ts', true, false],
      ['src/server/cad-studio.test.ts', true, true],
      ['bun.lock', true, true],
      ['.github/workflows/cad-wasm.yml', true, true],
    ]) {
      const copy = await fixture()
      await edit(copy, path, (text) => text + '\n')
      const next = await ids(copy)
      assert.equal(next.spatial, base.spatial, path)
      assert.equal(next.studio, base.studio, path)
      assert.equal(next.spatialQ !== base.spatialQ, spatial, path)
      assert.equal(next.studioQ !== base.studioQ, studio, path)
    }
  })

  test('changing the Studio gzip recipe leaves Spatial reusable', async () => {
    const copy = await fixture()
    await edit(copy, 'vendor/cad/units.json', (text) =>
      text.replace('"gzipLevel": 9', '"gzipLevel": 8'),
    )
    const next = await ids(copy)
    assert.notEqual(next.studio, base.studio)
    assert.equal(next.spatial, base.spatial)
  })

  test('editing the qualification program changes qualification IDs only', async () => {
    const copy = await fixture()
    await edit(copy, 'scripts/cad/qualify.mjs', (text) => text + '\n// revision\n')
    const next = await ids(copy)
    assert.equal(next.spatial, base.spatial)
    assert.equal(next.studio, base.studio)
    assert.notEqual(next.spatialQ, base.spatialQ)
    assert.notEqual(next.studioQ, base.studioQ)
  })

  test('a declaration that disagrees with the locks is refused', async () => {
    const copy = await fixture()
    await edit(copy, 'vendor/cad/units.json', (text) =>
      text.replace('"0.2.127"', '"0.2.999"'),
    )
    await assert.rejects(computeIdentity(copy), refusal('declaration_mismatch'))
  })
})

/** A fixture whose lock selects releases published to a fake store. */
async function published() {
  const root = await fixture()
  const store = fakeS3()
  for (const unit of ['spatial', 'studio']) {
    const dir = await candidate(root, unit)
    const { entry } = await publish({
      root,
      unit,
      packageDir: dir,
      commit: COMMIT,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    })
    await writeLockEntry(root, unit, entry)
  }
  return { root, store }
}

async function pendingSelection(root, names) {
  const { identity } = await computeIdentity(root)
  await edit(root, 'vendor/cad/releases.lock.json', (text) => {
    const lock = JSON.parse(text)
    for (const name of names) {
      lock.units[name] = {
        inputId: identity[name].inputId,
        qualificationId: identity[name].qualificationId,
        abi: identity[name].input.declaration.abi,
        releaseId: null,
      }
    }
    return JSON.stringify(lock)
  })
}

test('gate binds decisions and the exact selected matrix to the lock', async () => {
  const { root } = await published()
  await edit(root, 'vendor/cad/releases.lock.json', (text) => {
    const lock = JSON.parse(text)
    for (const [index, unit] of Object.values(lock.units).entries())
      unit.provenance.run = { id: String(100 + index), attempt: '2', workflow: 'CAD WebAssembly' }
    return JSON.stringify(lock)
  })
  const expected = await plan(pathToFileURL(`${root}/`))
  const results = {
    identity: { result: 'success', outputs: {
      spatial: 'selected', studio: 'selected', selected: JSON.stringify(expected.selected),
    } },
    scripts: { result: 'success' },
    spatial: { result: 'skipped' },
    studio: { result: 'skipped' },
    selected: { result: 'success' },
  }
  verifyJobs(results, expected)
  const [spatial, studio] = expected.selected
  for (const matrix of [[], [spatial, spatial], [spatial, { ...studio, run: '999' }],
    [spatial, { ...studio, attempt: '1' }], [spatial, studio, studio]]) {
    results.identity.outputs.selected = JSON.stringify(matrix)
    assert.throws(() => verifyJobs(results, expected), /plan differs/)
  }
  results.identity.outputs = { spatial: 'build', studio: 'build', selected: '[{}]' }
  assert.throws(() => verifyJobs(results, expected), /plan differs/)
})

async function observedBuild(root, unit) {
  const { units, identity } = await computeIdentity(root)
  const input = identity[unit].input
  const observed = JSON.parse(await readFile(join(root, 'vendor/cad/builder', `${unit}.json`)))
  observed.build_script = input.files.find(({ path }) => path === `${unit}/build.sh`).sha256
  return { units, input, observed, qualificationId: identity[unit].qualificationId }
}

test('reviewed tools pass and drift refuses before the compile callback', async () => {
  for (const unit of ['spatial', 'studio']) {
    const { units, input, observed } = await observedBuild(repo, unit)
    assert.equal(runVerifiedBuild(units, unit, observed, input, () => 'compile'), 'compile')
    const fields = [
      'bindgen', 'clang', 'archiver', 'wasm_linker', 'host_linker', 'node',
      'host_cc', 'bindgen_host_rust', 'bindgen_install_lock', 'bindgen_install_flags',
      'build_script', 'target_libraries', ...(unit === 'studio' ? ['gzip', 'gzip_flags'] : []),
    ]
    for (const field of fields)
      assert.throws(() => runVerifiedBuild(units, unit, { ...observed, [field]: null }, input,
        () => assert.fail('drift reached compilation')), refusal('builder_mismatch'))
  }
})

test('tampered observation cannot reach release storage', async () => {
  const root = await fixture()
  const dir = await candidate(root, 'studio')
  const { observed, qualificationId } = await observedBuild(root, 'studio')
  await edit(dir, 'manifest.json', (text) => {
    const manifest = JSON.parse(text)
    manifest.provenance.run = { id: '123', attempt: '1', workflow: 'CAD WebAssembly' }
    manifest.provenance.builder = { ...observed, gzip: null }
    return JSON.stringify(manifest)
  })
  const publishers = [publish]
  if (process.env.CAD_BOOTSTRAP_TEST_ROOT)
    publishers.push((await import(join(process.env.CAD_BOOTSTRAP_TEST_ROOT, 'scripts/cad/publish.mjs'))).publish)
  for (const publishCandidate of publishers)
    await assert.rejects(publishCandidate({
      root, unit: 'studio', packageDir: dir, commit: COMMIT,
      runId: '123', runAttempt: '1', approvedQualificationId: qualificationId,
      env: ENV('PUBLISH'), fetchImpl: () => assert.fail('builder drift reached storage'),
    }), refusal('builder_mismatch'))
})

describe('publication (AC05)', () => {
  test('refuses historical qualification on a new candidate before storage', async () => {
    const root = await fixture()
    const dir = await candidate(root, 'studio')
    await edit(root, 'studio/tests/studio.rs', (text) => text + '\n// revised qualification\n')
    const unexpectedFetch = () => assert.fail('publication touched storage')
    await assert.rejects(publish({
      root, unit: 'studio', packageDir: dir, commit: COMMIT,
      env: ENV('PUBLISH'), fetchImpl: unexpectedFetch,
    }), refusal('qualification_mismatch'))
    await assert.rejects(stage({
      root, mode: 'candidate', from: { studio: dir },
    }), refusal('qualification_mismatch'))
  })

  test('refuses candidate provenance from another run before storage', async () => {
    const root = await fixture()
    const dir = await candidate(root, 'studio')
    const approvedQualificationId = (await ids(root)).studioQ
    await assert.rejects(publish({
      root, unit: 'studio', packageDir: dir, commit: COMMIT,
      approvedQualificationId, runId: '123', runAttempt: '2',
      env: ENV('PUBLISH'), fetchImpl: () => assert.fail('publication touched storage'),
    }), refusal('provenance'))
  })

  for (const [path, modify, code] of [
    ['scripts/cad/cad-release.test.mjs', (text) => text + '\n// changed test\n', 'qualification_approval'],
    ['src/server/cad-studio.test.ts', (text) => text + '\n// changed route test\n', 'qualification_approval'],
    ['test/happy-dom.ts', (text) => text + '\n// changed preload\n', 'qualification_approval'],
    ['test/vite-imports.ts', (text) => text + '\n// changed import preload\n', 'qualification_approval'],
    ['vendor/cad/units.json', (text) => {
      const data = JSON.parse(text)
      data.qualification = data.qualification.filter((file) => file !== 'test/happy-dom.ts')
      return JSON.stringify(data)
    }, 'recipe_unapproved'],
  ]) {
    test(`refuses self-consistent changed qualification input ${path} before storage`, async () => {
      const root = await fixture()
      const approvedQualificationId = (await ids(root)).studioQ
      await edit(root, path, modify)
      const dir = await candidate(root, 'studio')
      const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
      assert.notEqual(manifest.qualificationId, approvedQualificationId)
      assert.equal(manifest.qualificationId, (await ids(root)).studioQ)
      for (const publishCandidate of [publish, ...(process.env.CAD_BOOTSTRAP_TEST_ROOT
        ? [(await import(join(process.env.CAD_BOOTSTRAP_TEST_ROOT, 'scripts/cad/publish.mjs'))).publish]
        : [])]) {
        await assert.rejects(publishCandidate({
          root, unit: 'studio', packageDir: dir, commit: COMMIT, approvedQualificationId,
          env: ENV('PUBLISH'), fetchImpl: () => assert.fail('publication touched storage'),
        }), refusal(code))
      }
    })
  }

  test('all declared local dependency bytes bind both trusted approvals', async () => {
    const root = await fixture()
    const base = await ids(root)
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const paths = [...Object.values(pkg.patchedDependencies),
      ...Object.values(pkg.dependencies).filter((value) => value.startsWith('file:')).map((value) => value.slice(5))]
    assert.equal(paths.length, 6)
    const publishers = [publish]
    if (process.env.CAD_BOOTSTRAP_TEST_ROOT)
      publishers.push((await import(join(process.env.CAD_BOOTSTRAP_TEST_ROOT, 'scripts/cad/publish.mjs'))).publish)
    for (const path of paths) {
      const file = join(root, path)
      const bytes = await readFile(file)
      try {
        await writeFile(file, Buffer.concat([bytes, Buffer.from('changed')]))
        const next = await ids(root)
        for (const unit of ['spatial', 'studio']) {
          assert.equal(next[unit], base[unit], path)
          assert.notEqual(next[`${unit}Q`], base[`${unit}Q`], path)
          const packageDir = await candidate(root, unit)
          for (const publishCandidate of publishers)
            await assert.rejects(publishCandidate({
              root, unit, packageDir, commit: COMMIT, approvedQualificationId: base[`${unit}Q`],
              env: ENV('PUBLISH'), fetchImpl: () => assert.fail('publication touched storage'),
            }), refusal('qualification_approval'))
        }
      } finally {
        await writeFile(file, bytes)
      }
    }
  })

  test('refuses a missing local dependency file and an uncovered declaration', async () => {
    const root = await fixture()
    const path = 'patches/nitro@3.0.260903-beta.patch'
    const bytes = await readFile(join(root, path))
    await rm(join(root, path))
    await assert.rejects(computeIdentity(root), refusal('input_missing'))
    await writeFile(join(root, path), bytes)
    await edit(root, 'vendor/cad/units.json', (text) => {
      const units = JSON.parse(text)
      units.qualification = units.qualification.filter((input) => input !== path)
      return JSON.stringify(units)
    })
    await assert.rejects(computeIdentity(root), refusal('qualification_dependencies'))
  })

  test('pre-lock publication accepts a newly reviewed qualification ID', async () => {
    const root = await fixture()
    await pendingSelection(root, ['studio'])
    await edit(root, 'test/happy-dom.ts', (text) => text + '\n// approved revision\n')
    const dir = await candidate(root, 'studio')
    const approvedQualificationId = (await ids(root)).studioQ
    const store = fakeS3()
    const { entry } = await publish({
      root, unit: 'studio', packageDir: dir, commit: COMMIT, approvedQualificationId,
      env: ENV('PUBLISH'), fetchImpl: store.fetchImpl,
    })
    assert.equal(entry.qualificationId, approvedQualificationId)
  })

  test('publishes files, then the manifest, then the input mapping', async () => {
    const root = await fixture()
    const store = fakeS3()
    const dir = await candidate(root, 'studio')
    const manifest = JSON.parse(
      await readFile(join(dir, 'manifest.json'), 'utf8'),
    )
    const { entry, outcome } = await publish({
      root,
      unit: 'studio',
      packageDir: dir,
      commit: COMMIT,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    })
    assert.equal(outcome, 'created')
    assert.equal(entry.releaseId, manifest.releaseId)
    const keys = [...store.objects.keys()]
    const manifestAt = keys.indexOf(
      releaseKey('studio', manifest.releaseId, 'manifest.json'),
    )
    for (const file of manifest.files)
      assert.ok(
        keys.indexOf(releaseKey('studio', manifest.releaseId, file.name)) <
          manifestAt,
      )
    assert.equal(keys.at(-1), inputKey('studio', manifest.inputId))
    const gz = store.objects.get(
      releaseKey('studio', manifest.releaseId, 'theorem_studio_bg.wasm.gz'),
    )
    assert.equal(gz.type, 'application/gzip')
    assert.equal(gz.encoding, null)
  })

  test('a failure after the first object write leaves no release and no mapping', async () => {
    const root = await fixture()
    const store = fakeS3({ failAfterPuts: 1 })
    const dir = await candidate(root, 'studio')
    const manifest = JSON.parse(
      await readFile(join(dir, 'manifest.json'), 'utf8'),
    )
    await assert.rejects(
      publish({
        root,
        unit: 'studio',
        packageDir: dir,
        commit: COMMIT,
        env: ENV('PUBLISH'),
        fetchImpl: store.fetchImpl,
      }),
      refusal('release_store_unavailable'),
    )
    assert.equal(store.objects.size, 1)
    assert.ok(
      !store.objects.has(
        releaseKey('studio', manifest.releaseId, 'manifest.json'),
      ),
    )
    assert.ok(!store.objects.has(inputKey('studio', manifest.inputId)))
    // A lock that selected it anyway (its entry computed elsewhere) is refused.
    const elsewhere = fakeS3()
    const { entry } = await publish({
      root,
      unit: 'studio',
      packageDir: dir,
      commit: COMMIT,
      env: ENV('PUBLISH'),
      fetchImpl: elsewhere.fetchImpl,
    })
    await pendingSelection(root, ['spatial'])
    await writeLockEntry(root, 'studio', entry)
    await assert.rejects(
      stage({
        root,
        mode: 'deploy',
        env: ENV('READ'),
        fetchImpl: store.fetchImpl,
      }),
      (error) =>
        ['release_missing', 'release_not_selected'].includes(error.code),
    )
  })

  test('resumes after manifest creation with the original artifact only', async () => {
    const root = await fixture()
    const dir = await candidate(root, 'studio')
    const manifestFile = join(dir, 'manifest.json')
    const original = await readFile(manifestFile, 'utf8')
    const manifest = JSON.parse(original)
    const store = fakeS3({ failAfterPuts: manifest.files.length + 1 })
    const request = { root, unit: 'studio', packageDir: dir, commit: COMMIT, env: ENV('PUBLISH') }
    await assert.rejects(
      publish({ ...request, fetchImpl: store.fetchImpl }),
      refusal('release_store_unavailable'),
    )
    const manifestKey = releaseKey('studio', manifest.releaseId, 'manifest.json')
    const mappingKey = inputKey('studio', manifest.inputId)
    assert.ok(store.objects.has(manifestKey))
    assert.ok(!store.objects.has(mappingKey))
    const recovered = fakeS3()
    for (const [key, value] of store.objects) recovered.objects.set(key, value)
    await writeFile(manifestFile, JSON.stringify({
      ...manifest,
      provenance: { ...manifest.provenance, run: { id: '77', attempt: '2', workflow: 'CAD WebAssembly' } },
    }))
    await assert.rejects(publish({ ...request, fetchImpl: recovered.fetchImpl }),
      refusal('release_conflict'))
    assert.ok(!recovered.objects.has(mappingKey))
    await writeFile(manifestFile, original)
    await publish({ ...request, fetchImpl: recovered.fetchImpl })
    assert.ok(recovered.objects.has(mappingKey))
    assert.equal(Buffer.from(recovered.objects.get(manifestKey).body).toString(), original)
  })

  test('a retry after the fault completes on the same objects', async () => {
    const root = await fixture()
    const faulty = fakeS3({ failAfterPuts: 1 })
    const dir = await candidate(root, 'studio')
    await assert.rejects(
      publish({
        root,
        unit: 'studio',
        packageDir: dir,
        commit: COMMIT,
        env: ENV('PUBLISH'),
        fetchImpl: faulty.fetchImpl,
      }),
    )
    const store = fakeS3()
    for (const [key, value] of faulty.objects) store.objects.set(key, value)
    const { outcome } = await publish({
      root,
      unit: 'studio',
      packageDir: dir,
      commit: COMMIT,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    })
    assert.equal(outcome, 'created')
  })

  test('publishing the same package again is idempotent', async () => {
    const root = await fixture()
    const store = fakeS3()
    const dir = await candidate(root, 'spatial')
    const args = {
      root,
      unit: 'spatial',
      packageDir: dir,
      commit: COMMIT,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    }
    const first = await publish(args)
    const second = await publish(args)
    assert.equal(second.outcome, 'exists')
    assert.deepEqual(second.entry, first.entry)
  })

  test('different bytes for a published input never replace the release', async () => {
    const root = await fixture()
    const store = fakeS3()
    const first = await candidate(root, 'spatial', 'build one')
    const { entry } = await publish({
      root,
      unit: 'spatial',
      packageDir: first,
      commit: COMMIT,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    })
    const mapping = store.objects.get(inputKey('spatial', entry.inputId)).body
    const second = await candidate(root, 'spatial', 'build two')
    await assert.rejects(
      publish({
        root,
        unit: 'spatial',
        packageDir: second,
        commit: COMMIT,
        env: ENV('PUBLISH'),
        fetchImpl: store.fetchImpl,
      }),
      refusal('input_published'),
    )
    assert.deepEqual(
      store.objects.get(inputKey('spatial', entry.inputId)).body,
      mapping,
    )
  })

  test('an existing key with other bytes is a conflict', async () => {
    const root = await fixture()
    const store = fakeS3()
    const dir = await candidate(root, 'studio')
    const manifest = JSON.parse(
      await readFile(join(dir, 'manifest.json'), 'utf8'),
    )
    const file = manifest.files[0]
    store.objects.set(releaseKey('studio', manifest.releaseId, file.name), {
      body: new TextEncoder().encode('squatter'),
      type: file.type,
      sha256: 'x',
      encoding: null,
    })
    await assert.rejects(
      publish({
        root,
        unit: 'studio',
        packageDir: dir,
        commit: COMMIT,
        env: ENV('PUBLISH'),
        fetchImpl: store.fetchImpl,
      }),
      refusal('release_conflict'),
    )
    assert.ok(
      !store.objects.has(
        releaseKey('studio', manifest.releaseId, 'manifest.json'),
      ),
    )
  })

  test('a pull request build records and publishes its reviewed head, not the merge commit', async () => {
    // On pull_request, GITHUB_SHA (COMMIT here) is GitHub's synthetic merge
    // commit; the workflow passes the checked-out head as THEOREM_CAD_COMMIT.
    const head = 'b'.repeat(40)
    const root = await fixture()
    const store = fakeS3()
    process.env.THEOREM_CAD_COMMIT = head
    let dir
    try {
      dir = await candidate(root, 'spatial')
    } finally {
      delete process.env.THEOREM_CAD_COMMIT
    }
    const manifest = JSON.parse(
      await readFile(join(dir, 'manifest.json'), 'utf8'),
    )
    assert.equal(manifest.provenance.commit, head)
    const args = {
      root,
      unit: 'spatial',
      packageDir: dir,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    }
    await assert.rejects(
      publish({ ...args, commit: COMMIT }),
      refusal('provenance'),
    )
    const { outcome, entry } = await publish({ ...args, commit: head })
    assert.equal(outcome, 'created')
    assert.equal(entry.provenance.commit, head)
  })

  test('refuses another commit, stale sources and a substituted file', async () => {
    const root = await fixture()
    const store = fakeS3()
    const dir = await candidate(root, 'studio')
    const args = {
      root,
      unit: 'studio',
      packageDir: dir,
      env: ENV('PUBLISH'),
      fetchImpl: store.fetchImpl,
    }
    await assert.rejects(
      publish({ ...args, commit: 'c'.repeat(40) }),
      refusal('provenance'),
    )
    await edit(
      root,
      'studio/src/lib.rs',
      (text) => `${text}\n// after the build\n`,
    )
    await assert.rejects(
      publish({ ...args, commit: COMMIT }),
      refusal('candidate_stale'),
    )
    const fresh = await fixture()
    const other = await candidate(fresh, 'studio')
    await writeFile(join(other, 'theorem_studio.js'), 'export default 1\n')
    await assert.rejects(
      publish({ ...args, root: fresh, packageDir: other, commit: COMMIT }),
      (error) => ['size_mismatch', 'digest_mismatch'].includes(error.code),
    )
    assert.equal(store.objects.size, 0)
  })

  test('refuses without the publication credential', async () => {
    const root = await fixture()
    const dir = await candidate(root, 'studio')
    await assert.rejects(
      publish({
        root,
        unit: 'studio',
        packageDir: dir,
        commit: COMMIT,
        env: ENV('READ'),
        fetchImpl: fakeS3().fetchImpl,
      }),
      refusal('release_store_unconfigured'),
    )
  })
})

describe('deploy preflight (AC06)', () => {
  test('stages the selected pair from the store', async () => {
    const { root, store } = await published()
    assert.deepEqual(await lockProblems(root), [])
    const receipt = await stage({
      root,
      mode: 'deploy',
      env: ENV('READ'),
      fetchImpl: store.fetchImpl,
    })
    const lock = JSON.parse(
      await readFile(join(root, 'vendor/cad/releases.lock.json'), 'utf8'),
    )
    assert.equal(receipt.mode, 'deploy')
    assert.equal(receipt.units.studio.releaseId, lock.units.studio.releaseId)
    assert.equal(receipt.native.sdk, await sdkVersion(root))
    await stat(join(root, 'src/spatial-wasm/theorem_spatial_cadrs_bg.wasm'))
    await stat(
      join(
        root,
        `.studio/v1/${lock.units.studio.releaseId}/theorem_studio_bg.wasm.gz`,
      ),
    )
    const written = JSON.parse(
      await readFile(join(root, '.cad-release.json'), 'utf8'),
    )
    assert.deepEqual(written, receipt)
  })

  const refuses = async (prepare, code) => {
    const { root, store } = await published()
    await prepare({ root, store })
    await assert.rejects(
      stage({
        root,
        mode: 'deploy',
        env: ENV('READ'),
        fetchImpl: store.fetchImpl,
      }),
      refusal(code),
    )
    await assert.rejects(stat(join(root, 'src/spatial-wasm')))
    await assert.rejects(stat(join(root, '.cad-release.json')))
  }

  test('refuses a missing lock', () =>
    refuses(
      ({ root }) => rm(join(root, 'vendor/cad/releases.lock.json')),
      'lock_missing',
    ))

  test('refuses changed sources without a lock update', () =>
    refuses(
      ({ root }) =>
        edit(root, 'spatial/src/lib.rs', (text) => `${text}\n// edit\n`),
      'lock_stale',
    ))

  test('requalifies selected artifact bytes with the other unit pending', async () => {
    const { root } = await published()
    const dir = await candidate(root, 'studio')
    await pendingSelection(root, ['spatial'])
    await edit(root, 'studio/tests/studio.rs', (text) => text + '\n// changed qualification\n')
    const receipt = await stage({
      root, mode: 'selected', from: { studio: dir },
      fetchImpl: () => assert.fail('selected staging touched storage'),
    })
    assert.equal(receipt.mode, 'selected')
    assert.ok(receipt.units.studio)
    await edit(dir, 'theorem_studio.js', (text) => text + 'wrong bytes')
    await assert.rejects(
      stage({ root, mode: 'selected', from: { studio: dir } }),
      refusal('size_mismatch'),
    )
  })

  test('deploy can reuse the immutable release after a qualification-only edit', async () => {
    const { root, store } = await published()
    await edit(root, 'studio/tests/studio.rs', (text) => text + '\n// new test\n')
    assert.deepEqual(await lockProblems(root), [])
    await stage({ root, mode: 'deploy', env: ENV('READ'), fetchImpl: store.fetchImpl })
  })

  test('refuses a selection that misstates the stored qualification', () =>
    refuses(({ root }) =>
      edit(root, 'vendor/cad/releases.lock.json', (text) => {
        const lock = JSON.parse(text)
        lock.units.studio.qualificationId = '0'.repeat(64)
        return JSON.stringify(lock)
      }),
    'manifest_mismatch'))

  test('refuses a stale ABI', () =>
    refuses(
      ({ root }) =>
        edit(root, 'vendor/cad/releases.lock.json', (text) =>
          text.replace('"abi": 1', '"abi": 2'),
        ),
      'abi_mismatch',
    ))

  test('refuses another native contract', () =>
    refuses(
      ({ root }) =>
        edit(root, 'vendor/cad/releases.lock.json', (text) =>
          text.replace(/"sdk": "[^"]+"/, '"sdk": "0.0.0"'),
        ),
      'native_contract_mismatch',
    ))

  test('refuses a missing object', () =>
    refuses(({ store }) => {
      const key = [...store.objects.keys()].find((name) =>
        name.endsWith('theorem_studio.js'),
      )
      store.objects.delete(key)
    }, 'release_missing'))

  test('refuses corrupt bytes', () =>
    refuses(({ store }) => {
      const key = [...store.objects.keys()].find((name) =>
        name.endsWith('theorem_spatial_cadrs_bg.wasm'),
      )
      const object = store.objects.get(key)
      const body = new Uint8Array(object.body)
      body[0] ^= 0xff
      store.objects.set(key, { ...object, body })
    }, 'digest_mismatch'))

  test('refuses an object stored with Content-Encoding', () =>
    refuses(({ store }) => {
      const key = [...store.objects.keys()].find((name) =>
        name.endsWith('.wasm.gz'),
      )
      store.objects.get(key).encoding = 'gzip'
    }, 'object_metadata'))

  test('refuses a replaced manifest', () =>
    refuses(({ store }) => {
      const key = [...store.objects.keys()].find(
        (name) => name.includes('/studio/') && name.endsWith('manifest.json'),
      )
      const object = store.objects.get(key)
      store.objects.set(key, {
        ...object,
        body: new TextEncoder().encode(
          `${new TextDecoder().decode(object.body)} `,
        ),
      })
    }, 'manifest_mismatch'))

  test('refuses without the bucket configuration or read credential', async () => {
    const { root, store } = await published()
    for (const missing of [
      'THEOREM_CAD_R2_BUCKET',
      'THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY',
    ]) {
      const env = { ...ENV('READ'), [missing]: '' }
      await assert.rejects(
        stage({ root, mode: 'deploy', env, fetchImpl: store.fetchImpl }),
        refusal('release_store_unconfigured'),
      )
    }
    // The publication credential is not a build credential.
    await assert.rejects(
      stage({
        root,
        mode: 'deploy',
        env: ENV('PUBLISH'),
        fetchImpl: store.fetchImpl,
      }),
      refusal('release_store_unconfigured'),
    )
  })

  test('refuses a pending selection', async () => {
    const root = await fixture()
    await pendingSelection(root, ['spatial', 'studio'])
    await assert.rejects(
      stage({
        root,
        mode: 'deploy',
        env: ENV('READ'),
        fetchImpl: fakeS3().fetchImpl,
      }),
      refusal('release_not_selected'),
    )
  })
})

describe('the Cloudflare build', () => {
  test('exposes CAD read credentials only to the deploy preflight', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cad-build-env-'))
    try {
      for (const folder of ['scripts', 'bin', 'terminal']) {
        await mkdir(join(root, folder))
      }
      await cp(join(repo, 'scripts/build-cloudflare.sh'), join(root, 'scripts/build-cloudflare.sh'))
      await cp(join(repo, 'scripts/build-cloudflare-staged.sh'), join(root, 'scripts/build-cloudflare-staged.sh'))
      await writeFile(join(root, 'bin/dirname'), `#!/bin/sh
set -eu
test -z "\${THEOREM_CAD_R2_READ_ACCESS_KEY_ID+x}\${THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY+x}"
test -z "\${cad_read_key_id+x}\${cad_read_secret_key+x}"
exec /usr/bin/dirname "$@"
`, { mode: 0o700 })
      const check = `#!/bin/sh
set -eu
test "$THEOREM_CAD_R2_BUCKET" = dummy-bucket
test -z "\${cad_read_key_id+x}\${cad_read_secret_key+x}"
case "$*" in
  'scripts/cad/stage.mjs --deploy')
    test "$THEOREM_CAD_R2_READ_ACCESS_KEY_ID" = dummy-id
    test "$THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY" = dummy-key
    ;;
  *)
    test -z "\${THEOREM_CAD_R2_READ_ACCESS_KEY_ID+x}\${THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY+x}"
    ;;
esac
case "$*" in
  -e*) echo 0.2.0 ;;
  --version) ;;
  *) echo "$*" ;;
esac
`
      await writeFile(join(root, 'bin/bun'), check, { mode: 0o700 })
      await writeFile(join(root, 'bin/rustup'), check, { mode: 0o700 })
      await writeFile(join(root, 'bin/wasm-bindgen'), check + "echo 'wasm-bindgen 0.2.0'\n", { mode: 0o700 })
      await writeFile(join(root, 'terminal/build.sh'), check + "echo terminal\n")
      const output = execFileSync('/bin/sh', ['scripts/build-cloudflare.sh'], {
        cwd: root,
        encoding: 'utf8',
        env: {
          PATH: join(root, 'bin') + ':/usr/bin:/bin',
          WORKERS_CI: '1',
          THEOREM_CAD_R2_BUCKET: 'dummy-bucket',
          THEOREM_CAD_R2_READ_ACCESS_KEY_ID: 'dummy-id',
          THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY: 'dummy-key',
          cad_read_key_id: 'inherited-export',
          cad_read_secret_key: 'inherited-export',
        },
      })
      assert.match(output, /auth-authority.live.test.ts\n.*stage.mjs --deploy\ntoolchain install/)
      assert.match(output, /terminal\nrun build:output-frame/)
      assert.match(output, /vite build\nscripts\/semantic-q8\/check-output.mjs/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('stages releases before anything else is built and never compiles CAD', async () => {
    const entry = await readFile(join(repo, 'scripts/build-cloudflare.sh'), 'utf8')
    const staged = await readFile(join(repo, 'scripts/build-cloudflare-staged.sh'), 'utf8')
    assert.match(entry, /bun scripts\/cad\/stage.mjs --deploy\nunset .*\n\nexec sh scripts\/build-cloudflare-staged.sh/)
    const script = entry + staged
    const commands = script
      .split('\n')
      .filter((line) => line.trim() && !line.trim().startsWith('#'))
    const preflight = commands.findIndex(
      (line) => line.trim() === 'bun scripts/cad/stage.mjs --deploy',
    )
    assert.ok(preflight >= 0, 'the preflight runs')
    const viteBuild = commands.findIndex((line) => line.includes('vite build'))
    const terminal = commands.findIndex((line) =>
      line.includes('terminal/build.sh'),
    )
    assert.ok(preflight < terminal && preflight < viteBuild)
    for (const line of commands) {
      assert.doesNotMatch(
        line,
        /spatial\/build\.sh|studio\/build\.sh|cad\/package\.mjs/,
      )
      assert.doesNotMatch(line, /cargo .*(spatial|studio|cadrs)/)
    }
  })
})
