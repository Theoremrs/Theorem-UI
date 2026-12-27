// SOURCING: none — bun:test over patch canvas ItemPreview for video and image items.
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render } from '../../../test/blocks/render'
import { videoItem } from '@/lib/patch/from-program-run'
import { ItemPreview } from './item-preview'

afterEach(() => cleanup())

const VIDEO_ID =
  'asset:sha256:1111111111111111111111111111111111111111111111111111111111111111'
const POSTER_ID =
  'asset:sha256:2222222222222222222222222222222222222222222222222222222222222222'

describe('ItemPreview video and image items', () => {
  test('renders a video item with <video>, poster, controls, and no <img>', async () => {
    const item = videoItem(
      {
        assetId: VIDEO_ID,
        mediaType: 'video/mp4',
        posterAssetId: POSTER_ID,
        durationS: 12,
      },
      'Turntable',
    )
    const { container } = await render(<ItemPreview item={item} />)
    const video = container.querySelector('video')
    expect(video).toBeTruthy()
    expect(video?.getAttribute('src')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(VIDEO_ID)}`,
    )
    expect(video?.getAttribute('poster')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(POSTER_ID)}`,
    )
    expect(video?.hasAttribute('controls')).toBe(true)
    expect(container.querySelector('img')).toBeNull()
  })

  test('compact video preview never appends image resize query parameters to the video src', async () => {
    const item = videoItem(
      {
        assetId: VIDEO_ID,
        mediaType: 'video/mp4',
        posterAssetId: POSTER_ID,
      },
      'Turntable',
    )
    const { container } = await render(<ItemPreview item={item} compact />)
    const video = container.querySelector('video')
    expect(video?.getAttribute('src')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(VIDEO_ID)}`,
    )
    expect(video?.getAttribute('src')).not.toContain('variant=preview')
    expect(video?.getAttribute('poster')).toContain('variant=preview&maxEdge=256')
    expect(container.querySelector('img')).toBeNull()
  })

  test('image item still renders as <img>', async () => {
    const { container } = await render(
      <ItemPreview
        item={{
          kind: 'image/png',
          body: { at: 'ref', uri: POSTER_ID },
          meta: { name: 'Frame' },
        }}
      />,
    )
    expect(container.querySelector('img')).toBeTruthy()
    expect(container.querySelector('video')).toBeNull()
  })
})
