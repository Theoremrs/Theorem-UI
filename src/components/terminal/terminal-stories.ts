// SOURCING: none — committed fixtures for the terminal's stories, built through snapshotOf so a story draws exactly what a live thread would; the thread shape is assistant-ui's ThreadMessage
//
// Each story is one deterministic terminal state: a fixed thread, a fixed
// outbox, a fixed run state. The story route mounts the real WASM terminal on
// it; nothing reaches Theorem.
import { snapshotOf } from './terminal-transcript'
import type { Outgoing } from './terminal-transcript'
import type { ThreadMessage } from '@assistant-ui/react'

type Part = Record<string, unknown>

function message(
  id: string,
  role: 'user' | 'assistant',
  content: Part[],
  running = false,
): ThreadMessage {
  return {
    id,
    role,
    content,
    ...(role === 'user' && { attachments: [] }),
    createdAt: new Date(0),
    metadata: { custom: { theoremRunId: 'story-run' } },
    status: running
      ? { type: 'running' }
      : { type: 'complete', reason: 'stop' },
  } as unknown as ThreadMessage
}

function tool(
  id: string,
  toolName: string,
  args: Record<string, unknown>,
  result?: string,
) {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args,
    argsText: JSON.stringify(args),
    result,
  }
}

function data(name: string, payload: Record<string, unknown>) {
  return { type: 'data', name: `theorem-${name}`, data: payload }
}

function input(inputId: string, text: string, status: string, reason?: string) {
  return {
    type: 'data',
    name: 'theorem-user_input',
    data: {
      type: 'user_input',
      partId: `part-${inputId}`,
      inputId,
      text,
      status,
      reason,
    },
  }
}

const text = (value: string) => ({ type: 'text', text: value })
const reasoning = (value: string) => ({ type: 'reasoning', text: value })

/** A tool call that waits on the person's answer, as the SDK keeps it on the part. */
function asking(id: string, toolName: string, args: Record<string, unknown>) {
  return {
    ...tool(id, toolName, args),
    artifact: {
      theoremApproval: {
        approvalId: `approval-${id}`,
        toolCallId: id,
        toolName,
        summary: `Allow ${toolName} to run ${String(Object.values(args)[0])}?`,
        status: 'requires_action',
        options: [
          { optionId: 'allow', kind: 'allow_once' },
          { optionId: 'deny', kind: 'reject_once' },
        ],
      },
    },
  }
}

export type TerminalStory = {
  id: string
  title: string
  /** What the story pins down, for whoever reads the collage. */
  claim: string
  messages: ThreadMessage[]
  outbox: Outgoing[]
  running: boolean
  /** Keys the oracle presses after the story draws, as Playwright names them. */
  keys?: string[]
  /** References waiting on the prompt, as the terminal labels them. */
  references?: string[]
  /** Text the oracle clicks after the story draws; the story records the action. */
  click?: string
}

const PROGRAM = [
  "hits = search_code(query='parse_header')",
  'for hit in hits[:2]:',
  '    source = read_file(path=hit.path)',
  "    if 'trim_end_matches' in source:",
  "        print(hit.path, 'keeps a trailing comma')",
  "{'checked': len(hits)}",
].join('\n')

const PARSER = [
  'pub fn fields(line: &str) -> Vec<&str> {',
  "    let trimmed = line.trim_end_matches(',');",
  '    trimmed',
  "        .split(',')",
  '        .map(|field| field.trim())',
  '        .collect()',
  '}',
].join('\n')

const EDIT = [
  '--- a/src/parser.rs',
  '+++ b/src/parser.rs',
  '@@ -1,7 +1,7 @@',
  ' pub fn fields(line: &str) -> Vec<&str> {',
  "-    let trimmed = line.trim_end_matches(',');",
  "+    let trimmed = line.strip_suffix(',').unwrap_or(line);",
  '     trimmed',
  "         .split(',')",
  '-        .map(|field| field.trim())',
  '+        .map(str::trim)',
  '         .collect()',
  ' }',
  '@@ -13,5 +13,6 @@ mod tests {',
  '     #[test]',
  '     fn keeps_the_empty_last_field() {',
  '-        assert_eq!(fields("a,b,,"), vec!["a", "b"]);',
  '+        assert_eq!(fields("a,b,,"), vec!["a", "b", ""]);',
  '+        assert_eq!(fields("a,b"), vec!["a", "b"]);',
  '     }',
  ' }',
].join('\n')

