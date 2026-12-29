// SOURCING: none — bun:test over the one message a workspace leaves in place of its content.
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { WorkspaceAccessError } from '@/lib/workbench/workspace-runtime'
import { WorkspaceNotice, WorkspaceUnavailable } from './workspace-unavailable'

const ways = (code: WorkspaceAccessError['code']) =>
  [WorkspaceNotice, WorkspaceUnavailable].map((Message) => {
    const told = document.createElement('div')
    told.innerHTML = renderToStaticMarkup(
      <Message
        access={{ code, reason: 'Why.' }}
        loading={false}
        retry={() => {}}
      />,
    )
    return {
      role: told.firstElementChild!.getAttribute('role'),
      way: [...told.querySelectorAll('a, button')].map(
        ({ tagName, textContent }) => `${tagName} ${textContent}`,
      ),
    }
  })

test('whoever is signed out is offered the sign-in, above work that is still shown and in place of it', () => {
  expect(ways('signed_out')).toEqual(
    Array(2).fill({ role: 'alert', way: ['A Sign in'] }),
  )
})

test('anyone else may ask again, also while that is under way', () => {
  for (const code of ['forbidden', 'disconnected', 'unreachable'] as const) {
    expect(ways(code)).toEqual(
      Array(2).fill({ role: 'alert', way: ['BUTTON Try again'] }),
    )
  }
  expect(ways('reconnecting')).toEqual(
    Array(2).fill({ role: 'status', way: ['BUTTON Try again'] }),
  )
})
