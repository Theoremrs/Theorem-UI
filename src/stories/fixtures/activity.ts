// SOURCING: none: one question and the reply to it in each state the activity line has, in the SDK's own message shape.
import type { Theorem } from '@/lib/theorem/client'
import libraryReads from './library-read-turn.json'

export const ACTIVITY_STATES = [
  'working',
  'approval',
  'finished',
  'stopped',
  'unfinished',
] as const

export type ActivityState = (typeof ACTIVITY_STATES)[number]

const ASKED_AT = Date.UTC(2026, 10, 10, 15)

const message = (
  messageId: string,
  role: Theorem.MessageRole,
  createdAtMs: number,
  parts: Theorem.StoredPart[],
): Theorem.Message => ({
  schema: 'theorem.chat.message.v1',
  messageId,
  tenantId: 'story',
  threadId: 'thread-activity',
  originBranchId: 'branch-main',
  role,
  parts,
  createdAtMs,
})

const said = (partId: string, text: string): Theorem.StoredPart => ({
  partId,
  type: 'text',
  payload: { text },
})

const step = (
  partId: string,
  label: string,
  status: string,
): Theorem.StoredPart => ({
  partId,
  type: 'progress',
  payload: { label, status },
})

const call = (
  toolCallId: string,
  toolName: string,
  safeArguments: Record<string, unknown>,
): Theorem.StoredPart => ({
  partId: `${toolCallId}-call`,
  type: 'tool_call',
  payload: { toolCallId, toolName, safeArguments },
})

const result = (
  toolCallId: string,
  safeOutput: Record<string, unknown>,
): Theorem.StoredPart => ({
  partId: `${toolCallId}-result`,
  type: 'tool_result',
  payload: { toolCallId, status: 'complete', safeOutput },
})

/** The question, then the reply that arrived 42 seconds later, as far as it got in `state`. */
export function activityMessages(
  state: ActivityState,
  risk = 'medium',
): Theorem.Message[] {
  const live = state === 'working' || state === 'approval'
  const build = { command: 'bun run build:examples' }
  return [
    message('activity-ask', 'user', ASKED_AT, [
      said('activity-ask-text', 'Which of the gallery examples still build?'),
    ]),
    message('activity-answer', 'assistant', ASKED_AT + 42_000, [
      step('activity-step-read', 'Reading the gallery', 'complete'),
      {
        partId: 'activity-reasoning',
        type: 'reasoning',
        payload: {
          text: 'Each example names its entry file, so building them one at a time shows which still resolve.',
        },
      },
      call('activity-search', 'web_search', {
        query: 'vite 8 breaking changes',
      }),
      result('activity-search', {
        query: 'vite 8 breaking changes',
        hits: [],
      }),
      step(
        'activity-step-check',
        'Checking the examples',
        live ? 'running' : state === 'unfinished' ? 'failed' : 'complete',
      ),
      call('activity-build', 'bash', build),
      ...(state === 'approval'
        ? [
            {
              partId: 'activity-approval',
              type: 'tool_approval',
              payload: {
                approvalId: 'approval-build',
                toolCallId: 'activity-build',
                toolName: 'bash',
                summary: 'Allow bash to build the examples?',
                risk,
                status: 'requires_action',
              },
            } satisfies Theorem.StoredPart,
          ]
        : state === 'working'
          ? []
          : [result('activity-build', { exitCode: 0, built: 11, failed: 1 })]),
      ...(state === 'finished'
        ? [
            said(
              'activity-answer-text',
              'Eleven of the twelve build. The map example imports a tile helper that moved.',
            ),
          ]
        : []),
    ]),
  ]
}

const hostCall = (name: string, state: string): Theorem.StoredPart => ({
  partId: `pill-${name}`,
  type: 'host_call',
  payload: { name, effect: 'read', state },
})

