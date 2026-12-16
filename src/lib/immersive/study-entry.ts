// Public presentation only. Never take an identity, prompt or command from a link.
export function studyEntry(hash: string): string | undefined {
  if (hash === '#tour=v1') return 'tour'
  const match = /^#study=v1,7,([0-9]{3}),([0-9]{2})$/.exec(hash)
  if (!match || match[0] !== hash) return undefined
  const [az, el] = [Number(match[1]), Number(match[2])]
  return az >= 285 && az <= 345 && el >= 24 && el <= 48
    ? hash.slice(7)
    : undefined
}
