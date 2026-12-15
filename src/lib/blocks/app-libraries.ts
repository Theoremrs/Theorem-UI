// SOURCING: none: the names of the libraries Theorem ships for an App to
// import, and the packages each is built on. A library is a convenience an App
// may import, edit a copy of, or ignore; it is never required.
//
// A library's npm packages are pinned for an App that does not name a version
// itself, so the App and the library share one copy: `@theorem/spatial` hands
// the App three.js objects, which must come from the App's own three.

export interface AppLibrary {
  /** The npm packages its source imports, at the versions it is built against. */
  dependencies: Record<string, string>
  /**
   * The packages its declarations import, which an App that imports it is
   * checked against. A test holds this to the generated declarations.
   */
  types: ReadonlyArray<string>
}

/** The Astryx components `@theorem/ui` exports or wraps, each its own module of `@astryxdesign/core`. */
const ASTRYX_PARTS = [
  'Badge', 'Button', 'Card', 'CheckboxInput', 'Divider', 'Field', 'HStack', 'IconButton', 'Kbd',
  'NumberInput', 'ProgressBar', 'SegmentedControl', 'Selector', 'Slider', 'Spinner', 'Stack',
  'Switch', 'Text', 'TextInput', 'ToggleButton', 'VStack',
]

/** Astryx in Theorem's theme, and the controls the agent can reach. */
const ui: AppLibrary = {
  dependencies: {
    '@astryxdesign/core': '0.7.17',
    '@astryxdesign/theme-neutral': '0.7.17',
    '@stylexjs/stylex': '0.19.2',
  },
  types: ['react', ...ASTRYX_PARTS.map((part) => `@astryxdesign/core/${part}`)],
}

const annotate: AppLibrary = {
  dependencies: {
    ...ui.dependencies,
    '@floating-ui/core': '1.8.0',
    'liquid-gl': '3.0.0',
  },
  types: ['react'],
}

/** The references a durable artifact's surfaces agree on; no dependencies. */
const runtime: AppLibrary = { dependencies: {}, types: [] }

/**
 * The authoring layer over those references: a component's identity, its state
 * as a codec writes it, the semantic operations everything reaches, gestures and
 * their durable saves. It imports `@theorem/runtime` and nothing else.
 */
const sdk: AppLibrary = { dependencies: {}, types: [] }

/**
 * Direct SceneryStack 2D interactive authoring facade (TR-25 / TR-26).
 * Pins exact `scenerystack@3.0.0` (verified SHA-512) without leaking into
 * Apps that do not import it.
 */
const scenery: AppLibrary = {
  dependencies: {
    scenerystack: '3.0.0',
  },
  types: [
    'react',
    'scenerystack/axon',
    'scenerystack/dot',
    'scenerystack/scenery',
    'scenerystack/sun',
  ],
}

/** Optional Rapier 2D physics execution adapter (TR-11 / D-03). */
const rapier: AppLibrary = {
  dependencies: {
    '@dimforge/rapier2d-compat': '0.21.0',
  },
  types: ['@dimforge/rapier2d-compat'],
}

/** Optional Three.js 3D renderer adapter (TR-13 / D-03). */
const threeAdapter: AppLibrary = {
  dependencies: {
    ...annotate.dependencies,
    three: '0.187.0',
  },
  types: ['three'],
}

/** Optional Phaser game execution & renderer adapter (TR-12 / D-03). */
const phaserAdapter: AppLibrary = {
  dependencies: {
    ...annotate.dependencies,
    phaser: '4.2.1',
  },
  types: ['phaser'],
}

/** Optional luma.gl 10.0.0 WebGPU compute & Slice D library (LC-AC-02, LC-D-04, bundled pinned closure; host keeps @luma.gl@9.3.6). */
const lumaCompute: AppLibrary = {
  // The luma.gl 10.0.0 closure is served with the library (luma-v10.mjs).
  dependencies: {},
  types: [],
}

/** Optional pinned cables.gl core runtime & custom-op library (LC-AC-03, LC-D-01). */
const cablesRuntime: AppLibrary = {
  dependencies: {},
  types: [],
}

/** Optional pinned PlayCanvas 2.24.3 retained 3D scene provider (PlayCanvas Artifact Pipeline 1.0). */
const playcanvasRuntime: AppLibrary = {
  dependencies: {
    playcanvas: '2.24.3',
  },
  types: [],
}

/** Optional pinned textmode.js 0.18.2 raster ASCII & semantic glyph presenter (PlayCanvas Artifact Pipeline 1.0). */
const asciiRuntime: AppLibrary = {
  dependencies: {
    'textmode.js': '0.18.2',
  },
  types: [],
}

/** Optional TouchDesigner-style live procedural graph, WebGL2/PlayCanvas renderer & stage UI. */
const procedural: AppLibrary = {
  dependencies: {},
  types: ['react'],
}

/**
 * Exact default pins for direct third-party imports required to never resolve
 * to an unbounded `latest` tag (TR-25 / D-01, PAP-1.0 D01/D02).
 */
export const DEFAULT_PINNED_PACKAGES: Record<string, string> = {
  playcanvas: '2.24.3',
  scenerystack: '3.0.0',
  'textmode.js': '0.18.2',
}

/** Each library an App can import by name. */
export const APP_LIBRARIES: Record<string, AppLibrary> = {
  '@theorem/annotate': annotate,
  '@theorem/ascii': asciiRuntime,
  '@theorem/cables': cablesRuntime,
  '@theorem/luma': lumaCompute,
  '@theorem/phaser': phaserAdapter,
  '@theorem/playcanvas': playcanvasRuntime,
  '@theorem/procedural': procedural,
  '@theorem/rapier': rapier,
  '@theorem/runtime': runtime,
  '@theorem/scenery': scenery,
  '@theorem/sdk': sdk,
  '@theorem/three': threeAdapter,
  '@theorem/ui': ui,
  '@theorem/spatial': {
    dependencies: {
      ...annotate.dependencies,
      '@assistant-ui/react': '0.15.36',
      three: '0.187.0',
      elkjs: '0.12.1',
      // Coupled with theorem-proto-emit's Rerun SDK, which writes its recordings.
      '@rerun-io/web-viewer': '0.35.0',
    },
    types: ['react', 'three', '@rerun-io/web-viewer'],
  },
}

/** The library a bare specifier names, if it names one. */
export const appLibrary = (specifier: string) =>
  Object.hasOwn(APP_LIBRARIES, specifier) ? APP_LIBRARIES[specifier] : undefined

/** The pinned packages of every library an App's files import. */
export function libraryDependencies(files: Record<string, string>): Record<string, string> {
  const pinned: Record<string, string> = {}
  for (const [name, library] of Object.entries(APP_LIBRARIES)) {
    const imported = new RegExp(`['"]${name.replace(/[/@]/g, '\\$&')}['"]`)
    if (Object.values(files).some((source) => imported.test(source)))
      Object.assign(pinned, library.dependencies)
  }
  return pinned
}
