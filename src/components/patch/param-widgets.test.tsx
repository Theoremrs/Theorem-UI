import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { cleanup, render } from '../../../test/blocks/render'
import type { OperatorSpec } from '@/lib/patch/types'
import { paramFields } from '@/lib/patch/schema'
import { optionLabel, ParamControl } from './param-widgets'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterEach(cleanup)

const SPEC: OperatorSpec = {
  id: 'edit.image',
  title: 'Edit image',
  version: '1',
  effect: 'generates',
  inputs: [],
  outputs: [],
  params: {
    type: 'object',
    properties: {
      aspect_ratio: { type: 'string', enum: ['match_original', '1:1', '16:9'] },
      mode: { type: 'string', enum: ['combined', 'batch'] },
    },
  },
}

describe('X8b: the inspector shows words, the stored value is unchanged', () => {
  test('known values and snake_case values read as words, other values stay as they are', () => {
    expect(optionLabel('match_original')).toBe('Match original')
    expect(optionLabel('combined')).toBe('Combine together')
    expect(optionLabel('batch')).toBe('Edit independently')
    expect(optionLabel('square_hd')).toBe('Square hd')
    expect(optionLabel('16:9')).toBe('16:9')
    expect(optionLabel('png')).toBe('png')
    expect(optionLabel(3)).toBe('3')
  })

  test.each(['aspect_ratio', 'mode'])('the %s select offers labels and keeps the values', async (name) => {
    const field = paramFields(SPEC).find((f) => f.name === name)!
    const { container } = await render(
      <ParamControl field={field} value={name === 'mode' ? 'combined' : 'match_original'} onChange={() => {}} />,
    )
    const options = Array.from(container.querySelectorAll('option'))
    const texts = options.map((option) => option.textContent)
    const values = options.map((option) => JSON.parse(option.getAttribute('value')!))
    expect(texts.join('|')).not.toMatch(/match_original|combined|batch/)
    expect(values).toEqual(
      (SPEC.params as { properties: Record<string, { enum: Array<string> }> }).properties[name]!.enum,
    )
  })
})
