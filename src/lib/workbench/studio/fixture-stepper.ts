// SOURCING: none upstream — a test fixture for SPEC-THEOREM-SIMULATION-STUDIO-0.1 §8 and SIM-006: an integer-only stepped kernel (a 64-bit xorshift whose state absorbs the parameter in force), so its state is a function of the ticks acknowledged and of nothing else. The digest is FNV-1a over the state words, a fixture check only; it is not an artifact-runtime `Digest`.

/** The parameters the kernel reads each tick; integers only, so no float path is compared. */
export interface StepperParams {
  seed: bigint
  /** Mixed into every tick; a slider the run's input stream changes. */
  gain: bigint
}

export interface Stepper {
  /** Ticks executed so far: the only clock the kernel has. */
  readonly tick: bigint
  /** Advance exactly `n` ticks. */
  step: (n: number) => void
  /** Change a parameter, taking effect from the next tick. */
  set: (params: Partial<StepperParams>) => void
  /** A digest of the whole state, equal for equal histories. */
  digest: () => string
  state: () => { tick: bigint; word: bigint }
}

const MASK = (1n << 64n) - 1n

export function createStepper(initial: StepperParams): Stepper {
  let params = { ...initial }
  let word = initial.seed & MASK || 1n
  let tick = 0n
  const advance = () => {
    word ^= (word << 13n) & MASK
    word ^= word >> 7n
    word ^= (word << 17n) & MASK
    word = (word + params.gain * (tick + 1n)) & MASK
    tick += 1n
  }
  return {
    get tick() {
      return tick
    },
    step(n) {
      if (!Number.isSafeInteger(n) || n < 0)
        throw new RangeError(`${n} is not a tick count`)
      for (let i = 0; i < n; i++) advance()
    },
    set(next) {
      params = { ...params, ...next }
    },
    digest() {
      let h = 0xcbf29ce484222325n
      for (const part of [tick, word, params.gain]) {
        for (let shift = 0n; shift < 64n; shift += 8n) {
          h = ((h ^ ((part >> shift) & 0xffn)) * 0x100000001b3n) & MASK
        }
      }
      return h.toString(16).padStart(16, '0')
    },
    state: () => ({ tick, word }),
  }
}