/** A reply still at work whose program called host functions: two done, one failed, one running. */
export function toolPillMessages(): Theorem.Message[] {
  return [
    message('pills-ask', 'user', ASKED_AT, [
      said('pills-ask-text', 'What did we decide about graph memory?'),
    ]),
    message('pills-answer', 'assistant', ASKED_AT + 9_000, [
      hostCall('search_memory', 'resolved'),
      hostCall('search_history', 'resolved'),
      hostCall('kit_gesture', 'failed'),
      hostCall('read_document', 'pending'),
    ]),
  ]
}

const FENCE = '```'

/** A finished reply with a diff, a file named by its fence, a command and plain text. */
export function codeBlockMessages(): Theorem.Message[] {
  const reply = [
    "The scroll guard lives in the command's grid, so the change is one line:",
    '',
    `${FENCE}diff`,
    'diff --git a/terminal/src/command.rs b/terminal/src/command.rs',
    '--- a/terminal/src/command.rs',
    '+++ b/terminal/src/command.rs',
    '@@ -118,7 +118,8 @@ impl CommandGrid {',
    '     pub fn scroll(&mut self, lines: i32) {',
    '         let max = self.rows.len().saturating_sub(self.height);',
    '-        self.top = (self.top as i32 + lines).clamp(0, max as i32) as usize;',
    '+        let top = (self.top as i32 + lines).clamp(0, max as i32) as usize;',
    '+        self.top = top;',
    ' \tself.dirty = true;',
    '     }',
    ' }',
    FENCE,
    '',
    'The handle that reads it, with a long line that wraps under its own indentation:',
    '',
    `${FENCE}ts title="src/components/terminal/command-terminal.tsx"`,
    "export function canScroll(handle: CommandHandle, direction: 'up' | 'down'): boolean {",
    '  if (!handle.ready) return false',
    "  return direction === 'up' ? handle.top() > 0 : handle.top() + handle.height() < handle.rows() // the grid's own count, not the DOM's",
    '}',
    FENCE,
    '',
    'And to run it:',
    '',
    `${FENCE}sh`,
    'bun test src/components/terminal',
    FENCE,
    '',
    FENCE,
    'plain text with no language',
    FENCE,
  ].join('\n')
  return [
    message('code-ask', 'user', ASKED_AT, [
      said('code-ask-text', 'Why does the terminal stop scrolling at the end?'),
    ]),
    message('code-answer', 'assistant', ASKED_AT + 9_000, [
      said('code-answer-text', reply),
    ]),
  ]
}

/** A finished reply that searched, then checked the App it wrote and found two problems. */
export function appCheckMessages(): Theorem.Message[] {
  return [
    message('check-ask', 'user', ASKED_AT, [
      said('check-ask-text', 'Add a total row to the budget App.'),
    ]),
    message('check-answer', 'assistant', ASKED_AT + 9_000, [
      hostCall('search_library', 'resolved'),
      {
        partId: 'check-app',
        type: 'client_operation',
        payload: {
          operation: 'app.check',
          state: 'answered',
          receipt: {
            outcome: 'applied',
            result: {
              built: true,
              omitted: 0,
              problems: [
                {
                  kind: 'type',
                  file: 'App.tsx',
                  line: 42,
                  message: "Property 'total' does not exist on type 'Row'.",
                },
                {
                  kind: 'type',
                  file: 'rows.ts',
                  line: 7,
                  message: "Type 'string' is not assignable to type 'number'.",
                },
              ],
            },
          },
        },
      },
      said(
        'check-answer-text',
        'The total row is in, with two type problems left to fix.',
      ),
    ]),
  ]
}

export const TRANSCRIPT_STATES = ['finished', 'live', 'approval'] as const
export type TranscriptState = (typeof TRANSCRIPT_STATES)[number]

