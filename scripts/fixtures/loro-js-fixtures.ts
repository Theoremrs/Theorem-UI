// SOURCING: the real consumer paths that write and read Theorem's Loro
// documents — lib/theorem/note-canonical (a note's canonical snapshot),
// lib/blocks/state's StateReplica and lib/state-document (the workspace state
// document the local server keeps) — plus the canonical block schema
// (lib/documents/text-style over theorem-doc-session's layout) for the
// incremental update sequence, which no UI code writes yet.
//
// Captures the documents one pinned loro-crdt writes, so the upgraded runtime can
// be shown to open them (DE2 TR-L02). The output directory is named after the
// installed version, so a later version's capture lands beside this one instead
// of replacing it:
//
//   bun scripts/fixtures/loro-js-fixtures.ts [--theorem <Theorem checkout>] [--out <dir>]
//
// --theorem copies theorem-doc-session's committed fixtures
// (fixtures/document.{loro,editorjs.json,md}) so the JS-side compatibility test
// also loads a canonical snapshot Rust wrote, not only ones JS wrote.
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import { canonicalOutline } from '../../src/lib/documents/canonical-outline'
import { canonicalTextStyle } from '../../src/lib/documents/text-style'
import { StateReplica } from '../../src/lib/blocks/state'
import type { StateTransport } from '../../src/lib/blocks/state'
import {
  closeStateDocument,
  stateDocument,
} from '../../src/server/desktop/blocks/state-document'
import { encodeNote, reviseNote } from '../../src/lib/theorem/note-canonical'

const ROOT = 'docs/plans/document-engine-v2/fixtures'

/** Where theorem-doc-session's committed fixtures live in the paired repository. */
const RUST_FIXTURES = 'rustyredcore_THG/crates/theorem-doc-session/fixtures'

/** A note whose Markdown carries what a person actually types. */
const NOTE = [
  '# Field notes — 東京 🙂',
  '',
  'A paragraph with **bold**, *italic*, `code`, a [link](https://theoremharness.com)',
  'and an emoji 🚀 beside CJK 数据 and Greek γειά.',
  '',
  '- a bullet ✓',
  '- another',
  '',
  '> quoted',
  '',
  '```rust',
  'fn main() {}',
  '```',
  '',
].join('\n')

const NOTE_REVISED = NOTE.replace('another', 'another line, edited')

/** The workspace collections a page's StateReplica holds. */
const COLLECTIONS: ReadonlyArray<{
  name: string
  entries: ReadonlyArray<readonly [string, unknown]>
}> = [
  {
    name: 'habits',
    entries: [
      ['2026-10-21', { read: true, minutes: 12 }],
      ['2026-10-22', { read: false, minutes: 0 }],
    ],
  },
  {
    name: 'notes.layout',
    entries: [['columns', [240, 480, 320]]],
  },
  { name: 'settings', entries: [['theme', 'sunset-dock']] },
]

/**
 * The block sequence's starting document: the canonical layout
 * theorem-doc-session writes, with the rich text a person can already have.
 */
function baseBlocks(): { doc: LoroDoc; root: TreeID; blocks: TreeID[] } {
  const doc = new LoroDoc()
  doc.setPeerId(1)
  doc.configTextStyle(canonicalTextStyle())
  const tree = doc.getTree('blocks')
  tree.enableFractionalIndex(0)
  const root = tree.createNode()
  const paragraph = root.createNode()
  doc.getMap(`attrs:${paragraph.id}`).set('kind', 'paragraph')
  const paragraphText = doc.getText(`text:${paragraph.id}`)
  paragraphText.insert(0, 'The registry is the only authority — 東京 café 🙂.')
  // A valued mark is a string (a link's href), a toggle is `true`: the two
  // shapes theorem-doc-session's MarkValue writes to Loro.
  paragraphText.mark({ start: 0, end: 3 }, 'link', 'https://theoremharness.com')
  paragraphText.mark({ start: 4, end: 12 }, 'bold', true)
  paragraphText.mark({ start: 20, end: 24 }, 'italic', true)
  const heading = root.createNode()
  doc.getMap(`attrs:${heading.id}`).set('kind', 'heading')
  doc.getMap(`attrs:${heading.id}`).set('level', 1)
  doc.getText(`text:${heading.id}`).insert(0, 'Block tools')
  const checklist = root.createNode()
  doc.getMap(`attrs:${checklist.id}`).set('kind', 'checklist')
  doc.getMap(`attrs:${checklist.id}`).set('checked', [true, false])
  doc.getText(`text:${checklist.id}`).insert(0, 'done\nopen')
  const code = root.createNode()
  doc.getMap(`attrs:${code.id}`).set('kind', 'code')
  doc.getMap(`attrs:${code.id}`).set('language', 'rust')
  doc.getText(`text:${code.id}`).insert(0, 'fn main() {}')
  doc.commit()
  return {
    doc,
    root: root.id,
    blocks: [paragraph.id, heading.id, checklist.id, code.id],
  }
}

