// SOURCING: none: one refusal vocabulary for the whole layer. A call that
// cannot be made says why with a code a caller may branch on, and everything
// said to a person goes through one message — never a string a caller matches.
export class Refused extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message)
    this.name = 'Refused'
  }
}

/** A refusal to make, with the code a caller branches on and the message it shows. */
export const refuse = (code: string, message: string, detail?: unknown) =>
  new Refused(code, message, detail)

/** What was refused, read from anything thrown. */
export interface Reason {
  code: string
  message: string
  detail?: unknown
}

/** A refusal read from a caught error, under a code of the reader's own when it is not a `Refused`. */
export function refusalReason(error: unknown, code: string): Reason {
  return error instanceof Refused
    ? reasonOf(error)
    : {
        code,
        message: error instanceof Error ? error.message : String(error),
      }
}

/** Why something was refused: the refusal's own code, or an unplanned failure's. */
export function reasonOf(error: unknown): Reason {
  if (error instanceof Refused)
    return {
      code: error.code,
      message: error.message,
      ...(error.detail !== undefined && { detail: error.detail }),
    }
  return {
    code: 'failed',
    message: error instanceof Error ? error.message : String(error),
  }
}
