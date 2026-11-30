// SOURCING: parseWikiTarget (the target, heading and block of a wikilink) from the folder workspace's Markdown reader, pathe for the file's extension. Hand-rolled: Obsidian's `|300` size and `#page=3` fragment are its own conventions no package models.
//
// What an Obsidian embed asks for, read from its node: `![[img.png|300]]` sets
// an image's width, `![[paper.pdf#page=3]]` opens a PDF at page 3.
import { extname } from 'pathe'
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'

export type EmbedSettings = {
  target: string
  kind: 'image' | 'pdf' | 'note' | 'file'
  /** Pixels, from `|300` or `|300x200`. */
  width?: number
  height?: number
  /** From `#page=3`. */
  page?: number
  heading?: string
  block?: string
}

const IMAGES = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.avif',
  '.bmp',
])

export function embedSettings(
  value: string,
  alias: string | null,
): EmbedSettings {
  const { target, heading, block } = parseWikiTarget(value)
  const page = heading?.match(/^page=(\d+)$/i)?.[1]
  const size = alias?.match(/^(\d+)(?:x(\d+))?$/)
  const ext = extname(target).toLowerCase()
  return {
    target,
    kind: IMAGES.has(ext)
      ? 'image'
      : ext === '.pdf'
        ? 'pdf'
        : ext && ext !== '.md'
          ? 'file'
          : 'note',
    ...(size && { width: Number(size[1]) }),
    ...(size?.[2] && { height: Number(size[2]) }),
    ...(page && { page: Number(page) }),
    ...(heading && !page && { heading }),
    ...(block && { block }),
  }
}
