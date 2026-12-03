/**
 * Once-per-realm initialization and dependency provenance for `@theorem/scenery`.
 *
 * Uses exact pinned `scenerystack@3.0.0` (TR-25 / D-01). Deliberately avoids
 * calling PhET's simulation-global `scenerystack/init` per React mount so
 * multiple Displays coexist cleanly inside one artifact realm.
 */

export const SCENERY_DEPENDENCY_NAME = 'scenerystack' as const
export const SCENERY_DEPENDENCY_VERSION = '3.0.0' as const
export const SCENERY_DEPENDENCY_INTEGRITY =
  'sha512-lQDR1EzfYHmmK0EbR1ZqkQ8ohRO8w4BfDFRJDefqhWSAbIxErR90xbjxNm5EGRaHZ6KD3G62sk0LUH8UhGendQ==' as const

export const SCENERY_MODULE_IDS = {
  scenery: 'scenerystack@3.0.0/scenery',
  axon: 'scenerystack@3.0.0/axon',
  dot: 'scenerystack@3.0.0/dot',
  kite: 'scenerystack@3.0.0/kite',
  tandem: 'scenerystack@3.0.0/tandem',
  sun: 'scenerystack@3.0.0/sun',
  tambo: 'scenerystack@3.0.0/tambo',
} as const

interface SilentAudioParam {
  value: number
  setValueAtTime: (value: number, startTime: number) => SilentAudioParam
  linearRampToValueAtTime: (value: number, endTime: number) => SilentAudioParam
  exponentialRampToValueAtTime: (value: number, endTime: number) => SilentAudioParam
  setTargetAtTime: (target: number, startTime: number, timeConstant: number) => SilentAudioParam
}

function makeSilentParam(initial = 0): SilentAudioParam {
  const param: SilentAudioParam = {
    value: initial,
    setValueAtTime(value: number) {
      param.value = value
      return param
    },
    linearRampToValueAtTime(value: number) {
      param.value = value
      return param
    },
    exponentialRampToValueAtTime(value: number) {
      param.value = value
      return param
    },
    setTargetAtTime(target: number) {
      param.value = target
      return param
    },
  }
  return param
}

function makeSilentAudioNode() {
  const node = {
    connect() {
      return node
    },
    disconnect() {},
    gain: makeSilentParam(1),
    frequency: makeSilentParam(350),
    Q: makeSilentParam(1),
    threshold: makeSilentParam(-24),
    knee: makeSilentParam(30),
    ratio: makeSilentParam(12),
    attack: makeSilentParam(0.003),
    release: makeSilentParam(0.25),
    buffer: null as unknown,
    loop: false,
    playbackRate: makeSilentParam(1),
    start() {},
    stop() {},
    addEventListener() {},
    removeEventListener() {},
  }
  return node
}

class SilentAudioContextFallback {
  readonly sampleRate = 44100
  readonly currentTime = 0
  readonly state: AudioContextState = 'suspended'
  readonly destination = makeSilentAudioNode()

  createGain() {
    return makeSilentAudioNode()
  }

  createDynamicsCompressor() {
    return makeSilentAudioNode()
  }

  createBiquadFilter() {
    return makeSilentAudioNode()
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate = 44100,
  ) {
    const channels = Math.max(1, numberOfChannels)
    const frames = Math.max(1, length)
    const rate = sampleRate || 44100
    const data = Array.from({ length: channels }, () => new Float32Array(frames))
    return {
      numberOfChannels: channels,
      length: frames,
      sampleRate: rate,
      duration: frames / rate,
      getChannelData: (channel: number) => data[channel] ?? data[0]!,
    }
  }

  createBufferSource() {
    return makeSilentAudioNode()
  }

  decodeAudioData(
    _audioData: ArrayBuffer,
    successCallback?: (buffer: unknown) => void,
  ) {
    const buffer = this.createBuffer(1, 1, this.sampleRate)
    if (typeof successCallback === 'function') {
      successCallback(buffer)
    }
    return Promise.resolve(buffer)
  }

  resume() {
    return Promise.resolve()
  }

  suspend() {
    return Promise.resolve()
  }

  close() {
    return Promise.resolve()
  }
}

/**
 * Installs a tiny silent `AudioContext` fallback in headless / happy-dom
 * environments where Web Audio is absent so `scenerystack/sun` and
 * `scenerystack/tambo` load cleanly. Real browsers already define
 * `AudioContext` and are left untouched.
 */
export function ensureSilentAudioContextFallback(): void {
  if (typeof globalThis === 'undefined') return
  const g = globalThis as unknown as {
    AudioContext?: unknown
    webkitAudioContext?: unknown
  }
  if (typeof g.AudioContext === 'undefined' && typeof g.webkitAudioContext === 'undefined') {
    g.AudioContext = SilentAudioContextFallback
  }
  if (typeof self !== 'undefined') {
    const s = self as unknown as {
      AudioContext?: unknown
      webkitAudioContext?: unknown
    }
    if (typeof s.AudioContext === 'undefined' && typeof s.webkitAudioContext === 'undefined') {
      s.AudioContext = g.AudioContext ?? SilentAudioContextFallback
    }
  }
  if (typeof window !== 'undefined') {
    const w = window as unknown as {
      AudioContext?: unknown
      webkitAudioContext?: unknown
    }
    if (typeof w.AudioContext === 'undefined' && typeof w.webkitAudioContext === 'undefined') {
      w.AudioContext = g.AudioContext ?? SilentAudioContextFallback
    }
  }
}

// Install proactively in DOM/headless realms before `scenerystack/sun` or
// `scenerystack/tambo` evaluate `phetAudioContext` at module load time.
if (typeof window !== 'undefined' || typeof document !== 'undefined') {
  ensureSilentAudioContextFallback()
}

export interface SceneryRealmState {
  readonly initializedAt: number
  readonly version: typeof SCENERY_DEPENDENCY_VERSION
  readonly integrity: typeof SCENERY_DEPENDENCY_INTEGRITY
  readonly displaysCreated: number
}

const REALM_KEY = Symbol.for('theorem.scenery.realm.v1')

interface RealmGlobal {
  [REALM_KEY]?: SceneryRealmState
}

/**
 * Ensures SceneryStack's browser realm is initialized at most once per JS realm.
 * Throws explicitly if called without a DOM/browser environment.
 */
export function ensureSceneryRealm(): SceneryRealmState {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    throw new Error(
      '@theorem/scenery requires a browser DOM environment (document/window).',
    )
  }
  ensureSilentAudioContextFallback()
  const holder = globalThis as unknown as RealmGlobal
  if (!holder[REALM_KEY]) {
    holder[REALM_KEY] = {
      initializedAt: Date.now(),
      version: SCENERY_DEPENDENCY_VERSION,
      integrity: SCENERY_DEPENDENCY_INTEGRITY,
      displaysCreated: 0,
    }
  }
  return holder[REALM_KEY]
}

export function incrementRealmDisplayCount(): number {
  const state = ensureSceneryRealm()
  const holder = globalThis as unknown as {
    [REALM_KEY]: { displaysCreated: number }
  }
  holder[REALM_KEY].displaysCreated = state.displaysCreated + 1
  return holder[REALM_KEY].displaysCreated
}