const TOUR_ANSWER = [
  '## Terminal crate: a tour',
  '',
  '### 1. What it does',
  '',
  "The terminal crate draws the agent's transcript with **Ratatui** on Ratzilla's DOM backend, compiled to WebAssembly. React owns the run and pushes each snapshot in as JSON; the crate edits the prompt and hands actions back.",
  '',
  '### 2. Main flow (React to grid)',
  '',
  '1. **Snapshot**: `snapshotOf()` turns the thread into JSON and calls `push()`',
  '2. **Build**: `Session::build()` lays out every message as lines, once per width and palette',
  '3. **Draw**: the frame loop paints the visible rows into the cell grid',
  "4. **Keys**: `TerminalHandle` takes keys, paste and wheel from React's container",
  '5. **Actions**: submit, approve and open go back to React as JSON',
  '',
  '### 3. Five most important files',
  '',
  '| File | Role |',
  '| --- | --- |',
  '| `terminal/src/lib.rs` | The session, the transcript build, tool rows and the frame loop |',
  '| `terminal/src/blocks.rs` | Folded activity, thinking headers, the running block and code blocks |',
  '| `terminal-roles.ts` | The role contract `set_palette` reads, checked for contrast |',
  '| `terminal-transcript.ts` | The thread as the terminal draws it, approvals included |',
  '| `terminal-screen.tsx` | Mounts the WebAssembly and forwards keys and actions |',
  '',
  '### 4. Three things to know first',
  '',
  '- **Rebuilds are cached**: the transcript rebuilds only when the snapshot, the width or the palette changes.',
  "- **Every word is spelled out**: a control character in a tool's arguments cannot dress up an approval.",
  '- **Colours are roles**: the crate picks no colour; the page sends the whole contract.',
].join('\n')

/** A finished answer laid out the way the pi reference's is: thinking, reads, headings, a table. */
function tour(): ThreadMessage[] {
  return [
    message('u1', 'user', [
      text(
        'Give me a tour of the terminal crate: what it does, the main flow, the five most important files, and three things to know before changing it.',
      ),
    ]),
    message('a1', 'assistant', [
      reasoning(
        [
          "I have read the crate's entry point and the module that draws the transcript. Let me check how the page sends the palette before I answer.",
          '',
          'The person wants:',
          '1. What the crate does, in two sentences.',
          '2. The main flow from React to the grid, in five bullets or fewer.',
          '3. A compact table of the five most important files.',
          '4. Three things to know before changing it.',
        ].join('\n'),
      ),
      tool('t1', 'read_file', { path: 'terminal/src/lib.rs' }, PARSER),
      tool('t2', 'read_file', { path: 'terminal/src/blocks.rs' }, PARSER),
      tool(
        't3',
        'read_file',
        { path: 'src/components/terminal/terminal-roles.ts' },
        PARSER,
      ),
      reasoning('I have what I need. A tight answer, under 350 words.'),
      text(TOUR_ANSWER),
    ]),
  ]
}

/** A turn that edits code, then waits on the person before it runs the tests. */
function working(): ThreadMessage[] {
  return [
    message('u1', 'user', [text('Fix the parser test and run it.')]),
    message(
      'a1',
      'assistant',
      [
        reasoning(
          'The test expects the empty last field. The guard trims every trailing comma, so it drops it.',
        ),
        tool('w1', 'read_file', { path: 'src/parser.rs' }, PARSER),
        tool('w2', 'edit_file', { path: 'src/parser.rs' }, EDIT),
        asking('w3', 'bash', { command: 'cargo test -p parser' }),
      ],
      true,
    ),
  ]
}

