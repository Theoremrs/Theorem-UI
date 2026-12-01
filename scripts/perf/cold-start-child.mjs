// One cold start, measured in a fresh process: what a server or a worker pays
// before the first edit is visible. Run by scripts/perf/loro-cold-start.ts, which
// spawns it once per repetition so nothing is warm.
//
//   <bun|node> scripts/perf/cold-start-child.mjs <loro-crdt module entry>
const started = performance.now()
const loro = await import(process.argv[2])
const imported = performance.now()

// The first transaction: a document, one block with text, a commit and the
// snapshot a caller stores. This is the cheapest real use of the library.
const doc = new loro.LoroDoc()
doc.setPeerId(1)
const tree = doc.getTree('blocks')
const block = tree.createNode()
doc.getMap(`attrs:${block.id}`).set('kind', 'paragraph')
doc.getText(`text:${block.id}`).insert(0, 'cold start')
doc.commit()
const snapshot = doc.export({ mode: 'snapshot' })
const firstTransaction = performance.now()

console.log(
  JSON.stringify({
    importMs: imported - started,
    firstTransactionMs: firstTransaction - imported,
    totalMs: firstTransaction - started,
    snapshotBytes: snapshot.length,
  }),
)
