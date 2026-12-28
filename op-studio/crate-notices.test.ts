import { expect, test } from 'bun:test'
import { formatCrateNotices, resolveRuntimeCrates } from './crate-notices.mjs'

const pkg = (
  id: string,
  name: string,
  version: string,
  license: string | null,
  options: {
    source?: string | null
    repository?: string
    procMacro?: boolean
  } = {},
) => ({
  id,
  name,
  version,
  license,
  source: options.source === undefined ? 'registry+https://github.com/rust-lang/crates.io-index' : options.source,
  repository: options.repository ?? `https://github.com/example/${name}`,
  targets: [{ kind: [options.procMacro ? 'proc-macro' : 'lib'] }],
})

const fixtureMetadata = () => ({
  packages: [
    pkg('op-host-web#0.10.1', 'op-host-web', '0.10.1', 'MIT', { source: null }),
    pkg('option-ext#0.2.0', 'option-ext', '0.2.0', 'MPL-2.0', {
      repository: 'https://github.com/soc/option-ext.git',
    }),
    pkg('serde#1.0.0', 'serde', '1.0.0', 'MIT OR Apache-2.0'),
    pkg('serde_derive#1.0.0', 'serde_derive', '1.0.0', 'MIT OR Apache-2.0', {
      procMacro: true,
    }),
    pkg('cc#1.0.0', 'cc', '1.0.0', 'MIT OR Apache-2.0'),
    pkg('criterion#0.5.0', 'criterion', '0.5.0', 'Apache-2.0 OR MIT'),
  ],
  resolve: {
    root: 'op-host-web#0.10.1',
    nodes: [
      {
        id: 'op-host-web#0.10.1',
        deps: [
          { pkg: 'option-ext#0.2.0', dep_kinds: [{ kind: null }] },
          { pkg: 'serde#1.0.0', dep_kinds: [{ kind: null }] },
          { pkg: 'cc#1.0.0', dep_kinds: [{ kind: 'build' }] },
          { pkg: 'criterion#0.5.0', dep_kinds: [{ kind: 'dev' }] },
        ],
      },
      {
        id: 'serde#1.0.0',
        deps: [{ pkg: 'serde_derive#1.0.0', dep_kinds: [{ kind: null }] }],
      },
      { id: 'option-ext#0.2.0', deps: [] },
      { id: 'serde_derive#1.0.0', deps: [] },
      { id: 'cc#1.0.0', deps: [] },
      { id: 'criterion#0.5.0', deps: [] },
    ],
  },
})

test('resolveRuntimeCrates includes only wasm-linked normal runtime dependencies', () => {
  const crates = resolveRuntimeCrates(fixtureMetadata())
  expect(crates.map((entry) => entry.name)).toEqual([
    'op-host-web',
    'option-ext',
    'serde',
  ])
})

test('formatCrateNotices lists weak-copyleft MPL-2.0 crates explicitly with source links', () => {
  const report = formatCrateNotices(fixtureMetadata())
  expect(report).toContain('Weak-copyleft (MPL-2.0) crates linked unmodified:')
  expect(report).toContain('option-ext 0.2.0')
  expect(report).toContain('https://github.com/soc/option-ext')
  expect(report).toContain('https://crates.io/crates/option-ext/0.2.0')
  expect(report).toContain('https://mozilla.org/MPL/2.0/')
  expect(report).not.toContain('serde_derive')
  expect(report).not.toContain('criterion')
})

test('formatCrateNotices refuses strong copyleft (GPL/AGPL) or unlicensed crates', () => {
  const withGpl = fixtureMetadata()
  withGpl.packages.push(pkg('bad#1.0.0', 'bad', '1.0.0', 'GPL-3.0-only'))
  withGpl.resolve.nodes[0]!.deps.push({ pkg: 'bad#1.0.0', dep_kinds: [{ kind: null }] })
  withGpl.resolve.nodes.push({ id: 'bad#1.0.0', deps: [] })
  expect(() => formatCrateNotices(withGpl)).toThrow(/disallowed copyleft/i)

  const unlicensed = fixtureMetadata()
  unlicensed.packages.push(pkg('nolicense#1.0.0', 'nolicense', '1.0.0', null))
  unlicensed.resolve.nodes[0]!.deps.push({ pkg: 'nolicense#1.0.0', dep_kinds: [{ kind: null }] })
  unlicensed.resolve.nodes.push({ id: 'nolicense#1.0.0', deps: [] })
  expect(() => formatCrateNotices(unlicensed)).toThrow(/missing SPDX license/i)
})
