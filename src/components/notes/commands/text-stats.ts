// SOURCING: none: a note's word and character count from its Markdown, with the markup (front matter, link and emphasis syntax, block markers) left out, as Obsidian's word count reads the text

/** What a person reads of `markdown`: no front matter, markers or link targets. */
export function readableText(markdown: string) {
  return markdown
    .replace(/^---\n[\s\S]*?\n---\n?/, '')
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>+|[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\s\^[\w-]+$/gm, '')
}

export function countText(markdown: string) {
  const text = readableText(markdown)
  return {
    words: text.match(/\S+/g)?.length ?? 0,
    characters: text.replace(/[\r\n]/g, '').trim().length,
  }
}
