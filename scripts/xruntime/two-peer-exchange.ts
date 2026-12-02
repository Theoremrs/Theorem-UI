// SOURCING: two real processes over one document — this runtime writing through
// loro-crdt, and `theorem-doc-session`'s `xruntime_peer` example writing through
// Rust loro — exchanging the updates each one exported (DE2 TR-L03).
//
//   THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/two-peer-exchange.ts \
//     --theorem <Theorem checkout>
//
// Both peers start from the same base snapshot (the one the Rust corpus holds),
// edit the same block on overlapping ranges and a block each owns alone, and
// then import each other's update. The JavaScript half is this script; the Rust
// half runs as its own process, so neither runtime is emulated.
//
// The transcript it leaves behind is what both runtimes' tests replay: the base,
// both updates, and the states each side recorded. Re-writing it is gated for
// the same reason the corpora are.
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import { capturedRegistration, textStyle } from '@theorem/document-engine'
import { normalizedState } from './normalize'

const FIXTURES = 'docs/plans/document-engine-v2/fixtures/xruntime-1.19.1'
/** Absolute: the Rust peer runs in the other checkout's working directory. */
const DIR = path.resolve(`${FIXTURES}/exchange`)
const EXCHANGE_SCHEMA = 'theorem-document-engine/xruntime-exchange/v1'
const STATE_SCHEMA = 'theorem-document-engine/xruntime-corpus-state/v1'
/** The peer id this runtime writes under in the exchange. */
const PEER = 3

/** The JavaScript peer's concurrent edits: same block, and one of its own. */
function jsGestures(doc: LoroDoc): void {
  const tree = doc.getTree('blocks')
  const find = (fixture: string): TreeID => {
    const found = tree
      .nodes()
      .map((node) => node.id)
      .find((id) => doc.getMap(`attrs:${id}`).get('fixture') === fixture)
    if (!found) throw new Error(`no block carries fixture=${fixture}`)
    return found
  }

  // The block both peers edit, on overlapping ranges: the Rust peer bolds and
  // italicises it, this one italicises the same characters and drops a bold run.
  const shared = find('b02')
  const text = doc.getText(`text:${shared}`)
  text.mark({ start: 0, end: 4 }, 'italic', true)
  text.unmark({ start: 0, end: 3 }, 'bold')
  text.insert(2, '一')

  // A block only this peer edits.
  const edited = find('b03')
  const own = doc.getText(`text:${edited}`)
  own.insert(0, 'JS ')
  own.mark({ start: 0, end: 2 }, 'bold', true)
  doc.getMap(`attrs:${edited}`).set('role', 'js-side')

  // A block that did not exist when the other peer started.
  const created = tree.createNode()
  doc.getMap(`attrs:${created.id}`).set('kind', 'paragraph')
  doc.getMap(`attrs:${created.id}`).set('fixture', 'b09')
  doc.getText(`text:${created.id}`).insert(0, 'Created by the JavaScript peer.')
}

const digest = (bytes: Uint8Array): string => {
  const hash = new Bun.CryptoHasher('sha256')
  hash.update(bytes)
  return hash.digest('hex')
}

const argument = (name: string): string | undefined => {
  const index = process.argv.indexOf(name)
  return index === -1 ? undefined : process.argv[index + 1]
}