const ran = (
  id: string,
  command: string,
  stdout: string,
  exitCode: number | null = 0,
  stderr = '',
): Theorem.StoredPart => ({
  partId: id,
  type: 'host_call',
  payload: {
    partId: id,
    name: 'terminal',
    effect: 'execute',
    invocationId: `run-${id}`,
    operationRole: 'logical_action',
    state:
      exitCode === null ? 'pending' : exitCode === 0 ? 'resolved' : 'failed',
    workspaceId: 'ws-parser',
    terminal: {
      command,
      cwd: '/work/dates',
      stdout,
      stderr,
      exitCode,
      sessionId: 'sess-parser',
    },
  },
})

const PYTEST = `============================= test session starts ==============================
platform darwin -- Python 3.13.1, pytest-8.3.4, pluggy-1.5.0
rootdir: /work/dates
configfile: pyproject.toml
collected 184 items

tests/test_parse.py ........................................F..........  [ 28%]
tests/test_zones.py ....................................................  [ 56%]
tests/test_format.py ...............................................      [ 82%]
tests/test_ranges.py ................................                     [100%]

=================================== FAILURES ===================================
______________________ test_offset_without_colon[+0530] ________________________
E       AssertionError: assert datetime.timedelta(seconds=19800) == datetime.timedelta(seconds=18000)
tests/test_parse.py:88: AssertionError
=========================== short test summary info ============================
FAILED tests/test_parse.py::test_offset_without_colon[+0530]
======================== 1 failed, 183 passed in 2.41s =========================
`

/**
 * A long piece of work in a repository: the agent says what it is about to
 * do, runs commands, and says the next thing. Eight commands between six
 * lines of prose, which used to be eight terminals in the reply.
 */
export function transcriptMessages(
  state: TranscriptState = 'finished',
): Theorem.Message[] {
  // As the run records a call it has to ask about: the call, then the
  // question that gates it, which says the command since the call has not run.
  const install = 'python -m pip install --quiet --editable ".[test]"'
  const hash = { argumentsHash: 'c7d1', redacted: true }
  const gate = (status: string): Theorem.StoredPart => ({
    partId: 'tr-install-gate',
    type: 'tool_call',
    payload: {
      toolCallId: 'tr-install',
      toolName: 'terminal',
      status,
      safeArguments: hash,
      argumentsText: `${install}\n\nIt also asks for network access to pypi.org, files.pythonhosted.org.`,
      gatesInvocationId: 'run-tr-install-call',
    },
  })
  const asked = (
    status: string,
    more: Record<string, unknown> = {},
  ): Theorem.StoredPart => ({
    partId: 'tr-install-approval',
    type: 'tool_approval',
    payload: {
      approvalId: 'approval-install',
      toolCallId: 'tr-install',
      toolName: 'terminal',
      summary: 'Allow terminal to continue?',
      risk: 'provider_declared',
      status,
      ...more,
    },
  })
  const upToInstall: Theorem.StoredPart[] = [
    said('tr-1', "I'll look at the parser and the test that fails first."),
    ran('tr-status', 'git status --short && git log --oneline -3', ' M pyproject.toml\n4c1f0a2 Parse week dates\n90be7d1 Split zones from offsets\n17aa03c Add ranges\n'),
    ran('tr-grep', 'grep -rn "offset" src/dates/parse.py | head -20', 'src/dates/parse.py:41:OFFSET = re.compile(r"([+-])(\\d{2}):?(\\d{2})?")\nsrc/dates/parse.py:97:    sign, hours, minutes = match.groups()\nsrc/dates/parse.py:98:    offset = timedelta(hours=int(hours))\n'),
    said('tr-2', 'The pattern reads the minutes and nothing uses them. I need the test dependencies to confirm it.'),
  ]
  if (state === 'approval')
    return transcript([
      ...upToInstall,
      {
        partId: 'tr-install-call',
        type: 'host_call',
        payload: {
          partId: 'tr-install-call',
          name: 'terminal',
          effect: 'execute',
          state: 'pending',
          invocationId: 'run-tr-install-call',
          operationRole: 'logical_action',
          safeArguments: hash,
        },
      },
      gate('requires_action'),
      asked('requires_action'),
    ])
  const rest: Theorem.StoredPart[] = [
    ...upToInstall,
    ran('tr-install-call', install, ''),
    gate('complete'),
    asked('complete', { approved: true, selectedOptionId: 'allow_once' }),
    ran('tr-test', 'python -m pytest', PYTEST, 1),
    said('tr-3', 'One failure, and it is the minutes. Fixing that line.'),
    ran(
      'tr-edit',
      `python - <<'PY'\nfrom pathlib import Path\npath = Path("src/dates/parse.py")\ntext = path.read_text()\ntext = text.replace("offset = timedelta(hours=int(hours))", "offset = timedelta(hours=int(hours), minutes=int(minutes or 0))")\npath.write_text(text)\nPY`,
      '',
    ),
  ]
  if (state === 'live')
    return transcript([
      ...rest,
      ran('tr-again', 'python -m pytest', PYTEST.split('\n').slice(0, 8).join('\n'), null),
    ])
  return transcript([
    ...rest,
    ran('tr-again', 'python -m pytest', PYTEST.split('=================================== FAILURES')[0]!.replace('F', '.') + '============================= 184 passed in 2.38s ==============================\n'),
    said('tr-4', 'Everything passes. A last look at the change.'),
    ran('tr-diff', 'git diff --stat', ' pyproject.toml       | 2 +-\n src/dates/parse.py   | 2 +-\n 2 files changed, 2 insertions(+), 2 deletions(-)\n'),
    said(
      'tr-answer',
      'Offsets written without a colon, such as `+0530`, now keep their minutes.\n\nThe pattern already matched them; `parse_offset` built the offset from the hours alone. The fix is one line in `src/dates/parse.py`, and all 184 tests pass. `pyproject.toml` was already changed before I started, so I left it as it was.',
    ),
  ])
}

