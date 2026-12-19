import { KIT_SIZE } from '@/lib/kit/stage'
import type { PerchName } from '@/lib/kit/stage'

/**
 * Kit's home in the rail: an empty slot the stage stands it in, whose bottom
 * is the line its feet rest on.
 */
export function KitPerch({
  name,
  className,
}: {
  name: PerchName
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      data-kit-perch={name}
      data-kit-edge="bottom"
      className={className}
      style={{ width: KIT_SIZE, height: KIT_SIZE }}
    />
  )
}
