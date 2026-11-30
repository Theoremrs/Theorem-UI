#!/usr/bin/env node
// IDE-033: records, for each editor or Markdown module the workbench depends on (and the two
// the spec evaluates but does not adopt), the license, the version in the lockfile and the
// dependency cost. Every number comes from a command this script runs; the commands are written
// into the output. Compatibility and owner-sync notes are statements about this repository's
// code, each with the file that shows it.
//
//   node scripts/ide-third-party-modules.mjs
//
// Writes docs/plans/evidence/ide-third-party-modules.json and .md.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const terminal = path.join(root, 'terminal')
const outDir = path.join(root, 'docs/plans/evidence')
const commands = []

function run(cmd, args, cwd) {
  const line = `${cmd} ${args.join(' ')}`
  commands.push(`(cd ${path.relative(root, cwd) || '.'} && ${line})`)
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
}

// ---- Rust: cargo metadata for the shipped target --------------------------------------------
const TARGET = 'wasm32-unknown-unknown'
const meta = JSON.parse(
  run(
    'cargo',
    [
      'metadata',
      '--offline',
      '--format-version',
      '1',
      '--filter-platform',
      TARGET,
    ],
    terminal,
  ),
)
const byId = new Map(meta.packages.map((p) => [p.id, p]))
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]))
const rootId = meta.resolve.root ?? meta.workspace_default_members?.[0]

function normalDeps(id) {
  return (nodes.get(id)?.deps ?? [])
    .filter((d) => d.dep_kinds.some((k) => k.kind === null))
    .map((d) => d.pkg)
}
function closure(id) {
  const seen = new Set()
  const stack = [id]
  while (stack.length) {
    const next = stack.pop()
    for (const dep of normalDeps(next)) {
      if (!seen.has(dep)) {
        seen.add(dep)
        stack.push(dep)
      }
    }
  }
  return seen
}
function pkg(name) {
  const found = meta.packages.filter((p) => p.name === name)
  if (found.length !== 1)
    throw new Error(`${name}: ${found.length} packages in the graph`)
  return found[0]
}

const workspaceMembers = new Set(meta.workspace_members)
const shipped = closure(rootId)
const external = [...shipped].filter((id) => !workspaceMembers.has(id))

function rustModule(name, role, extra) {
  const p = pkg(name)
  const deps = closure(p.id)
  const resolved = nodes.get(p.id)
  return {
    name,
    ecosystem: 'rust',
    version: p.version,
    license: p.license,
    licenseFile: p.license_file ?? null,
    repository: p.repository,
    enabledFeatures: resolved?.features ?? [],
    transitiveNormalDependencies: deps.size,
    transitiveDependencyNames: [...deps].map((id) => byId.get(id).name).sort(),
    role,
    ...extra,
  }
}