const transcript = (parts: Theorem.StoredPart[]): Theorem.Message[] => [
  message('tr-ask', 'user', ASKED_AT, [
    said('tr-ask-text', 'Why does +0530 parse as five hours?'),
  ]),
  message('tr-reply', 'assistant', ASKED_AT + 96_000, parts),
]

/** The same work as it arrives: `step` parts of the finished reply, its last command still printing. */
export function transcriptUpTo(step: number): {
  messages: Theorem.Message[]
  done: boolean
} {
  const messages = transcriptMessages()
  const reply = messages[1]!
  // A command prints over four steps, then settles.
  const frames = reply.parts.flatMap((part) => {
    const payload = part.payload as Record<string, unknown>
    const terminal = payload.terminal as { stdout: string } | undefined
    if (!terminal) return [part]
    const lines = terminal.stdout.split('\n')
    return [1, 2, 3, 4].map((quarter) =>
      quarter === 4
        ? part
        : {
            ...part,
            payload: {
              ...payload,
              state: 'pending',
              terminal: {
                ...terminal,
                stdout: lines
                  .slice(0, Math.floor((lines.length * quarter) / 4))
                  .join('\n'),
                exitCode: null,
              },
            },
          },
    )
  })
  const parts = new Map(
    frames.slice(0, step).map((part) => [part.partId, part]),
  )
  return {
    messages: [messages[0]!, { ...reply, parts: [...parts.values()] }],
    done: step >= frames.length,
  }
}

/**
 * A turn that read 9 library files in 13 reads, as the engine recorded it
 * (`library_read_flow_tests` in rustyred-thg-server writes the file). Its 45
 * steps used to be 45 rows.
 */
export function libraryReadMessages(): Theorem.Message[] {
  return [
    message('reads-ask', 'user', ASKED_AT, [
      said('reads-ask-text', 'Make a small 3D scene of a harbour.'),
    ]),
    message(
      'reads-reply',
      'assistant',
      ASKED_AT + 38_000,
      libraryReads,
    ),
  ]
}
