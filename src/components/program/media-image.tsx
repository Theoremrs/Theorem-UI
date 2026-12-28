// SOURCING: lib/program/media-api (react-query) for the authenticated bytes, the installed
// hooks/use-attachment-src useFileSrc for the blob: URL, and ui Button (over the platform's
// file input, which stays the picker). A read that fails says so; an image that cannot be
// shown is never a blank.
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useFileSrc } from '@/hooks/use-attachment-src'
import { useImageAsset, useMixedArtifact } from '@/lib/program/media-api'
import type { CropRect } from '@/lib/program/media-contracts'
import { describeError } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'

/**
 * An image asset, or the part of it a crop names. Cropping is drawing only: the stored
 * bytes are the whole original.
 */
export function MediaImage({
  assetId,
  alt,
  className,
  crop,
}: {
  assetId: string
  alt: string
  className?: string
  crop?: CropRect | null
}) {
  const asset = useImageAsset(assetId)
  const src = useFileSrc(asset.data)
  const [undecodable, setUndecodable] = useState<string>()
  // A cropped frame takes the shape of the part it shows, known once the image is read.
  const [shape, setShape] = useState<number>()
  const failure = asset.error
    ? describeError(asset.error)
    : src && undecodable === src
      ? 'The image could not be decoded.'
      : undefined
  if (failure)
    return (
      <div role="alert" className="flex flex-col items-start gap-1 text-xs">
        <p className="text-destructive">Could not show this image. {failure}</p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            setUndecodable(undefined)
            void asset.refetch()
          }}
        >
          Try again
        </Button>
      </div>
    )
  if (!src)
    return (
      <p role="status" className="text-xs text-ink-faint">
        Reading the image
      </p>
    )
  if (crop)
    return (
      <div
        data-slot="cropped-image"
        className={cn(
          'w-full overflow-hidden rounded-md border border-separator bg-raised',
          className,
          // The frame's own shape sets its height; a height limit would distort it.
          'max-h-none',
        )}
        style={{ aspectRatio: shape && (shape * crop.width) / crop.height }}
      >
        <img
          src={src}
          alt={alt}
          onError={() => setUndecodable(src)}
          onLoad={(event) =>
            setShape(
              event.currentTarget.naturalWidth /
                event.currentTarget.naturalHeight,
            )
          }
          className="max-w-none"
          style={{
            width: `${100 / crop.width}%`,
            transform: `translate(${-crop.x * 100}%, ${-crop.y * 100}%)`,
          }}
        />
      </div>
    )
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setUndecodable(src)}
      className={cn(
        'max-h-80 w-full rounded-md border border-separator bg-raised object-contain',
        className,
      )}
    />
  )
}

/** The print's images as they are now, each slot drawn as cropped. */
export function PrintImages({ artifactId }: { artifactId: string }) {
  const found = useMixedArtifact(artifactId)
  if (found.error)
    return (
      <p role="alert" className="text-xs text-destructive">
        Could not open this artifact. {describeError(found.error)}
      </p>
    )
  if (!found.data)
    return (
      <p role="status" className="text-xs text-ink-faint">
        Opening the artifact
      </p>
    )
  return Object.values(found.data.mediaSlots).map((slot) => (
    <MediaImage
      key={slot.slotId}
      assetId={slot.assetId}
      crop={slot.crop}
      alt={slot.prompt || `Image in slot ${slot.slotId}`}
    />
  ))
}

/** A button that asks for an image file, reachable by keyboard like any other. */
export function ImageFileButton({
  label,
  text,
  disabled,
  onPick,
}: {
  label: string
  text: string
  disabled?: boolean
  onPick: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {text}
      </Button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onPick(file)
          event.target.value = ''
        }}
      />
    </>
  )
}