async function main() {
  const mode = process.env.THEOREM_CAPTURE_XRUNTIME
  if (mode !== '1' && mode !== 'overwrite') {
    console.error(
      'refusing to run: set THEOREM_CAPTURE_XRUNTIME=1 (or =overwrite) to write the transcript',
    )
    process.exit(74)
  }
  const theorem = argument('--theorem')
  if (!theorem) {
    console.error('usage: --theorem <Theorem checkout>')
    process.exit(64)
  }
  const existing = await readdir(DIR).catch(() => [])
  if (existing.length > 0 && mode !== 'overwrite') {
    console.error(
      `refusing to overwrite ${DIR}: it is a pinned transcript. Set THEOREM_CAPTURE_XRUNTIME=overwrite only with a recorded reason.`,
    )
    process.exit(73)
  }
  await mkdir(DIR, { recursive: true })
  await cp(
    path.join(FIXTURES, 'rust/base.snapshot.loro'),
    path.join(DIR, 'base.snapshot.loro'),
  )
  const baseBytes = await readFile(path.join(DIR, 'base.snapshot.loro'))

  const peer = (command: string) => {
    const output = execFileSync(
      'cargo',
      [
        'run',
        '--release',
        '--locked',
        '--quiet',
        '-p',
        'theorem-doc-session',
        '--example',
        'xruntime_peer',
        '--manifest-path',
        'rustyredcore_THG/Cargo.toml',
        '--',
        DIR,
        command,
      ],
      {
        cwd: theorem,
        encoding: 'utf8',
        stdio: ['ignore', 'inherit', 'inherit'],
      },
    )
    return output
  }

  // The Rust half runs first and leaves its update and its own recorded view.
  peer('rust-side')
  const rustUpdate = await readFile(path.join(DIR, 'rust-updates.bin'))
  const rustState = JSON.parse(
    await readFile(path.join(DIR, 'rust-state.json'), 'utf8'),
  ) as unknown

  // This runtime starts from the same bytes and edits concurrently.
  const doc = LoroDoc.fromSnapshot(new Uint8Array(baseBytes))
  doc.setPeerId(PEER)
  doc.configTextStyle(textStyle(capturedRegistration()))
  const base = doc.oplogVersion()
  jsGestures(doc)
  doc.commit()
  const jsUpdate = doc.export({ mode: 'update', from: base })
  await writeFile(path.join(DIR, 'js-updates.bin'), jsUpdate)
  const jsState = normalizedState(
    LoroDoc.fromSnapshot(doc.export({ mode: 'snapshot' })),
  )

  // This runtime's reading of the Rust update alone must be the Rust peer's own
  // recorded view: an update that loses an operation would show up here.
  const fromRust = LoroDoc.fromSnapshot(new Uint8Array(baseBytes))
  fromRust.configTextStyle(textStyle(capturedRegistration()))
  fromRust.import(rustUpdate)
  const rustAsSeenByJs = normalizedState(
    LoroDoc.fromSnapshot(fromRust.export({ mode: 'snapshot' })),
  )
  assertSame(
    rustAsSeenByJs,
    rustState,
    'the Rust update alone reads differently in JavaScript',
  )

  // Converge here, then let the Rust peer converge on the same bytes.
  doc.import(rustUpdate)
  doc.commit()
  const merged = doc.export({ mode: 'snapshot' })
  await writeFile(path.join(DIR, 'js-merged.snapshot.loro'), merged)
  const jsMerged = normalizedState(LoroDoc.fromSnapshot(merged))

  peer('converge')
  const rustMerged = JSON.parse(
    await readFile(path.join(DIR, 'rust-merged-state.json'), 'utf8'),
  ) as unknown
  assertSame(
    jsMerged,
    rustMerged,
    'the two runtimes did not converge on the same document',
  )

  const state = {
    schema: STATE_SCHEMA,
    rust: rustState,
    javascript: jsState,
    merged: jsMerged,
  }
  const stateBytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`)
  await writeFile(path.join(DIR, 'expected-state.json'), stateBytes)

  const manifest = {
    schema: EXCHANGE_SCHEMA,
    rustLoroVersion: '1.19.1',
    javascriptLoroCrdt: '1.19.1',
    capturedBy:
      'THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/two-peer-exchange.ts --theorem <Theorem checkout>',
    base: {
      file: 'base.snapshot.loro',
      sha256: digest(new Uint8Array(baseBytes)),
      description:
        'The base snapshot the Rust corpus captured; both peers start from these bytes.',
    },
    rustUpdate: {
      file: 'rust-updates.bin',
      sha256: digest(rustUpdate),
      description:
        "The Rust peer's update: bold and italic on the shared block, an attribute and a reparent, and a parked block.",
    },
    javascriptUpdate: {
      file: 'js-updates.bin',
      sha256: digest(jsUpdate),
      description:
        "The JavaScript peer's concurrent update: overlapping italic and an unmark on the same block, its own block's edit and attribute, and a block it created.",
    },
    state: {
      file: 'expected-state.json',
      sha256: digest(stateBytes),
      description:
        "Each peer's own view after its own edit, and the converged state both runtimes must reach from the base plus both updates.",
    },
  }
  await writeFile(
    path.join(DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )
  // The transcript is the four files above; the peer artefacts they were read
  // from are intermediates.
  for (const intermediate of [
    'rust-state.json',
    'rust-merged-state.json',
    'rust-snapshot.loro',
    'rust-merged.snapshot.loro',
    'js-merged.snapshot.loro',
  ])
    await rm(path.join(DIR, intermediate), { force: true })

  console.log(
    `exchange converged across processes: ${jsMerged.blocks.length} blocks, frontiers ${JSON.stringify(jsMerged.frontiers)}`,
  )
}

/**
 * JSON with object keys sorted, so two runtimes agreeing on a state do not look
 * different only because one of them wrote its map keys in another order.
 */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left.localeCompare(right),
          ),
        )
      : item,
  )
}

/** Fail with the first differing path, so a mismatch is readable. */
function assertSame(left: unknown, right: unknown, message: string): void {
  const a = stable(left)
  const b = stable(right)
  if (a === b) return
  let index = 0
  while (index < a.length && index < b.length && a[index] === b[index])
    index += 1
  const from = Math.max(0, index - 120)
  console.error(
    `${message}\n  at offset ${index}\n  js:   ${a.slice(from, index + 120)}\n  rust: ${b.slice(from, index + 120)}`,
  )
  process.exit(1)
}

await main()
