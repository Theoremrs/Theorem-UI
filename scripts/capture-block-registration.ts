// SOURCING: `theorem-block-registry`'s `BlockRegistry::registration()` -- the
// registry owner's own projection, which the native route
// (`GET /api/documents/v2/blocks`) serves inside a `DocumentBlocks` envelope.
//
// Refreshes `src/lib/pages/registry/blocks-registration.json`, the offline capture the
// composer and the component tests configure marks from. Run it after the
// roster changes:
//
//   bun scripts/capture-block-registration.ts --theorem <Theorem checkout>
//
// The run is a real build of the real crate in a scratch crate that depends on it
// by path, so the bytes are the owner's output rather than a transcription. The
// Theorem checkout is read, never written: the scratch crate and its target
// directory live in a temporary directory, and CARGO_TARGET_DIR is honoured when
// the caller has a pooled slot.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DOCUMENT_SCHEMA } from '../src/lib/pages/registry/registry.ts'
import type { BlockRegistration } from '../src/lib/pages/registry/registry.ts'

const FIXTURE = path.resolve(
  import.meta.dir,
  '../src/lib/pages/registry/blocks-registration.json',
)

/** The `--theorem` checkout to read the roster from. */
function theoremCheckout(): string {
  const index = process.argv.indexOf('--theorem')
  const value = index < 0 ? undefined : process.argv[index + 1]
  if (value === undefined)
    throw new Error(
      'usage: bun scripts/capture-block-registration.ts --theorem <Theorem checkout>',
    )
  return path.resolve(value)
}

/** One scratch crate that prints the registry's registration as JSON. */
const DUMPER = `use theorem_block_registry::{initial_block_specs, BlockRegistry};

fn main() {
    let registry = BlockRegistry::build(initial_block_specs()).expect("the canonical roster builds");
    println!("{}", serde_json::to_string(&registry.registration()).expect("registration serializes"));
}
`

/** The roster, as the registry owner projects it. */
async function registrationFromRust(
  checkout: string,
): Promise<BlockRegistration> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'theorem-registration-'))
  try {
    const crate = path.join(checkout, 'packaging/theorem-block-registry')
    await mkdir(path.join(scratch, 'src'), { recursive: true })
    await writeFile(
      path.join(scratch, 'Cargo.toml'),
      [
        '[package]',
        'name = "registration-dump"',
        'version = "0.0.0"',
        'edition = "2021"',
        '',
        '[dependencies]',
        `theorem-block-registry = { path = ${JSON.stringify(crate)} }`,
        'serde_json = "1"',
        '',
      ].join('\n'),
    )
    await writeFile(path.join(scratch, 'src/main.rs'), DUMPER)
    const out = execFileSync(
      'cargo',
      ['run', '--quiet', '--manifest-path', path.join(scratch, 'Cargo.toml')],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    )
    return JSON.parse(out) as BlockRegistration
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * The wire record the route serves: the registration inside its envelope.
 *
 * `schema` and `origin` are the route's two constants, not roster data -- the
 * route wraps the same registration every build and labels where it came from.
 */
function asServed(registration: BlockRegistration): BlockRegistration {
  return {
    ...registration,
    schema: DOCUMENT_SCHEMA,
    origin: 'source',
  }
}

async function main(): Promise<void> {
  const checkout = theoremCheckout()
  const registration = asServed(await registrationFromRust(checkout))
  await writeFile(FIXTURE, `${JSON.stringify(registration, null, 2)}\n`)
  console.log(
    `captured ${registration.blocks.length} kinds, ${registration.toolbox.length} toolbox rows from ${checkout}`,
  )
}

await main()
