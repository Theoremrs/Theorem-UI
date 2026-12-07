// SOURCING: CSS backgrounds for JSON Canvas 1.0's group background and backgroundStyle (jsoncanvas.org/spec/1.0), lib/theorem/uploads useImageUrl for a URL or a Theorem upload, and for a path in the Theorem vault (as an imported Obsidian canvas names it) lib/modules/store useVaultClient with lib/handlers/file-sync useFileBytes and useObjectUrl and the registry's mimeOf.
import type { CSSProperties } from 'react'
import type { Theorem } from '@/lib/theorem/client'
import { useFileBytes, useObjectUrl } from '@/lib/handlers/file-sync'
import { mimeOf } from '@/lib/handlers/registry'
import { useVaultClient } from '@/lib/modules/store'
import { useImageUrl } from '@/lib/theorem/uploads'
import type { WorkspaceClient } from '@/lib/workspace/types'

type Fill = Theorem.SpaceGroup.BackgroundStyle

const FILLS = {
  cover: {
    backgroundSize: 'cover',
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'center',
  },
  ratio: {
    backgroundSize: 'contain',
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'center',
  },
  repeat: { backgroundRepeat: 'repeat' },
} satisfies Record<Fill, CSSProperties>

/** A URL, a data: or blob: address, or a path on this site such as an upload. */
const isAddress = (src: string) =>
  /^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('/')

function Layer({ url, fill }: { url: string | undefined; fill: Fill }) {
  if (!url) return null
  return (
    <div
      aria-hidden
      data-frame-background
      className="pointer-events-none absolute inset-0 rounded-[inherit]"
      style={{ backgroundImage: `url(${JSON.stringify(url)})`, ...FILLS[fill] }}
    />
  )
}

function AddressLayer({ src, fill }: { src: string; fill: Fill }) {
  const { url } = useImageUrl(src)
  return <Layer url={url} fill={fill} />
}

function VaultFileLayer({
  client,
  path,
  fill,
}: {
  client: WorkspaceClient
  path: string
  fill: Fill
}) {
  const { data } = useFileBytes({ client, path })
  const url = useObjectUrl(data?.bytes, mimeOf(path))
  return <Layer url={url} fill={fill} />
}

function VaultLayer({ path, fill }: { path: string; fill: Fill }) {
  const { client } = useVaultClient()
  return client ? (
    <VaultFileLayer client={client} path={path} fill={fill} />
  ) : null
}

/** The image a frame draws behind its cards, filling it as its style says. */
export function FrameBackground({ src, fill }: { src: string; fill: Fill }) {
  return isAddress(src) ? (
    <AddressLayer src={src} fill={fill} />
  ) : (
    <VaultLayer path={src} fill={fill} />
  )
}