/** sha256 of a file's bytes, as the manifest records it. */
async function sha256(file: string): Promise<string> {
  const hash = new Bun.CryptoHasher('sha256')
  hash.update(await readFile(file))
  return hash.digest('hex')
}

function argument(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : undefined
}

/** Every file written, with what it is and its digest. */
type Entry = { path: string; description: string }

async function main(): Promise<void> {
  const version = (
    (await Bun.file(
      new URL('../../node_modules/loro-crdt/package.json', import.meta.url),
    ).json()) as { version: string }
  ).version
  const out = argument('out') ?? `${ROOT}/js-${version}`
  const entries: Entry[] = []
  const save = async (
    relative: string,
    bytes: Uint8Array | string,
    description: string,
  ) => {
    const file = path.join(out, relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, bytes)
    entries.push({ path: relative, description })
  }

  // 1. A note's canonical snapshot, as the app creates and revises one.
  const note = encodeNote(NOTE)
  await save(
    'note-canonical/note.snapshot.loro',
    note,
    'lib/theorem/note-canonical encodeNote(): one paragraph block holding the note Markdown (Unicode, emoji, CJK, Markdown marks).',
  )
  await save(
    'note-canonical/note.revised.snapshot.loro',
    reviseNote(note, NOTE_REVISED),
    'reviseNote() over the same note: a second canonical revision that keeps the first revision as history.',
  )
  await save(
    'note-canonical/expected.json',
    `${JSON.stringify({ note: NOTE, revised: NOTE_REVISED }, null, 2)}\n`,
    'The Markdown the two note snapshots must still read as.',
  )

  // 2. The workspace state document, through the page's replica and the local
  //    server's file.
  const pushed: Uint8Array[] = []
  const transport: StateTransport = {
    load: async () => null,
    push: async (update) => {
      pushed.push(update.slice())
    },
    subscribe: () => () => {},
  }
  const replica = new StateReplica(transport)
  await replica.ready
  for (const collection of COLLECTIONS)
    for (const [key, value] of collection.entries)
      replica.set(collection.name, key, value)
  await Bun.sleep(1)
  if (!pushed.length) throw new Error('the replica pushed no update')
  // One POST per local change, as the transport sends them.
  for (const [index, update] of pushed.entries())
    await save(
      `workspace-state/updates/${String(index + 1).padStart(2, '0')}.bin`,
      update,
      `Local change ${index + 1} of ${pushed.length}: the update StateReplica pushes to POST /desktop/workspace/:id/state (lib/blocks/state.ts).`,
    )
  const dir = await mkdtemp(path.join(tmpdir(), 'theorem-loro-fixture-'))
  let stored: Uint8Array
  try {
    const document = await stateDocument('ws_fixture', dir)
    for (const update of pushed) document.apply(update)
    stored = document.snapshot()
    await closeStateDocument('ws_fixture')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  await save(
    'workspace-state/state.snapshot.loro',
    stored,
    'StateDocument.snapshot() after applying those updates: the bytes of <dataDir>/state.loro (src/server/desktop/blocks/state-document.ts).',
  )
  await save(
    'workspace-state/expected.json',
    `${JSON.stringify(
      Object.fromEntries(
        COLLECTIONS.map((collection) => [
          collection.name,
          Object.fromEntries(collection.entries),
        ]),
      ),
      null,
      2,
    )}\n`,
    'The collections both workspace-state captures must still read as.',
  )

  // 3. An incremental update sequence: text edits, marks, an attribute change,
  //    a move and an unmark, each exported as the update sync sends.
  const { doc, root, blocks } = baseBlocks()
  const [paragraph, heading, checklist, code] = blocks as [
    TreeID,
    TreeID,
    TreeID,
    TreeID,
  ]
  await save(
    'block-sequence/base.snapshot.loro',
    doc.export({ mode: 'snapshot' }),
    'The canonical starting document: a blocks tree with paragraph, heading, checklist and code blocks, one paragraph carrying Peritext marks.',
  )
  const steps: Array<{ name: string; apply: () => void }> = [
    {
      name: '01-text-insert',
      apply: () => {
        doc.getText(`text:${paragraph}`).insert(0, 'Edit: ')
      },
    },
    {
      name: '02-mark',
      apply: () => {
        doc
          .getText(`text:${paragraph}`)
          .mark({ start: 0, end: 4 }, 'highlight', true)
      },
    },
    {
      name: '03-attribute',
      apply: () => {
        doc.getMap(`attrs:${checklist}`).set('checked', [true, true])
        doc.getMap(`attrs:${heading}`).set('level', 2)
      },
    },
    {
      name: '04-move',
      apply: () => {
        doc.getTree('blocks').move(code, root, 0)
      },
    },
    {
      name: '05-text-delete',
      apply: () => {
        // Inside "authority": a delete that leaves every marked run intact.
        doc.getText(`text:${paragraph}`).delete(35, 4)
      },
    },
    {
      name: '06-unmark',
      apply: () => {
        // Half of the bold run: the other half must still read as bold.
        doc.getText(`text:${paragraph}`).unmark({ start: 10, end: 14 }, 'bold')
      },
    },
  ]
  for (const step of steps) {
    const from = doc.oplogVersion()
    step.apply()
    doc.commit()
    await save(
      `block-sequence/updates/${step.name}.bin`,
      doc.export({ mode: 'update', from }),
      `Incremental update: ${step.name.replace(/^\d+-/, '').replace(/-/g, ' ')}.`,
    )
  }
  await save(
    'block-sequence/final.snapshot.loro',
    doc.export({ mode: 'snapshot' }),
    'The snapshot after all six steps: block identities, order and marks as the upgraded runtime must still read them.',
  )
  await save(
    'block-sequence/expected-outline.json',
    `${JSON.stringify(canonicalOutline(doc), null, 2)}\n`,
    'The semantic outline (id, attributes, text, mark runs in order) both the base plus the updates and the final snapshot must read as.',
  )

  // 4. A canonical snapshot Rust wrote, when the paired repository is at hand.
  const theorem = argument('theorem')
  const rustCommit = (() => {
    if (!theorem) return null
    const result = Bun.spawnSync(['git', '-C', theorem, 'rev-parse', 'HEAD'])
    return result.success ? result.stdout.toString().trim() : null
  })()
  if (theorem) {
    const rust = path.join(theorem, RUST_FIXTURES)
    for (const [file, description] of [
      [
        'document.loro',
        'Byte-identical copy of theorem-doc-session fixtures/document.loro: a canonical snapshot written by Rust loro 1.13.9.',
      ],
      [
        'document.editorjs.json',
        'Byte-identical copy of theorem-doc-session fixtures/document.editorjs.json: the Editor.js projection of that snapshot, the outline it must still read as.',
      ],
      [
        'document.md',
        'Byte-identical copy of theorem-doc-session fixtures/document.md: the Markdown projection of that snapshot.',
      ],
    ] as const)
      await save(
        `rust-doc-session/${file}`,
        await readFile(path.join(rust, file)),
        description,
      )
  }

  const manifest = {
    capturedAt: new Date().toISOString(),
    loroCrdt: version,
    bun: Bun.version,
    platform: `${process.platform} ${process.arch}`,
    command: `bun scripts/fixtures/loro-js-fixtures.ts${theorem ? ' --theorem <Theorem checkout>' : ''}`,
    purpose:
      'Documents one pinned loro-crdt wrote, for the DE2 upgrade to prove it still opens them unchanged (TR-L02). Do not regenerate a capture to make a failing test pass: a failure is the finding.',
    rustFixtures: theorem
      ? { repository: 'Theorem', path: RUST_FIXTURES, commit: rustCommit }
      : null,
    files: await Promise.all(
      entries.map(async (entry) => ({
        path: entry.path,
        bytes: (await readFile(path.join(out, entry.path))).length,
        sha256: await sha256(path.join(out, entry.path)),
        description: entry.description,
      })),
    ),
  }
  await writeFile(
    path.join(out, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )
  console.log(
    `wrote ${entries.length} files and manifest.json for loro-crdt ${version} to ${out}`,
  )
}

await main()
