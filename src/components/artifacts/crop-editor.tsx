// SOURCING: react-image-crop 11 (ISC, no dependencies, about 5 kB gzipped, React 16.13 and
// up): a rectangle drawn over an image in percentages, which is the engine's own crop model,
// with focusable selection and handles that the arrow keys move and resize. react-easy-crop
// was passed over: it pans and zooms an image under a fixed frame, not a free rectangle.
// Bytes come from lib/program/media-api; buttons are ui Button.
import { useState } from 'react'
import ReactCrop from 'react-image-crop'
import type { PercentCrop } from 'react-image-crop'
import 'react-image-crop/dist/ReactCrop.css'
import './crop-editor.css'
import { Button } from '@/components/ui/button'
import { useFileSrc } from '@/hooks/use-attachment-src'
import { useImageAsset } from '@/lib/program/media-api'
import type { CropRect } from '@/lib/program/media-contracts'
import { describeError } from '@/lib/theorem/client'

const WHOLE: PercentCrop = { unit: '%', x: 0, y: 0, width: 100, height: 100 }

const percent = (crop: CropRect): PercentCrop => ({
  unit: '%',
  x: crop.x * 100,
  y: crop.y * 100,
  width: crop.width * 100,
  height: crop.height * 100,
})

/** Percentages as fractions inside the image; the whole image is no crop at all. */
export function cropOf(selection: PercentCrop): CropRect | null {
  const fraction = (value: number) => Math.round(value * 100) / 10_000
  const x = Math.min(Math.max(fraction(selection.x), 0), 1)
  const y = Math.min(Math.max(fraction(selection.y), 0), 1)
  const width = Math.min(fraction(selection.width), 1 - x)
  const height = Math.min(fraction(selection.height), 1 - y)
  return x === 0 && y === 0 && width === 1 && height === 1
    ? null
    : { x, y, width, height }
}

/**
 * Chooses the part of an image a slot shows. The image itself is never changed: saving
 * stores a rectangle on the slot, and Reset removes it.
 */
export function CropEditor({
  assetId,
  alt,
  crop,
  saving,
  onSave,
  onCancel,
}: {
  assetId: string
  alt: string
  crop: CropRect | null | undefined
  saving: boolean
  onSave: (crop: CropRect | null) => void
  onCancel: () => void
}) {
  const asset = useImageAsset(assetId)
  const src = useFileSrc(asset.data)
  const [selection, setSelection] = useState<PercentCrop>(() =>
    crop ? percent(crop) : WHOLE,
  )
  if (asset.error)
    return (
      <p role="alert" className="text-xs text-destructive">
        Could not read the image to crop. {describeError(asset.error)}
      </p>
    )
  if (!src)
    return (
      <p role="status" className="text-xs text-ink-faint">
        Reading the image
      </p>
    )
  const empty = !(selection.width > 0 && selection.height > 0)
  return (
    <div data-slot="crop-editor" className="flex flex-col gap-2">
      {/* The crop surface must be exactly the image, or the fractions are of the
          wrong rectangle: it shrinks to it, and carries the height limit itself. */}
      <ReactCrop
        className="max-h-80 self-center"
        crop={selection}
        keepSelection
        ariaLabels={{
          cropArea: 'Crop area. Arrow keys move it.',
          nwDragHandle: 'Top left corner',
          nDragHandle: 'Top edge',
          neDragHandle: 'Top right corner',
          eDragHandle: 'Right edge',
          seDragHandle: 'Bottom right corner',
          sDragHandle: 'Bottom edge',
          swDragHandle: 'Bottom left corner',
          wDragHandle: 'Left edge',
        }}
        onChange={(_, next) => setSelection(next)}
      >
        <img src={src} alt={alt} />
      </ReactCrop>
      <p className="text-xs text-ink-muted">
        Drag a corner or an edge, or focus it and use the arrow keys. Shift
        moves further.
      </p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="xs"
          disabled={saving || empty}
          onClick={() => onSave(cropOf(selection))}
        >
          Save crop
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={saving}
          onClick={() => {
            setSelection(WHOLE)
            onSave(null)
          }}
        >
          Reset
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Done
        </Button>
      </div>
    </div>
  )
}