// ---- Rust modules the workbench depends on --------------------------------------------------
const rust = [
  rustModule(
    'ratzilla',
    'Browser backend: draws the Ratatui buffer into the DOM / canvas.',
    {
      browserNative:
        'browser only by design (web-sys). Only the root crate depends on it (terminal/Cargo.toml); ' +
        'no crates/* manifest lists it, so panel logic is tested natively through Model/update ' +
        '(terminal/tests/ide_keyboard.rs).',
      ownerSync:
        'none: it paints cells and reports key events. It holds no document.',
    },
  ),
  rustModule('ratatui', 'Cell buffer and widgets every panel draws into.', {
    browserNative:
      'default-features = false in every crate; builds for wasm32 (the release build in this ' +
      'container finished) and for the native test target.',
    ownerSync: 'none: a drawing library.',
  }),
  rustModule(
    'tui-markdown',
    "Renders Markdown to Ratatui text for the editor's inline view and answers.",
    {
      browserNative:
        'default-features = false; part of the wasm32 release build.',
      ownerSync:
        'none: it renders text it is handed. The Markdown panel is bound to the same document ' +
        'through the editor crate, not through this library.',
    },
  ),
  rustModule('pulldown-cmark', 'Markdown parser under workbench-markdown.', {
    browserNative:
      'default-features = false; part of the wasm32 release build.',
    ownerSync:
      "none: it parses a string. Revision coherence is workbench-markdown-panel's job.",
  }),
  rustModule('ropey', 'Rope text storage under the editor and IDE panels.', {
    browserNative:
      'default-features = false, cr_lines; part of the wasm32 release build.',
    ownerSync:
      'the rope is a local projection held by workbench-text; changes leave it as owner-format ' +
      'edits, and the owner (src/lib/workbench/documents) stays the authority.',
  }),
  rustModule('operational-transform', 'Edit rebasing in workbench-text.', {
    browserNative: 'part of the wasm32 release build.',
    ownerSync:
      'the model behind every text change in workbench-text: OperationSeq in Unicode scalars, which ' +
      "workbench-text/src/change.rs states is the same model as the owner's ot-text-unicode wire " +
      'format. Changes go to the owner as TextChange or ScalarChange; the owner decides acceptance.',
  }),
  rustModule('keybinds', 'Key chord parsing and matching.', {
    browserNative: 'part of the wasm32 release build.',
    ownerSync: 'none.',
  }),
  rustModule('ansi-to-tui', 'Run output colour in workbench-ide.', {
    browserNative:
      'default-features = false (no simd); part of the wasm32 release build.',
    ownerSync: 'none: a parser for run output text.',
  }),
]

