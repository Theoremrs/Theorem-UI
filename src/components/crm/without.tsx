// SOURCING: the Index view `default:without:<kind>:<id>` over ./fork-compare; zustand remembers the name the person clicked, so no id is shown for it
import { create } from 'zustand'
import { ForkCompare } from './fork-compare'

export interface WithoutSubject {
  kind: 'issue' | 'person' | 'source'
  id: string
  /** What the person knows it as. */
  name: string
}

const useSubject = create<{ names: Record<string, string> }>(() => ({
  names: {},
}))

/** Keeps the subject's name, and gives the part of the view id that names it. */
export function subjectRef({ kind, id, name }: WithoutSubject): string {
  const ref = `${kind}:${id}`
  useSubject.setState(({ names }) => ({ names: { ...names, [ref]: name } }))
  return ref
}

const UNNAMED: Record<WithoutSubject['kind'], string> = {
  issue: 'this belief',
  person: 'this person',
  source: 'this source',
}

export function WithoutView({
  subject,
  activeThreadKey,
}: {
  subject: string
  activeThreadKey?: string
}) {
  const named = useSubject((s) => s.names[subject])
  const at = subject.indexOf(':')
  const kind = subject.slice(0, at) as WithoutSubject['kind']
  const id = subject.slice(at + 1)
  return (
    <ForkCompare
      key={subject}
      heldKey={`fork:${subject}`}
      activeThreadKey={activeThreadKey}
      subjectName={named ?? UNNAMED[kind]}
      defaultExcludeIssueKey={kind === 'issue' ? id : ''}
      defaultExcludePersonId={kind === 'person' ? id : ''}
      defaultExcludeSourceId={kind === 'source' ? id : ''}
    />
  )
}
