/** Escape sequences, which take no columns on the screen. */
// eslint-disable-next-line no-control-regex
export const ESCAPES =
  /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/** A command a call ran, and what it printed: stderr apart when the result keeps it apart. */
export interface CommandRun {
  command: string
  stdout: string
  stderr: string
  exitCode: number | undefined
}

/**
 * What the copy takes: the command on its prompt's line and what it printed,
 * as plain text, the way a terminal's own selection reads. A command that
 * printed nothing is copied bare, ready to run.
 */
export function copiedText({
  command,
  stdout,
  stderr,
}: Pick<CommandRun, 'command' | 'stdout' | 'stderr'>) {
  const printed = [stdout, stderr]
    .map((text) => text.replace(ESCAPES, '').replace(/[\r\n]+$/, ''))
    .filter((text) => text !== '')
  return printed.length === 0
    ? command
    : [`$ ${command}`, ...printed].join('\n')
}

/** Whether it printed anything a terminal shows (the crate's `has_output`). */
export const printedAnything = ({
  stdout,
  stderr,
}: Pick<CommandRun, 'stdout' | 'stderr'>) =>
  [stdout, stderr].some((text) => text.replace(/[\r\n]+$/, '') !== '')

type Json = Record<string, unknown>
const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined
/** An exit code, which the crate reads as an i32: anything else would lose the whole call. */
const num = (value: unknown): number | undefined =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= -(2 ** 31) &&
  value < 2 ** 31
    ? value
    : undefined
/** The text of a result's `content` entries, as an MCP tool returns what it printed. */
const contentText = (value: unknown): string | undefined =>
  Array.isArray(value)
    ? value
        .map(object)
        .flatMap((entry) =>
          entry.type === 'text' && typeof entry.text === 'string'
            ? [entry.text]
            : [],
        )
        .join('\n')
    : undefined

/** The command a call runs, read from the `command` its arguments carry; none when it carries none. */
export function readCommand(
  args: unknown,
  result: unknown,
): CommandRun | undefined {
  const given = object(args).command ?? object(args).cmd
  const command = Array.isArray(given)
    ? given.filter((word) => typeof word === 'string').join(' ')
    : str(given)
  if (!command) return undefined
  const fields = object(result)
  const printed =
    typeof result === 'string'
      ? result
      : (fields.stdout ??
        fields.output ??
        fields.text ??
        contentText(fields.content))
  return {
    command,
    stdout: str(printed) ?? '',
    stderr: str(fields.stderr) ?? '',
    exitCode: num(fields.exitCode ?? fields.exit_code ?? fields.code),
  }
}

/**
 * The command a host call runs, as its `theorem-host_call` part carries it:
 * the server rewrites the part with what the command has printed so far while
 * it runs, and with how it ended once it has. None for any other call.
 */
export function readHostCommand(call: unknown): CommandRun | undefined {
  const terminal = object(object(call).terminal)
  const command = str(terminal.command)
  if (!command) return undefined
  return {
    command,
    stdout: typeof terminal.stdout === 'string' ? terminal.stdout : '',
    stderr: typeof terminal.stderr === 'string' ? terminal.stderr : '',
    exitCode: num(terminal.exitCode),
  }
}
