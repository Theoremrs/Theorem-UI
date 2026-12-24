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
).sort()
const sections = INTERFACE_RECORDS.flatMap(
  (record) =>
    record.sections?.map((section) => ({
      at: `${record.id} ${section.id}`,
      body: section.body,
    })) ?? [],
)
/** Modules a record tells an App to import directly, beside its library. */
const direct = [
  ...new Set(
    sections.flatMap(({ body }) =>
      [...body.matchAll(/[`'](scenerystack\/[a-z-]+)[`']/g)].map(
        (match) => match[1]!,
      ),
    ),
  ),
].sort()
/** App code a record writes out, which an agent copies from. */
const examples = sections.flatMap(({ at, body }) =>
  [...body.matchAll(/```(html|tsx)\n([\s\S]*?)\n```/g)].map((match) => ({
    name: `${at} ${match[1]!}`,
    whole: match[1] === 'html',
    code: match[2]!,
  })),
)
/** What a `tsx` fragment leaves to the App around it. */
const AROUND: Record<string, string> = {
  'library:@theorem/ui stage tsx': `
declare const draw: (canvas: HTMLCanvasElement | null) => void
declare const feed: number
declare const setFeed: (value: number) => void
declare const running: boolean
declare const toggle: () => void
`,
  'library:@theorem/annotate notes tsx': `
declare const legend: import('react').ReactNode
declare const controls: import('react').ReactNode
`,
  'library:@theorem/annotate claims tsx': `
declare const construction: import('@theorem/sdk').Construction
declare const receipt: { at: import('@theorem/runtime').ObservationRef }
declare const subject: Parameters<
  typeof import('@theorem/annotate').stateOf
>[0]
`,
}

// Runs everywhere, so a library or example that drops out is noticed.
test('the records offer exactly these libraries, modules and examples', () => {
  expect(offered).toEqual([
    '@theorem/annotate',
    '@theorem/ascii',
    '@theorem/cables',
    '@theorem/luma',
    '@theorem/phaser',
    '@theorem/playcanvas',
    '@theorem/procedural',
    '@theorem/rapier',
    '@theorem/runtime',
    '@theorem/scenery',
    '@theorem/sdk',
    '@theorem/three',
    '@theorem/ui',
  ])
  expect(direct).toEqual([
    'scenerystack/axon',
    'scenerystack/dot',
    'scenerystack/kite',
    'scenerystack/scenery',
    'scenerystack/sun',
    'scenerystack/tambo',
    'scenerystack/tandem',
  ])
  expect(examples.map((example) => example.name).sort()).toEqual([
    'library:@theorem/annotate claims tsx',
    'library:@theorem/annotate notes tsx',
    'library:@theorem/scenery example html',
    'library:@theorem/ui stage tsx',
  ])
})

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

  test.each(examples.map((example) => [example.name, example] as const))(
    '%s type-checks',
    async (name, { whole, code }) => {
      // A fragment's JSX stands alone: without the `;` it reads as a comparison.
      const alone = code.replace(/^(?=<[A-Z])/m, ';')
      const html = whole
        ? code
        : typescriptApp({ 'main.tsx': `${AROUND[name] ?? ''}${alone}\n` })
      expect(await problemsOf(html)).toEqual([])
    },
    180_000,
  )
})
