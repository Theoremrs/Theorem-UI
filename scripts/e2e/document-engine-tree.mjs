// SOURCING: the canonical layout the engine writes (a `blocks` tree,
// `text:{TreeID}`, `attrs:{TreeID}`, the `theorem.trash` parking root), read
// two ways: the content outline the mounted rows already read, and the
// structural tree they compare peers against.
//
// The rows compare three things: the authority's canonical tree, and each
// peer's own presentation. The structural comparison is written down once here
// -- which blocks a document has, in what order, under which parent, and what
// would make the answer wrong (a block twice, a block under a parent it does not
// have, a cycle, two siblings claiming one position). It reads Loro documents
// and plain node lists only, so the rules can be checked without a browser
// (tests/document-engine-tree.test.mjs).

/**
 * Every content block of a canonical document, in order.
 *
 * The mounted rows' content read, kept as those rows already made it: a block is
 * content when it has text or any attribute at all. That is a SUPERSET of the
 * canonical walk's rule -- `DocSession::is_content_block` counts a block when its
 * text is non-empty or its attributes hold one of `kind`/`type`/`language`, and
 * that crate owns the list of kinds -- so this read may name a block the canonical
 * engine would not. It is used for the content claims ("this text is stored"),
 * never for a structural one: those use {@link nodeShapeOf}, which filters on
 * nothing and so cannot disagree about which blocks a tree has.
 */
export function outlineOf(doc) {
  const blocks = []
  const walk = (node, parent = null) => {
    const attrs = doc.getMap(`attrs:${node.id}`).toJSON()
    if ('theorem.trash' in attrs) return
    const text = doc.getText(`text:${node.id}`)
    const value = text.toString()
    if (value.length > 0 || Object.keys(attrs).length > 0)
      blocks.push({
        id: node.id,
        parent,
        kind: typeof attrs.kind === 'string' ? attrs.kind : 'paragraph',
        attrs,
        text: value,
        delta: text.toDelta(),
      })
    for (const child of node.children() ?? []) walk(child, node.id)
  }
  for (const root of doc.getTree('blocks').roots() ?? []) walk(root)
  return blocks
}

/**
 * Every visible node of a canonical document's block tree, in document order.
 *
 * No content filter at all, unlike {@link outlineOf}: a structural comparison
 * needs the parent a block actually has, and a parent may be a node that carries
 * no text and no attributes. Each node names its parent and its position among
 * that parent's visible children, so two peers and the authority can be compared
 * on identity, place and words without either side's reading of "content" in the
 * way.
 */
export function nodeShapeOf(doc) {
  const nodes = []
  /** The node, when it is visible: a parked one takes no position. */
  const visible = (node) => {
    const attrs = doc.getMap(`attrs:${node.id}`).toJSON()
    return 'theorem.trash' in attrs ? undefined : attrs
  }
  const walk = (node, parent, index) => {
    const attrs = visible(node)
    if (attrs === undefined) return
    nodes.push({
      id: node.id,
      parent,
      index,
      kind: typeof attrs.kind === 'string' ? attrs.kind : 'paragraph',
      text: doc.getText(`text:${node.id}`).toString(),
    })
    let at = 0
    for (const child of node.children() ?? []) {
      if (visible(child) === undefined) continue
      walk(child, node.id, at)
      at += 1
    }
  }
  let at = 0
  for (const root of doc.getTree('blocks').roots() ?? []) {
    if (visible(root) === undefined) continue
    walk(root, null, at)
    at += 1
  }
  return nodes
}

/**
 * The ids a canonical document keeps parked under its trash root.
 *
 * A deleted block is not gone: the product parks it, so it can be restored. That
 * makes "the delete happened" a structural claim -- the block's `TreeID` left the
 * visible tree and is under the parking root -- and not the same claim as "its
 * words are gone", which emptying a block also makes.
 */
