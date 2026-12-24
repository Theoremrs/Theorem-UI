#!/usr/bin/env node
// Generates THIRD_PARTY_CRATES.txt for OP Studio's wasm32-unknown-unknown build
// of `op-host-web --features portable-editor` from `cargo metadata`.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const DISALLOWED_COPYLEFT = /\b(?:A?GPL|LGPL)\b/i
const WEAK_COPYLEFT = /\bMPL-2\.0\b/i

function cleanRepoUrl(repository) {
  if (!repository) return ''
  return repository.replace(/\.git$/u, '')
}

/**
 * Computes the normal runtime dependency closure linked into the wasm32 target
 * for the root package, excluding dev-dependencies, build-dependencies, and
 * host-side proc-macro crates.
 */
export function resolveRuntimeCrates(metadata) {
  const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]))
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]))
  const root =
    metadata.resolve.root ??
    metadata.packages.find((pkg) => pkg.name === 'op-host-web')?.id
  if (!root) {
    throw new Error('Could not determine root package in cargo metadata')
  }

  const visited = new Set()
  const queue = [root]
  while (queue.length > 0) {
    const id = queue.shift()
    if (visited.has(id)) continue
    const pkg = packages.get(id)
    if (!pkg) continue
    const isProcMacro = pkg.targets?.some((target) =>
      target.kind.includes('proc-macro'),
    )
    if (isProcMacro) continue
    visited.add(id)
    const node = nodes.get(id)
    if (!node) continue
    for (const dep of node.deps) {
      const isNormal = dep.dep_kinds.some((kind) => kind.kind === null)
      if (isNormal && !visited.has(dep.pkg)) queue.push(dep.pkg)
    }
  }

  return [...visited]
    .map((id) => packages.get(id))
    .filter(Boolean)
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
    )
}

/**
 * Validates SPDX license expressions and renders a deterministic notice report
 * for all wasm-linked runtime crates.
 */
export function formatCrateNotices(metadata) {
  const crates = resolveRuntimeCrates(metadata)
  const workspace = crates.filter((pkg) => pkg.source === null)
  const external = crates.filter((pkg) => pkg.source !== null)

  for (const pkg of crates) {
    if (!pkg.license || !pkg.license.trim()) {
      throw new Error(
        `Crate ${pkg.name} ${pkg.version} is missing SPDX license metadata`,
      )
    }
    if (DISALLOWED_COPYLEFT.test(pkg.license)) {
      throw new Error(
        `Crate ${pkg.name} ${pkg.version} carries disallowed copyleft license: ${pkg.license}`,
      )
    }
  }

  const weakCopyleft = external.filter((pkg) => WEAK_COPYLEFT.test(pkg.license))
  const byLicense = new Map()
  for (const pkg of external) {
    byLicense.set(pkg.license, (byLicense.get(pkg.license) ?? 0) + 1)
  }

  const lines = [
    '# OP Studio WASM Third-Party Rust Crate Notices',
    '#',
    '# Generated from `cargo metadata --manifest-path crates/op-host-web/Cargo.toml',
    '# --locked --format-version 1 --filter-platform wasm32-unknown-unknown --features portable-editor`',
    '# Scope: normal runtime dependency closure linked into op_host_web.wasm',
    '# (dev-dependencies, build-dependencies, and host-only proc-macro crates excluded).',
    '',
    `Total runtime-linked crates: ${crates.length} (${workspace.length} workspace MIT + ${external.length} external)`,
    'GPL / LGPL / AGPL crates: 0',
    '',
  ]

  if (weakCopyleft.length > 0) {
    lines.push('Weak-copyleft (MPL-2.0) crates linked unmodified:')
    for (const pkg of weakCopyleft) {
      const repo = cleanRepoUrl(pkg.repository)
      lines.push(
        `- ${pkg.name} ${pkg.version} (${pkg.license}) — source: https://crates.io/crates/${pkg.name}/${pkg.version}${repo ? `, repo: ${repo}` : ''}, text: https://mozilla.org/MPL/2.0/`,
      )
    }
    lines.push('')
  }

  lines.push('External crate license summary:')
  for (const [license, count] of [...byLicense.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    lines.push(`- ${license}: ${count}`)
  }

  lines.push('', 'External runtime crates (name | version | license | repository):')
  for (const pkg of external) {
    const repo =
      cleanRepoUrl(pkg.repository) ||
      `https://crates.io/crates/${pkg.name}/${pkg.version}`
    lines.push(`${pkg.name} | ${pkg.version} | ${pkg.license} | ${repo}`)
  }

  lines.push('', 'Workspace crates (OP Studio and Jian):')
  for (const pkg of workspace) {
    lines.push(`${pkg.name} | ${pkg.version} | ${pkg.license}`)
  }

  return `${lines.join('\n')}\n`
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [srcDir, outPath] = process.argv.slice(2)
  if (!srcDir || !outPath) {
    console.error(
      'Usage: node op-studio/crate-notices.mjs <op-studio-src> <output-file>',
    )
    process.exit(1)
  }
  const raw = execFileSync(
    'cargo',
    [
      'metadata',
      '--manifest-path',
      'crates/op-host-web/Cargo.toml',
      '--locked',
      '--format-version',
      '1',
      '--filter-platform',
      'wasm32-unknown-unknown',
      '--features',
      'portable-editor',
    ],
    {
      cwd: srcDir,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  )
  const report = formatCrateNotices(JSON.parse(raw))
  writeFileSync(outPath, report, 'utf8')
}
