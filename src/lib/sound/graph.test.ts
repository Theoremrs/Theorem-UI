import { expect, test } from 'bun:test'
import { SoundGraph } from './graph'

test('narration time skips scheduling lead and stalls between audio blocks', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext')
  let now = 0
  const starts: number[] = []
  const resumeStream = Promise.withResolvers<void>()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  class Context {
    sampleRate = 24000
    get currentTime() {
      return now
    }
    resume() {}
    createAnalyser() {
      return { connect() {} }
    }
    createBuffer(_: number, size: number, rate: number) {
      return {
        duration: size / rate,
        getChannelData: () => new Float32Array(size),
      }
    }
    createBufferSource() {
      return {
        connect() {},
        disconnect() {},
        stop() {},
        start(at: number) {
          starts.push(at)
          if (starts.length === 1) first.resolve()
          else second.resolve()
        },
      }
    }
  }
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    value: Context,
  })
  const graph = new SoundGraph()
  try {
    const playback = graph.play({
      sampleRate: 24000,
      blocks: (async function* () {
        yield new Float32Array(24000)
        await resumeStream.promise
        yield new Float32Array(24000)
      })(),
    })
    await first.promise
    expect(playback.elapsedSec!()).toBe(0)
    now = starts[0]! + 0.5
    expect(playback.elapsedSec!()).toBeCloseTo(0.5)
    now = 4
    expect(playback.elapsedSec!()).toBeCloseTo(1)
    resumeStream.resolve()
    await second.promise
    expect(playback.elapsedSec!()).toBeCloseTo(1)
    now = starts[1]! + 0.25
    expect(playback.elapsedSec!()).toBeCloseTo(1.25)
  } finally {
    graph.stop()
    if (original) Object.defineProperty(globalThis, 'AudioContext', original)
    else Reflect.deleteProperty(globalThis, 'AudioContext')
  }
})