export function parkedIdsOf(doc) {
  const ids = new Set()
  const walk = (node, parked) => {
    const attrs = doc.getMap(`attrs:${node.id}`).toJSON()
    const isParked = parked || 'theorem.trash' in attrs
    if (isParked) ids.add(node.id)
    for (const child of node.children() ?? []) walk(child, isParked)
  }
  for (const root of doc.getTree('blocks').roots() ?? []) walk(root, false)
  return ids
}

/** Words as a reader sees them: runs of whitespace are one space. */
const wordsOf = (text) => text.replace(/\s+/gu, ' ').trim()

/**
 * A tree as comparable lines: parent, position, id, kind, words.
 *
 * Ids and positions are held exactly -- a block is one block, in one place --
 * while the text is compared as words, because a presentation may draw spacing
 * of its own without the document having changed.
 */
export function shapeOf(nodes) {
  return nodes.map(
    (node) =>
      `${node.parent ?? '-'}/${node.index}|${node.id}|${node.kind}|${wordsOf(
        node.text ?? '',
      )}`,
  )
}

/**
 * What would make a tree wrong, as named problems.
 *
 * A tree has one of each block, every block under a parent it has, no block
 * under itself, no cycle, and one sibling per position: a move, a reparent and
 * a concurrent delete all have to leave that true. Order is not checked against
 * anything but itself -- two siblings cannot claim one index, and a parent's
 * children are numbered without a gap -- so the check says nothing about which
 * order is right, only that the answer is a tree.
 */
export function treeProblems(nodes) {
  const problems = []
  const ids = new Map()
  for (const node of nodes) ids.set(node.id, (ids.get(node.id) ?? 0) + 1)
  for (const [id, count] of ids)
    if (count > 1) problems.push(`${count} nodes share the id ${id}`)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const node of nodes) {
    if (node.parent === node.id) problems.push(`${node.id} is its own parent`)
    if (node.parent !== null && !byId.has(node.parent))
      problems.push(
        `${node.id} is under ${node.parent}, which is not in the tree`,
      )
  }
  for (const node of nodes) {
    const seen = new Set([node.id])
    let parent = node.parent === node.id ? null : node.parent
    while (parent !== null) {
      if (seen.has(parent)) {
        problems.push(`${node.id} is in a cycle through ${parent}`)
        break
      }
      seen.add(parent)
      parent = byId.get(parent)?.parent ?? null
    }
  }
  const groups = new Map()
  for (const node of nodes) {
    const key = node.parent ?? '-'
    const group = groups.get(key) ?? []
    group.push(node)
    groups.set(key, group)
  }
  for (const [parent, group] of groups) {
    const positions = new Set()
    for (const node of group) {
      if (positions.has(node.index))
        problems.push(
          `${node.id} shares position ${node.index} under ${parent}`,
        )
      positions.add(node.index)
    }
    for (let at = 0; at < group.length; at += 1)
      if (!positions.has(at))
        problems.push(`position ${at} under ${parent} is empty`)
  }
  return problems
}

/**
 * A peer's presentation as the same node list, run inside the page.
 *
 * Each block names itself by its durable id (`data-block-id`), and its parent by
 * the children region that holds it (`data-block-children`, the binding's own
 * attribute), so a level's blocks are read from the view that draws them.
 * Self-contained because a browser evaluates it, not this module.
 */
export function drawnNodes(elements) {
  const parentOf = (element) => {
    const region = element.closest('[data-block-children]')
    return region === null ? null : region.getAttribute('data-block-children')
  }
  const counts = new Map()
  const nodes = []
  for (const element of elements) {
    const id = element.getAttribute('data-block-id')
    if (id === null) continue
    const parent = parentOf(element)
    const key = parent ?? '-'
    const index = counts.get(key) ?? 0
    counts.set(key, index + 1)
    nodes.push({
      id,
      parent,
      index,
      kind: element.getAttribute('data-kind') ?? '',
      text: element.textContent ?? '',
    })
  }
  return nodes
}
