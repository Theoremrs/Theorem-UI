// What the capability records tell an agent about TypeScript Apps, held to the
// checker an App is saved through. The libraries' declarations come from the
// public CDN, so this is opt-in, as app-dependencies.live.test.ts is:
// THEOREM_TEST_REMOTE_DEPS=1 bun test src/lib/artifacts/capabilities/records.live.test.ts
import { describe, expect, test } from 'bun:test'
import { tsc } from '@tsrs/wasm'
import { checkLibraryFromDisk } from '../../../../test/blocks/check-library'
import { typescriptApp } from '../../../../test/blocks/typescript-app'
import { checkAppSources } from '@/lib/blocks/app-check'
import { appDependencies } from '@/lib/blocks/app-dependencies'
import { dependencyDeclarations } from '@/lib/blocks/app-dependency-types'
import { appSourcesOf } from '@/lib/blocks/app-source'
import { INTERFACE_RECORDS } from './records'

/** The import name of each library offered to a TypeScript App. */
const offered = INTERFACE_RECORDS.flatMap((record) =>
  record.kind === 'library' && record.formats.includes('format:html-app')
    ? [record.import]
    : [],
)
const bodies = INTERFACE_RECORDS.flatMap(
  (record) => record.sections?.map((section) => section.body) ?? [],
)
/** Modules a record tells an App to import directly, beside its library. */
const direct = [
  ...new Set(
    bodies.flatMap((body) =>
      [...body.matchAll(/`(scenerystack\/[a-z]+)`/g)].map((match) => match[1]!),
    ),
  ),
]
/** Whole Apps written out in a record, which an agent copies from. */
const examples = bodies.flatMap((body) =>
  [...body.matchAll(/```html\n([\s\S]*?)\n```/g)].map((match) => match[1]!),
)

async function problemsOf(html: string) {
  const sources = appSourcesOf(html)!
  const declarations = await dependencyDeclarations(
    sources,
    appDependencies(sources),
  )
  const result = await checkAppSources(
    sources,
    tsc,
    checkLibraryFromDisk(),
    {},
    declarations,
  )
  return [...declarations.problems, ...result.problems]
}

/** An App that imports a module and refuses it typed as `any`. */
const importing = (specifier: string, alongside = '') =>
  typescriptApp({
    'main.tsx': `${alongside}import * as library from '${specifier}'
type Untyped<T> = 0 extends 1 & T ? true : false
const untyped: Untyped<typeof library> = false
console.log(untyped, library)
`,
  })

const remote = process.env.THEOREM_TEST_REMOTE_DEPS === '1'

describe.skipIf(!remote)('what the records offer a TypeScript App', () => {
  test('there are libraries, direct modules and an example to check', () => {
    expect(offered.length).toBeGreaterThan(5)
    expect(direct).toContain('scenerystack/dot')
    expect(examples.length).toBeGreaterThan(0)
  })

  test.each(offered)(
    '%s type-checks',
    async (specifier) => {
      expect(await problemsOf(importing(specifier))).toEqual([])
    },
    180_000,
  )

  test.each(direct)(
    '%s type-checks beside @theorem/scenery',
    async (specifier) => {
      expect(
        await problemsOf(importing(specifier, "import '@theorem/scenery'\n")),
      ).toEqual([])
    },
    180_000,
  )

  test.each(examples.map((html, index) => [index + 1, html] as const))(
    'example %d type-checks',
    async (_, html) => {
      expect(await problemsOf(html)).toEqual([])
    },
    180_000,
  )
})
