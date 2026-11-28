// SOURCING: bun:test over the note editor's mention node (./resource-mention) in a bare Milkdown editor with the commonmark preset, without the React node view: a mention survives a parse and save as Theorem's directive, an older link is saved as one, a kind with no directive and an unknown kind are written back as links verbatim, and an ordinary link is untouched.
import { Editor, defaultValueCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { getMarkdown } from '@milkdown/kit/utils'
import { describe, expect, test } from 'bun:test'
import { mentionMarkdown } from '@/lib/resources/mention'
import { remarkResourceMention, resourceMentionNode } from './resource-mention'

async function roundTrip(markdown: string) {
  const editor = await Editor.make()
    .config((ctx) => ctx.set(defaultValueCtx, markdown))
    .use(commonmark)
    .use(remarkResourceMention)
    .use(resourceMentionNode)
    .create()
  const out = editor.action(getMarkdown())
  await editor.destroy()
  return out
}

describe('note mention node', () => {
  test('a mention is written back as the same directive, unescaped', async () => {
    const md = `See ${mentionMarkdown({ kind: 'record', objectType: 'company', objectId: 'c 1' }, 'Kiln Co')} today.`
    expect(md).toBe('See :record[Kiln Co]{name=record:company/c 1} today.')
    expect((await roundTrip(md)).trim()).toBe(md)
  })

  test('a Work mention in a body is saved as the directive Theorem projects', async () => {
    const md =
      'Made from :work-item[T-1 Brief]{name=work-item:wi_01abc} and :work-item{label="A]B" name="work-item:wi_2"}.'
    expect((await roundTrip(md)).trim()).toBe(md)
  })

  test('an older link of a known kind is saved as a directive', async () => {
    const md = 'See [T-1](theorem-resource:work-item|wi_1) now.'
    expect((await roundTrip(md)).trim()).toBe(
      'See :work-item[T-1]{name=work-item:wi_1} now.',
    )
  })

  test('a file mention, which has no directive, stays a link', async () => {
    const md = `A ${mentionMarkdown({ kind: 'file', workspaceId: 'w', path: 'a.md' }, 'a.md')} here.`
    expect(md).toContain('](theorem-resource:file|')
    expect((await roundTrip(md)).trim()).toBe(md)
  })

  test('text that only looks like a directive is left as text', async () => {
    const md = 'Use :tool[search] at 10:30.'
    // Plain text: the editor escapes its bracket as it does any other, and no mention is made.
    expect((await roundTrip(md)).trim()).toBe('Use :tool\\[search] at 10:30.')
  })

  test('an unknown kind keeps its token on save', async () => {
    const md = 'A [Widget](theorem-resource:hologram|a%2Fb|c) here.'
    expect((await roundTrip(md)).trim()).toBe(md)
  })

  test('an ordinary link stays a link', async () => {
    const md = 'A [site](https://example.com) here.'
    expect((await roundTrip(md)).trim()).toBe(md)
  })
})
