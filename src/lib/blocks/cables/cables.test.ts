import { describe, expect, test } from 'bun:test'
import { CABLES_RUNTIME_PIN, CablesPatchHost } from './index'

const AFFINE_SOURCE = `const x=op.inFloat("x",0);
const gain=op.inFloat("gain",1);
const bias=op.inFloat("bias",0);
const result=op.outNumber("result");
function update(){result.set(gain.get()*x.get()+bias.get());}
x.onChange=update;gain.onChange=update;bias.onChange=update;update();
`

describe('@theorem/cables pinned runtime (LC-AC-03, LC-AC-08, LC-AC-16)', () => {
  test('compiles real custom op, evaluates tuples, exports native closure, and imports into fresh instance', async () => {
    const host = new CablesPatchHost()
    const opSpec = await host.registerCustomOp({
      opName: 'Ops.Theorem.Test.Affine',
      source: AFFINE_SOURCE,
    })
    const inst = host.addOp(opSpec.opId, 'affine-1')
    expect(inst.id).toBe('affine-1')

    for (const [x, gain, bias] of [
      [2, 3, 1],
      [-4, 0.5, 2],
      [0, 7, -3],
      [1.25, -2, 0.5],
    ] as const) {
      host.setPort('x', x)
      host.setPort('gain', gain)
      host.setPort('bias', bias)
      expect(host.readPort('result').value).toBeCloseTo(x * gain + bias, 10)
    }

    const exported = host.exportNative()
    expect(exported.runtimePackage).toBe('cables')
    expect(exported.runtimePin.cablesCommit).toBe(CABLES_RUNTIME_PIN.cablesCommit)
    expect(exported.customOps[0]?.source).toBe(AFFINE_SOURCE)
    expect(exported.primaryOpInstanceId).toBe('affine-1')
    host.dispose()
    expect(host.isDisposed).toBe(true)

    // Reopen into a completely separate CablesPatchHost instance
    const imported = CablesPatchHost.importNative(exported)
    expect(imported.readPort('result').value).toBeCloseTo(-2, 10)
    imported.setPort('x', 3)
    expect(imported.readPort('result').value).toBeCloseTo(-5.5, 10)
    imported.dispose()
  })

  test('extracts a reusable SubPatchOp and instantiates it inside a second distinct patch', async () => {
    const first = new CablesPatchHost()
    const opSpec = await first.registerCustomOp({
      opName: 'Ops.Theorem.Test.ScaleShift',
      source: AFFINE_SOURCE,
    })
    const innerOp = first.addOp(opSpec.opId, 'inner-affine')
    first.setPort('gain', 2.5, innerOp.id)
    first.setPort('bias', -1.0, innerOp.id)

    const subPatch = first.extractSubPatchOp({
      opId: 'subpatch-scale-shift-1',
      opName: 'Ops.Theorem.SubPatch.ScaleShift',
      inputPorts: [{ name: 'signalIn', targetOpId: innerOp.id, targetPort: 'x', defaultValue: 0 }],
      outputPorts: [{ name: 'signalOut', sourceOpId: innerOp.id, sourcePort: 'result' }],
    })
    first.dispose()

    // Instantiate extracted SubPatchOp inside a completely separate second patch
    const second = new CablesPatchHost()
    second.registerSubPatchOp(subPatch)
    const reused = second.addOp(subPatch.opId, 'reused-subpatch-1')
    second.setPort('signalIn', 4, reused.id)
    expect(second.readPort('signalOut', reused.id).value).toBeCloseTo(9, 10)
    second.setPort('signalIn', -2, reused.id)
    expect(second.readPort('signalOut', reused.id).value).toBeCloseTo(-6, 10)
    second.pause()
    expect(second.isPaused).toBe(true)
    second.resume()
    expect(second.isPaused).toBe(false)
    second.dispose()
  })
})
