import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Image } from './image'

describe('shared Image element actions (I-06, I-07, AC-17)', () => {
  test('default Image mounts Image.Actions toolbar with download and copy controls', () => {
    const html = renderToStaticMarkup(
      <Image
        type="image"
        image="data:image/png;base64,iVBORw0KGgo="
        filename="generated-scene.png"
        status={{ type: 'complete' }}
      />,
    )
    expect(html).toContain('data-slot="image-actions"')
    expect(html).toContain('role="toolbar"')
    expect(html).toContain('data-slot="image-download"')
    expect(html).toContain('data-slot="image-copy"')
    expect(html).toContain('generated-scene.png')
  })

  test('Image.Actions wires use-as-input, provenance, regenerate, and hides edit when unavailable', () => {
    const html = renderToStaticMarkup(
      <Image.Actions
        part={{ type: 'image', image: 'https://example.test/asset.png' }}
        onUseAsInput={() => {}}
        onInspectProvenance={() => {}}
        onRegenerate={() => {}}
        editingAvailable={false}
      />,
    )
    expect(html).toContain('data-slot="image-use-as-input"')
    expect(html).toContain('data-slot="image-provenance"')
    expect(html).toContain('data-slot="image-regenerate"')
    expect(html).toContain('data-slot="image-edit-unavailable"')
    expect(html).not.toContain('data-slot="image-edit"')
  })
})