/** A run that has done some work and is writing up what it found. */
function activity(): ThreadMessage[] {
  return [
    message('u1', 'user', [text('Why does the parser drop the last field?')]),
    message(
      'a1',
      'assistant',
      [
        data('program', { source: PROGRAM, streaming: false }),
        data('host_call', {
          name: 'search_code',
          effect: 'read',
          state: 'succeeded',
        }),
        data('host_call', {
          name: 'read_file',
          effect: 'read',
          state: 'succeeded',
        }),
        data('host_call', {
          name: 'read_file',
          effect: 'read',
          state: 'succeeded',
        }),
        tool('c1', 'read_file', { path: 'src/parser.rs' }, PARSER),
        tool('c2', 'edit_file', { path: 'src/parser.rs' }, EDIT),
        data('progress', { label: 'Writing up the fix', status: 'running' }),
        text(
          'It trims every trailing comma, so a line ending in an empty field loses it. The fix keeps',
        ),
      ],
      true,
    ),
  ]
}

export const TERMINAL_STORIES: TerminalStory[] = [
  {
    id: 'terminal-input-states',
    title: 'Sending while the agent works',
    claim:
      'Words sent mid-run show where the run took them in, and each one not yet taken says how far it got.',
    running: true,
    messages: [
      message('u1', 'user', [text('Fix the failing parser test')]),
      message(
        'a1',
        'assistant',
        [
          tool('c1', 'search_code', { query: 'parse_header' }, 'found 3'),
          input('in-1', 'skip the docs folder', 'delivered'),
          tool('c2', 'read_file', { path: 'src/parser.rs' }, 'ok'),
          text(
            'The header parser drops the last field when the line has no trailing comma.',
          ),
          tool('c3', 'run_tests', { filter: 'parser' }),
        ],
        true,
      ),
    ],
    outbox: [
      {
        id: 'o1',
        text: 'skip the docs folder',
        state: 'sent',
        inputId: 'in-1',
      },
      {
        id: 'o2',
        text: 'and keep the old error message',
        state: 'sent',
        inputId: 'in-2',
      },
      { id: 'o3', text: 'also check the CSV path', state: 'sending' },
      { id: 'o4', text: 'rename the flag too', state: 'next' },
      {
        id: 'o5',
        text: 'one more thing',
        state: 'failed',
        error: 'Sign in to continue.',
      },
    ],
  },
  {
    id: 'terminal-code',
    title: 'Highlighted code and diffs',
    claim:
      "Fenced code in an answer draws in the palette's dark code colours (GitHub Dark, Vitesse Dark in Vitesse). A diff keeps each line's syntax, tints its removed and added rows, and brightens the words a changed line swapped.",
    running: false,
    messages: [
      message('u1', 'user', [text('Show me the fix')]),
      message('a1', 'assistant', [
        text(
          [
            'The guard was inverted. In `src/parser.rs`:',
            '',
            '```rust',
            '// Keep the last field even without a trailing comma.',
            'pub fn fields(line: &str) -> Vec<&str> {',
            "    let trimmed = line.strip_suffix(',').unwrap_or(line);",
            "    trimmed.split(',').map(str::trim).collect()",
            '}',
            '```',
            '',
            'The change:',
            '',
            '```diff',
            '--- a/src/parser.rs',
            '+++ b/src/parser.rs',
            '@@ -12,3 +12,3 @@ pub fn fields(line: &str) -> Vec<&str> {',
            "-    let trimmed = line.trim_end_matches(',');",
            "+    let trimmed = line.strip_suffix(',').unwrap_or(line);",
            "     trimmed.split(',').map(str::trim).collect()",
            '```',
            '',
            'And the caller in TypeScript:',
            '',
            '```ts',
            'export const header = (line: string): string[] => fields(line, { strict: true })',
            '```',
          ].join('\n'),
        ),
      ]),
    ],
    outbox: [],
  },
  {
    id: 'terminal-reading',
    title: 'Headings, inline code and tool rows in an answer',
    claim:
      "Every heading level is bold in the heading colour, since all share one cell size. Inline code is sage on no band. Wrapped prose keeps the answer's inset, and a list item's wrapped rows hang under its words. Prose and tool rows sit one blank row apart, consecutive tool rows stay together, and a file a tool row opens reads in sage, underlined.",
    running: false,
    messages: [
      message('u1', 'user', [text('Why does the parser drop the last field?')]),
      message('a1', 'assistant', [
        text(
          [
            '## The cause',
            '',
            'The header parser in `src/parser.rs` calls `trim_end_matches`, which strips every trailing comma rather than one, so a line that ends in an empty field loses that field before the split ever sees it.',
            '',
            '### Where it reads',
          ].join('\n'),
        ),
        tool('c1', 'read_file', { path: 'src/parser.rs' }, PARSER),
        tool('c2', 'edit_file', { path: 'src/parser.rs' }, EDIT),
        text(
          [
            '#### What changed',
            '',
            'It now uses `strip_suffix`, so exactly one comma goes and the empty last field stays.',
            '',
            '- The test covers a line that ends in an empty field and a line that ends in a word, so a header with a trailing comma keeps every one of its fields.',
            '- `split` still trims each field.',
          ].join('\n'),
        ),
      ]),
    ],
    outbox: [],
  },
  {
    id: 'terminal-activity',
    title: 'Compact activity while the agent writes',
    claim:
      'Finished work folds into compact rows (three or more tools as one line, a finished program as one row) while an edit keeps its row and shows what it changed, as Delta does, folded to its first lines with a count of the rest; the caret marks where the agent is writing; the status names what the run is doing.',
    running: true,
    messages: activity(),
    outbox: [],
  },
  {
    id: 'terminal-activity-expanded',
    title: 'Tool output shown with ctrl+o',
    claim:
      "ctrl+o unfolds the same transcript: every tool row, the program it ran, and each tool's output highlighted under its row (file content in its language, an edit as a diff).",
    running: true,
    messages: activity(),
    outbox: [],
    keys: ['Control+o'],
  },
  {
    id: 'terminal-transcript-tour',
    title: 'A finished answer with headings and a table',
    claim:
      "Thinking, tool calls, headings, lists and a table each read as their own kind of block, the way pi's terminal tells them apart, at the terminal's density.",
    running: false,
    messages: tour(),
    outbox: [],
  },
  {
    id: 'terminal-transcript-working',
    title: 'An edit, then a command that waits on approval',
    claim:
      'Thinking, a read, an edit with its diff and a command that waits on the person each read as their own kind of block.',
    running: true,
    messages: working(),
    outbox: [],
  },
  {
    id: 'terminal-program-streaming',
    title: 'Watching the agent type its program',
    claim:
      'The program the native agent is writing streams in as highlighted code, with the caret at the end of what has arrived.',
    running: true,
    messages: [
      message('u1', 'user', [
        text('Check every parser for the trailing comma bug'),
      ]),
      message(
        'a1',
        'assistant',
        [
          data('progress', { label: 'Writing a program', status: 'running' }),
          data('program', {
            source: PROGRAM.split('\n').slice(0, 4).join('\n'),
            streaming: true,
          }),
        ],
        true,
      ),
    ],
    outbox: [],
  },
  {
    id: 'terminal-references',
    title: 'Code rows open in the IDE; references ride the next turn',
    claim:
      "A tool row that names a file is a link: clicking it asks the IDE to open that file at the lines the tool read or changed. Lines sent from the editor's Add to chat wait over the prompt as references for the next turn, and backspace on an empty prompt drops the last one.",
    running: false,
    messages: [
      message('u1', 'user', [text('Why does the parser drop the last field?')]),
      message('a1', 'assistant', [
        tool(
          'c1',
          'read_file',
          { path: 'src/parser.rs', offset: 1, limit: 4 },
          PARSER,
        ),
        tool('c2', 'edit_file', { path: 'src/parser.rs' }, EDIT),
        text(
          'It trimmed every trailing comma, so a line ending in an empty field lost it. It now strips one.',
        ),
      ]),
    ],
    outbox: [],
    references: ['src/parser.rs:2-3', 'tests/parser.rs'],
    click: 'edit_file',
  },
]

/** A story's snapshot JSON, as the terminal session would hold it. */
export function storySnapshot(story: TerminalStory) {
  return snapshotOf(
    story.messages,
    story.running,
    'theorem',
    story.outbox,
    story.references,
  ).json
}