// ---- Rust modules the spec evaluates and the repo does not use ------------------------------
const candidates = []
function candidate(name, version, notes) {
  const dir = run(
    'sh',
    ['-c', `ls -d "$HOME"/.cargo/registry/src/*/${name}-${version}`],
    root,
  ).trim()
  const toml = readFileSync(path.join(dir, 'Cargo.toml'), 'utf8')
  const section = (n) => {
    const m = toml.match(
      new RegExp(`\\[dependencies\\.${n}\\]([\\s\\S]*?)(?=\\n\\[|$)`),
    )
    return m
      ? { present: true, optional: /optional = true/.test(m[1]) }
      : { present: false }
  }
  const license = /^license = "(.*)"$/m.exec(toml)?.[1] ?? null
  const licenseFile = existsSync(path.join(dir, 'LICENSE'))
    ? readFileSync(path.join(dir, 'LICENSE'), 'utf8').split('\n')[0].trim() ||
      null
    : null
  const grammars = (toml.match(/^\[dependencies\.tree-sitter-/gm) ?? []).length
  candidates.push({
    name,
    ecosystem: 'rust',
    version,
    adopted: false,
    inCargoLock: readFileSync(
      path.join(terminal, 'Cargo.lock'),
      'utf8',
    ).includes(`name = "${name}"`),
    license,
    licenseFileFirstLine: licenseFile,
    arboard: section('arboard'),
    treeSitterGrammarDependencies: grammars,
    ...notes,
  })
}
// `cargo info` downloads the crate into the registry cache; the commands are recorded.
run('cargo', ['info', 'ratatui-code-editor@0.0.6'], terminal)
run('cargo', ['info', 'ratatui-markdown@0.3.7'], terminal)
candidate('ratatui-code-editor', '0.0.6', {
  browserNative:
    'NOT shown to build for the browser. `cargo check --target wasm32-unknown-unknown` on a ' +
    'scratch crate depending on it (default-features = false) failed in this container while ' +
    'compiling tree-sitter-typescript: clang could not find stdlib.h for wasm32. That is a ' +
    'missing wasm C sysroot here and is not proof the crate cannot build elsewhere. arboard ' +
    '(clipboard) is a non-optional dependency, which is the seam the spec says to replace.',
  ownerSync:
    'none provided: it owns a ropey buffer and its own undo. It would need an adapter that sends ' +
    'edits to the documents owner and applies owner revisions, which does not exist.',
  decision: 'not adopted; workbench-editor stays the editor (spec section 11).',
})
candidate('ratatui-markdown', '0.3.7', {
  browserNative: 'not built here; no wasm check was run.',
  ownerSync:
    'none provided: a renderer; same-document revision coherence would be ours to build.',
  decision:
    'not adopted. License is LicenseRef-sysl-1.0 (Synthetic Source License), whose obligations ' +
    'the spec lists as an open decision; this repo uses pulldown-cmark and tui-markdown instead.',
})

// ---- JavaScript: the web editors that predate the IDE ---------------------------------------
const rootPkg = JSON.parse(
  readFileSync(path.join(root, 'package.json'), 'utf8'),
)
const nm = path.join(root, 'node_modules')
function readPkg(dir) {
  return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
}
function resolveDep(fromDir, name) {
  let dir = fromDir
  for (;;) {
    const candidateDir = path.join(dir, 'node_modules', name)
    if (existsSync(path.join(candidateDir, 'package.json')))
      return realpathSync(candidateDir)
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}
function npmClosure(name) {
  const start = resolveDep(root, name)
  if (!start) return null
  const seen = new Map()
  const stack = [start]
  while (stack.length) {
    const dir = stack.pop()
    if (seen.has(dir)) continue
    const p = readPkg(dir)
    seen.set(dir, `${p.name}@${p.version}`)
    for (const dep of Object.keys(p.dependencies ?? {})) {
      const found = resolveDep(dir, dep)
      if (found) stack.push(found)
    }
  }
  return { start, count: seen.size - 1 }
}
const npmNames = [
  'codemirror',
  '@codemirror/state',
  '@codemirror/view',
  '@uiw/react-codemirror',
  '@milkdown/crepe',
  '@milkdown/kit',
]
const npm = npmNames.map((name) => {
  const c = npmClosure(name)
  if (!c) return { name, ecosystem: 'npm', installed: false }
  const p = readPkg(c.start)
  return {
    name,
    ecosystem: 'npm',
    declared: rootPkg.dependencies?.[name] ?? null,
    version: p.version,
    license:
      typeof p.license === 'string' ? p.license : (p.license?.type ?? null),
    transitiveDependencies: c.count,
  }
})
const bunLsLines = run('bun', ['pm', 'ls', '--all'], root).split('\n').length
const docsPort = readFileSync(
  path.join(root, 'src/lib/workbench/documents/port.ts'),
  'utf8',
).length
let handlerImportsDocumentsPort = 'no'
try {
  // grep exits 1 when nothing matches.
  if (
    run(
      'grep',
      ['-rln', 'lib/workbench/documents', 'src/components/handlers'],
      root,
    ).trim()
  ) {
    handlerImportsDocumentsPort = 'yes'
  }
} catch {
  handlerImportsDocumentsPort = 'no'
}

const out = {
  case: 'IDE-033',
  generated: new Date().toISOString(),
  implementationRevision: run('git', ['rev-parse', 'HEAD'], root).trim(),
  commands,
  target: TARGET,
  note:
    'Counts are normal (non-dev, non-build) dependencies resolved for the wasm32 target from the ' +
    'lockfile, via cargo metadata --offline. A native-target metadata call was not possible offline ' +
    'in this container (it needs r-efi, which was not cached).',
  workbenchRust: {
    shippedExternalCrates: external.length,
    modules: rust,
  },
  evaluatedNotAdopted: candidates,
  vendoredNotices: [
    {
      path: 'terminal/crates/workbench-changes/LICENSE-ELY',
      firstLines: readFileSync(
        path.join(terminal, 'crates/workbench-changes/LICENSE-ELY'),
        'utf8',
      )
        .split('\n')
        .slice(0, 3)
        .join(' ')
        .trim(),
    },
    {
      path: 'terminal/crates/workbench-markdown/LICENSE-ELY',
      firstLines: readFileSync(
        path.join(terminal, 'crates/workbench-markdown/LICENSE-ELY'),
        'utf8',
      )
        .split('\n')
        .slice(0, 3)
        .join(' ')
        .trim(),
    },
    {
      path: 'terminal/crates/workbench-layout/LICENSE-HERDR',
      firstLines: readFileSync(
        path.join(terminal, 'crates/workbench-layout/LICENSE-HERDR'),
        'utf8',
      )
        .split('\n')
        .slice(0, 3)
        .join(' ')
        .trim(),
    },
  ],
  webEditors: {
    note:
      "CodeMirror and Milkdown serve the page's own code and Markdown handlers and block editors " +
      '(src/components/handlers, src/components/blocks, src/components/program). The workbench ' +
      'IDE editor is the native workbench-editor crate, not these.',
    handlersImportDocumentsPort: handlerImportsDocumentsPort,
    documentsPortSourceBytes: docsPort,
    bunPmLsAllLines: bunLsLines,
    modules: npm,
    ownerSync:
      'no file under src/components/handlers imports src/lib/workbench/documents (grep result ' +
      'recorded above as handlersImportDocumentsPort), so these editors are not wired to the ' +
      'workbench documents owner by that route.',
  },
}

writeFileSync(
  path.join(outDir, 'ide-third-party-modules.json'),
  `${JSON.stringify(out, null, 2)}\n`,
)

const md = []
md.push('# IDE-033 third-party editor and Markdown modules')
md.push('')
md.push(
  `Generated by \`node scripts/ide-third-party-modules.mjs\` at revision \`${out.implementationRevision.slice(0, 12)}\`. ` +
    'Full data, the dependency names and every command: `ide-third-party-modules.json`.',
)
md.push('')
md.push(
  `## Rust modules in the workbench (wasm32 graph, ${external.length} external crates shipped)`,
)
md.push('')
md.push(
  '| Module | Version | License | Transitive normal deps | Browser / native | Owner sync |',
)
md.push('| --- | --- | --- | --- | --- | --- |')
for (const m of rust) {
  md.push(
    `| ${m.name} | ${m.version} | ${m.license} | ${m.transitiveNormalDependencies} | ${m.browserNative} | ${m.ownerSync} |`,
  )
}
md.push('')
md.push('## Evaluated by the spec, not adopted')
md.push('')
md.push(
  '| Module | Version | License | In Cargo.lock | Browser / native | Owner sync | Decision |',
)
md.push('| --- | --- | --- | --- | --- | --- | --- |')
for (const c of candidates) {
  md.push(
    `| ${c.name} | ${c.version} | ${c.license} | ${c.inCargoLock} | ${c.browserNative} | ${c.ownerSync} | ${c.decision} |`,
  )
}
md.push('')
md.push('## Notices vendored in the tree')
md.push('')
for (const v of out.vendoredNotices) md.push(`- \`${v.path}\`: ${v.firstLines}`)
md.push('')
md.push('## Web editors (not the IDE editor)')
md.push('')
md.push(out.webEditors.note)
md.push('')
md.push('| Package | Version | License | Transitive deps |')
md.push('| --- | --- | --- | --- |')
for (const n of npm) {
  md.push(
    `| ${n.name} | ${n.version} | ${n.license} | ${n.transitiveDependencies} |`,
  )
}
md.push('')
md.push(out.webEditors.ownerSync)
md.push('')
md.push('## Commands run')
md.push('')
for (const c of commands) md.push(`- \`${c}\``)
md.push(
  '- `cargo check --target wasm32-unknown-unknown` in a scratch crate depending on `ratatui-code-editor =0.0.6` (default-features = false): failed at tree-sitter-typescript, clang: `stdlib.h` not found.',
)
md.push('')
writeFileSync(path.join(outDir, 'ide-third-party-modules.md'), md.join('\n'))
console.log(
  `wrote ide-third-party-modules.json and .md (${external.length} external crates)`,
)
