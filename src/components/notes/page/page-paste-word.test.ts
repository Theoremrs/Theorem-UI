// Word's list paragraphs are lists: a sign in a span it marks `mso-list:Ignore`, then the words.
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { htmlBlocks } from './page-paste-html'

const capabilities = pageCapabilities(registrationJson)
const sign = (text: string) =>
  `<![if !supportLists]><span style='mso-list:Ignore'>${text}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></span><![endif]>`
const item = (text: string, mark: string, level = 1) =>
  `<p class=MsoListParagraphCxSpFirst style='margin-left:.5in;text-indent:-.25in;mso-list:l0 level${level} lfo1'>${sign(mark)}${text}<o:p></o:p></p>`
const rows = (html: string) => htmlBlocks(html, capabilities)?.map((spec) => [spec.kind, spec.text, spec.attrs ?? null])

describe('Word list paragraphs', () => {
  test('bullets make one list, and what stands around them stays paragraphs', () => {
    const html = `<p class=MsoNormal>Before<o:p></o:p></p>${item('one', '·')}${item('two <b>bold</b>', '·')}${item('three', '·')}<p class=MsoNormal>After</p>`
    expect(rows(html)).toEqual([
      ['paragraph', 'Before', null],
      ['list', 'one\ntwo bold\nthree', { style: 'unordered' }],
      ['paragraph', 'After', null],
    ])
    expect(htmlBlocks(html, capabilities)![1]!.marks).toEqual([{ start: 8, end: 12, mark: 'bold', value: true }])
  })
  test('numbers and letters make an ordered list, a level deeper still the same list', () => {
    expect(rows(item('first', '1.') + item('second', '2.') + item('inner', 'a.', 2))).toEqual([
      ['list', 'first\nsecond\ninner', { style: 'ordered' }],
    ])
  })
  test('two lists with a paragraph between them are two lists', () => {
    expect(rows(item('a', '·') + '<p class=MsoNormal>between</p>' + item('b', '1.'))?.map((row) => row[0])).toEqual(['list', 'paragraph', 'list'])
  })
  test('a paragraph with a sign-like first word but no Word marker stays a paragraph', () => {
    expect(rows('<p>· not a list</p>')).toEqual([['paragraph', '· not a list', null]])
  })
  test('MsoListParagraph with leading bullet or number without mso-list:Ignore still makes a list', () => {
    expect(
      rows('<p class="MsoListParagraph">· one <b>bold</b></p><p class="MsoListParagraph">• two</p>'),
    ).toEqual([['list', 'one bold\ntwo', { style: 'unordered' }]])
    expect(
      htmlBlocks('<p class="MsoListParagraph">· one <b>bold</b></p>', capabilities)![0]!.marks,
    ).toEqual([{ start: 4, end: 8, mark: 'bold', value: true }])
    expect(
      rows('<p class="MsoListParagraphCxSpFirst">1. first</p><p class="MsoListParagraphCxSpLast">2. second</p>'),
    ).toEqual([['list', 'first\nsecond', { style: 'ordered' }]])
  })
})
