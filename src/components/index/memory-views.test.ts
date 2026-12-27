import { expect, test } from 'bun:test'
import {
  REVIEW_VIEW_ID,
  SOURCES_VIEW_ID,
  WITHOUT_VIEW_PREFIX,
  resolveDefaultView,
} from './programs'

test.each([
  [REVIEW_VIEW_ID, 'Review', 'root = Review()'],
  [SOURCES_VIEW_ID, 'Sources', 'root = Sources("")'],
  [`${SOURCES_VIEW_ID}:person:p1`, 'Sources', 'root = Sources("person:p1")'],
  [`${WITHOUT_VIEW_PREFIX}issue:x`, 'Try without', 'root = Without("issue:x")'],
])('the memory view %s is built in', (viewId, title, program) => {
  const view = resolveDefaultView(viewId)!
  const written = JSON.stringify(view)
  expect(written).toContain(JSON.stringify(title))
  expect(written).toContain(JSON.stringify(program))
})
