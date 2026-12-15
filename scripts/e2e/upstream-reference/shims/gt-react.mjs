// SOURCING: none — stands in for gt-react in the upstream reference harness. The upstream component asks
// useGT() for a tagged template whose holes are one-key objects (`${{ additions }}`); the source-language
// string is those values in place, which is what the untranslated app shows. No translation runtime loads.
export function useGT() {
  return (strings, ...values) =>
    strings.reduce((out, s, i) => {
      const v = values[i - 1]
      return out + (v && typeof v === 'object' ? Object.values(v)[0] : v) + s
    })
}
