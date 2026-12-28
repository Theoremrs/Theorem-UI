import { afterEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type {
  ThreadMessageLike,
  ToolApprovalResponse,
  ToolCallMessagePartComponent,
} from '@assistant-ui/react'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../../test/blocks/render'
import { ToolFallback } from './tool-fallback.aui'

afterEach(cleanup)

type FallbackProps = React.ComponentProps<ToolCallMessagePartComponent>

function Harness(props: Partial<FallbackProps>) {
  const messages: ThreadMessageLike[] = []
  const runtime = useExternalStoreRuntime({
    messages,
    onNew: async () => {},
    onAddToolResult: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ToolFallback
        type="tool-call"
        toolCallId="tc-1"
        toolName="run_command"
        args={{}}
        argsText=""
        status={{ type: 'requires-action', reason: 'interrupt' }}
        addResult={() => {}}
        resume={() => {}}
        respondToApproval={async () => {}}
        {...props}
      />
    </AssistantRuntimeProvider>
  )
}

test('ToolFallback spells out hidden and bidi characters in args, prompt, options, and confirm grants, and holds Allow until settled while Deny works at once', async () => {
  const responses: ToolApprovalResponse[] = []
  const { container } = await render(
    <Harness
      toolName={'run_\u202Etool'}
      argsText={'{"cmd":"echo hi\u200B\u202Ebye"}\nline 2'}
      approval={{
        id: 'ap-1',
        prompt: 'Allow\u00A0tool\u202Ecall?\nSecond line',
        options: [
          {
            id: 'allow',
            kind: 'allow-once',
            label: 'Allow\u200Bonce',
            confirm: {
              title: 'Confirm\u202Egrant',
              description: 'Grants\u00A0access',
            },
            grants: ['fs:write:/tmp/\u202Efile'],
          },
          { id: 'deny', kind: 'reject-once', label: 'Deny' },
        ],
      }}
      respondToApproval={async (response) => {
        responses.push(response)
      }}
    />,
  )

  expect(container.textContent).toContain('run_⟨U+202E⟩tool')
  expect(container.textContent).toContain('echo hi⟨U+200B⟩⟨U+202E⟩bye')
  expect(container.textContent).toContain('line 2')
  expect(container.textContent).toContain('Allow⟨U+00A0⟩tool⟨U+202E⟩call?')
  expect(container.textContent).toContain('Allow⟨U+200B⟩once')

  // Allow option is held during the 500 ms visible settle window.
  const allowBtn = buttonNamed(container, 'Allow⟨U+200B⟩once')!
  expect(allowBtn.getAttribute('aria-disabled')).toBe('true')
  await click(allowBtn)
  expect(responses).toHaveLength(0)

  // Once settled, clicking the option opens the confirm view, which also spells out
  // hidden characters and holds Confirm until settled.
  await waitFor(() => allowBtn.getAttribute('aria-disabled') !== 'true')
  await click(allowBtn)
  await waitFor(() => buttonNamed(container, 'Confirm'))
  expect(container.textContent).toContain('Confirm⟨U+202E⟩grant')
  expect(container.textContent).toContain('Grants⟨U+00A0⟩access')
  expect(container.textContent).toContain('fs:write:/tmp/⟨U+202E⟩file')

  const confirmBtn = buttonNamed(container, 'Confirm')!
  expect(confirmBtn.getAttribute('aria-disabled')).toBe('true')
  await click(confirmBtn)
  expect(responses).toHaveLength(0)

  // Back works immediately without waiting for settle; Deny also works at once.
  await click(buttonNamed(container, 'Back')!)
  await waitFor(() => buttonNamed(container, 'Deny'))
  await click(buttonNamed(container, 'Deny')!)
  expect(responses).toEqual([{ optionId: 'deny' }])
})

test('ToolFallback keeps ordinary approval text unchanged and allows once settled', async () => {
  const responses: ToolApprovalResponse[] = []
  const { container } = await render(
    <Harness
      toolName="read_file"
      argsText='{"path":"notes/today.md"}'
      approval={{
        id: 'ap-2',
        prompt: 'Read notes/today.md?',
      }}
      respondToApproval={async (response) => {
        responses.push(response)
      }}
    />,
  )

  expect(container.textContent).toContain('Read file')
  expect(container.textContent).toContain('{"path":"notes/today.md"}')
  expect(container.textContent).toContain('Read notes/today.md?')
  expect(container.textContent).not.toContain('⟨U+')

  const allowBtn = buttonNamed(container, 'Allow')!
  await waitFor(() => allowBtn.getAttribute('aria-disabled') !== 'true')
  await click(allowBtn)
  expect(responses).toEqual([{ approved: true }])
})
