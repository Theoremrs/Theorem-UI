// SOURCING: Mermaid diagram structural parser for CDF 1.3 (C13-11).
// Extracts diagram kind, title, node/edge counts, and a crisp human-readable
// summary + spoken narration so diagrams are described structurally rather
// than announced as "A block of code."

export interface MermaidDescription {
  kind: string
  title: string
  summary: string
  spokenText: string
  nodeCount: number
  edgeCount: number
}

interface ParsedEdge {
  from: string
  to: string
  label?: string
}

const FRONTMATTER_RE = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/
const INIT_DIRECTIVE_RE = /%%\{[\s\S]*?\}%%/g

function cleanLabel(raw: string): string {
  let text = raw.trim()
  // Strip outer quotes or markdown quote wrappers like "`label`" or "label"
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim()
  }
  if (text.startsWith('`') && text.endsWith('`')) {
    text = text.slice(1, -1).trim()
  }
  // Replace <br/> or HTML line breaks with spaces
  text = text.replace(/<br\s*\/?>/gi, ' ')
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
  text = text.replace(/\s+/g, ' ').trim()
  return text
}

function extractFrontmatterTitle(code: string): {
  title: string | undefined
  body: string
} {
  const match = FRONTMATTER_RE.exec(code)
  if (!match) return { title: undefined, body: code }
  const yaml = match[1] ?? ''
  const titleMatch = /^\s*title\s*:\s*(.+)$/m.exec(yaml)
  return {
    title: titleMatch?.[1] ? cleanLabel(titleMatch[1]) : undefined,
    body: code.slice(match[0].length),
  }
}

function preprocessLines(raw: string): {
  accTitle?: string
  accDescr?: string
  lines: string[]
} {
  const withoutInit = raw.replace(INIT_DIRECTIVE_RE, '')
  let accTitle: string | undefined
  let accDescr: string | undefined
  const lines: string[] = []
  let inMultiAccDescr = false
  const accDescrParts: string[] = []

  for (const rawLine of withoutInit.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('%%')) continue
    if (inMultiAccDescr) {
      const closeIdx = trimmed.indexOf('}')
      if (closeIdx >= 0) {
        const before = trimmed.slice(0, closeIdx).trim()
        if (before) accDescrParts.push(before)
        accDescr = cleanLabel(accDescrParts.join(' '))
        inMultiAccDescr = false
      } else {
        accDescrParts.push(trimmed)
      }
      continue
    }
    const accTitleMatch = /^accTitle\s*:\s*(.+)$/i.exec(trimmed)
    if (accTitleMatch?.[1]) {
      accTitle = cleanLabel(accTitleMatch[1])
      continue
    }
    const accDescrMulti = /^accDescr\s*\{(.*)$/i.exec(trimmed)
    if (accDescrMulti) {
      const rest = accDescrMulti[1] ?? ''
      const closeIdx = rest.indexOf('}')
      if (closeIdx >= 0) {
        accDescr = cleanLabel(rest.slice(0, closeIdx))
      } else {
        if (rest.trim()) accDescrParts.push(rest.trim())
        inMultiAccDescr = true
      }
      continue
    }
    const accDescrSingle = /^accDescr\s*:\s*(.+)$/i.exec(trimmed)
    if (accDescrSingle?.[1]) {
      accDescr = cleanLabel(accDescrSingle[1])
      continue
    }
    lines.push(trimmed)
  }

  return { accTitle, accDescr, lines }
}

/**
 * Extracts a node ID and display label from a Mermaid flowchart token such as
 * `A[Validate]`, `B("Resolve step")`, `C{Decision?}`, or bare `D`.
 */
function parseFlowchartNodeToken(
  token: string,
): { id: string; label?: string } | null {
  // Strip optional :::className suffix
  const stripped = token.trim().replace(/:::[A-Za-z0-9_-]+$/, '').trim()
  if (!stripped) return null

  // Match id followed by Mermaid shape delimiters
  const shapePatterns: RegExp[] = [
    /^([A-Za-z0-9_.-]+)\s*\(\(\(([\s\S]+?)\)\)\)$/,
    /^([A-Za-z0-9_.-]+)\s*\(\(([\s\S]+?)\)\)$/,
    /^([A-Za-z0-9_.-]+)\s*\(\[([\s\S]+?)\]\)$/,
    /^([A-Za-z0-9_.-]+)\s*\[\(([\s\S]+?)\)\]$/,
    /^([A-Za-z0-9_.-]+)\s*\[\[([\s\S]+?)\]\]$/,
    /^([A-Za-z0-9_.-]+)\s*\{\{([\s\S]+?)\}\}$/,
    /^([A-Za-z0-9_.-]+)\s*\[\/([\s\S]+?)\/\]$/,
    /^([A-Za-z0-9_.-]+)\s*\[\\([\s\S]+?)\\\]$/,
    /^([A-Za-z0-9_.-]+)\s*\[\/([\s\S]+?)\\\]$/,
    /^([A-Za-z0-9_.-]+)\s*\[\\([\s\S]+?)\/\]$/,
    /^([A-Za-z0-9_.-]+)\s*\[([\s\S]+?)\]$/,
    /^([A-Za-z0-9_.-]+)\s*\(([\s\S]+?)\)$/,
    /^([A-Za-z0-9_.-]+)\s*\{([\s\S]+?)\}$/,
    /^([A-Za-z0-9_.-]+)\s*>([\s\S]+?)\]$/,
  ]

  for (const pattern of shapePatterns) {
    const match = pattern.exec(stripped)
    if (match?.[1]) {
      const label = cleanLabel(match[2] ?? '')
      return { id: match[1], label: label || match[1] }
    }
  }

  // Bare node ID
  const bare = /^([A-Za-z0-9_.-]+)$/.exec(stripped)
  if (bare?.[1]) {
    return { id: bare[1] }
  }
  return null
}

// Flowchart arrow patterns: labeled inline (`-- text -->`), pipe-labeled (`-->|text|`), or plain (`-->`, `-.->`, `==>`, `---`, `<-->`, `o--o`, `x--x`).
const FLOWCHART_ARROW_RE =
  /(?:\s*(?:--\s+([^-\n>]+?)\s+-->|==\s+([^=\n>]+?)\s+==>|-\.\s+([^.\n>]+?)\s+\.->|((?:<)?(?:--+>?|==+>?|-\.+->?|~~+>?|[ox]--[ox]))(?:\|([^|\n]+)\|)?)\s*)/g

const FLOWCHART_IGNORE_RE =
  /^(?:subgraph\b|end\b|style\b|classDef\b|class\b|click\b|linkStyle\b|direction\b)/i

function describeFlowchart(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  const nodes = new Map<string, string>()
  const nodeOrder: string[] = []
  const edges: ParsedEdge[] = []

  const registerNode = (token: string): string[] => {
    // Support `A & B` combined node lists
    const parts = token.split(/\s*&\s*/).filter(Boolean)
    const ids: string[] = []
    for (const part of parts) {
      const parsed = parseFlowchartNodeToken(part)
      if (!parsed) continue
      if (!nodes.has(parsed.id)) {
        nodes.set(parsed.id, parsed.label ?? parsed.id)
        nodeOrder.push(parsed.id)
      } else if (parsed.label) {
        nodes.set(parsed.id, parsed.label)
      }
      ids.push(parsed.id)
    }
    return ids
  }

  // Expand semicolon-separated statements on the same line (outside quotes/brackets)
  const statements: string[] = []
  for (const line of lines.slice(1)) {
    for (const part of line.split(/;\s*/)) {
      const trimmed = part.trim()
      if (trimmed) statements.push(trimmed)
    }
  }

  for (const stmt of statements) {
    if (FLOWCHART_IGNORE_RE.test(stmt)) continue

    FLOWCHART_ARROW_RE.lastIndex = 0
    const matches: Array<{
      index: number
      length: number
      label?: string
    }> = []
    for (
      let m = FLOWCHART_ARROW_RE.exec(stmt);
      m !== null;
      m = FLOWCHART_ARROW_RE.exec(stmt)
    ) {
      if (m[0].length === 0) break
      const rawLabel = m[1] ?? m[2] ?? m[3] ?? m[5]
      matches.push({
        index: m.index,
        length: m[0].length,
        label: rawLabel ? cleanLabel(rawLabel) : undefined,
      })
    }

    if (matches.length === 0) {
      registerNode(stmt)
      continue
    }

    // Split statement into node segments separated by arrows (supports chained `A --> B --> C`)
    const segments: string[] = []
    let pos = 0
    for (const m of matches) {
      segments.push(stmt.slice(pos, m.index).trim())
      pos = m.index + m.length
    }
    segments.push(stmt.slice(pos).trim())

    for (let i = 0; i < matches.length; i++) {
      const fromIds = registerNode(segments[i] ?? '')
      const toIds = registerNode(segments[i + 1] ?? '')
      const label = matches[i]?.label
      for (const from of fromIds) {
        for (const to of toIds) {
          edges.push({ from, to, label })
        }
      }
    }
  }

  const labelOf = (id: string) => nodes.get(id) ?? id
  const nodeCount = nodes.size
  const edgeCount = edges.length
  const title = customTitle ?? 'Flowchart'

  let detail = ''
  if (accDescr) {
    detail = accDescr.endsWith('.') ? accDescr : `${accDescr}.`
  } else if (edgeCount > 0) {
    // Check if edges form a clean linear chain A -> B -> C -> D without edge labels
    const isSimpleChain =
      edges.length <= 8 &&
      edges.every((e) => !e.label) &&
      edges.every((e, idx) => idx === 0 || e.from === edges[idx - 1]?.to)

    if (isSimpleChain && edges[0]) {
      const rest = edges.map((e) => labelOf(e.to))
      const [firstTarget, ...after] = rest
      const tail =
        after.length > 0 ? `, then ${after.join(', then ')}` : ''
      detail = `${labelOf(edges[0].from)} flows to ${firstTarget}${tail}.`
    } else {
      const shown = edges.slice(0, 6).map((e) => {
        const from = labelOf(e.from)
        const to = labelOf(e.to)
        return e.label
          ? `${from} flows to ${to} (${e.label})`
          : `${from} flows to ${to}`
      })
      const extra =
        edges.length > 6 ? `, and ${edges.length - 6} more connections` : ''
      detail = `${shown.join(', ')}${extra}.`
    }
  } else if (nodeCount > 0) {
    const shown = nodeOrder.slice(0, 6).map(labelOf)
    const extra = nodeCount > 6 ? `, and ${nodeCount - 6} more` : ''
    detail = `${shown.join(', ')}${extra}.`
  }

  const stepWord = nodeCount === 1 ? 'step' : 'steps'
  const connWord = edgeCount === 1 ? 'connection' : 'connections'
  const header =
    nodeCount === 0
      ? 'Flowchart diagram.'
      : edgeCount > 0
        ? `Flowchart with ${nodeCount} ${stepWord} and ${edgeCount} ${connWord}: ${detail}`
        : `Flowchart with ${nodeCount} ${stepWord}: ${detail}`

  const summary = customTitle ? `${customTitle}. ${header}` : header
  return {
    kind: 'flowchart',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount,
  }
}

const SEQUENCE_MSG_RE =
  /^([A-Za-z0-9_.\s-]+?)\s*(?:<<?-?-?>>?|-?-?>>?|-?-?x|-?-?\)|--?>|->)\s*[+-]?\s*([A-Za-z0-9_.\s-]+?)\s*:\s*(.+)$/

function describeSequenceDiagram(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  const participants = new Map<string, string>()
  const participantOrder: string[] = []
  const interactions: ParsedEdge[] = []

  const registerParticipant = (id: string, label?: string) => {
    const cleanId = id.trim()
    if (!cleanId) return
    if (!participants.has(cleanId)) {
      participants.set(cleanId, label ? cleanLabel(label) : cleanId)
      participantOrder.push(cleanId)
    } else if (label) {
      participants.set(cleanId, cleanLabel(label))
    }
  }

  for (const line of lines.slice(1)) {
    const declMatch =
      /^(?:participant|actor|boundary|control|entity|database|collections|queue)\s+([^\s]+)(?:\s+as\s+(.+))?$/i.exec(
        line,
      )
    if (declMatch?.[1]) {
      registerParticipant(declMatch[1], declMatch[2])
      continue
    }
    if (
      /^(?:note\b|loop\b|alt\b|else\b|opt\b|par\b|and\b|critical\b|option\b|break\b|rect\b|end\b|activate\b|deactivate\b|autonumber\b|box\b|link\b|links\b|create\b|destroy\b)/i.test(
        line,
      )
    ) {
      continue
    }
    const msgMatch = SEQUENCE_MSG_RE.exec(line)
    if (msgMatch?.[1] && msgMatch[2]) {
      const from = msgMatch[1].trim()
      const to = msgMatch[2].trim()
      const label = cleanLabel(msgMatch[3] ?? '')
      registerParticipant(from)
      registerParticipant(to)
      interactions.push({ from, to, label })
    }
  }

  const labelOf = (id: string) => participants.get(id) ?? id
  const nodeCount = participants.size
  const edgeCount = interactions.length
  const title = customTitle ?? 'Sequence diagram'

  const participantList =
    nodeCount > 0
      ? ` (${participantOrder.slice(0, 6).map(labelOf).join(', ')}${nodeCount > 6 ? ', and more' : ''})`
      : ''

  let detail = ''
  if (accDescr) {
    detail = accDescr.endsWith('.') ? accDescr : `${accDescr}.`
  } else if (edgeCount > 0) {
    const shown = interactions.slice(0, 5).map((m) => {
      const from = labelOf(m.from)
      const to = labelOf(m.to)
      return m.label ? `${from} sends ${m.label} to ${to}` : `${from} messages ${to}`
    })
    const extra =
      edgeCount > 5 ? `, and ${edgeCount - 5} more messages` : ''
    detail = `${shown.join(', ')}${extra}.`
  }

  const pWord = nodeCount === 1 ? 'participant' : 'participants'
  const iWord = edgeCount === 1 ? 'interaction' : 'interactions'
  const body =
    nodeCount === 0
      ? 'Sequence diagram.'
      : edgeCount > 0
        ? `Sequence diagram with ${nodeCount} ${pWord}${participantList} and ${edgeCount} ${iWord}: ${detail}`
        : `Sequence diagram with ${nodeCount} ${pWord}${participantList}.`

  const summary = customTitle ? `${customTitle}. ${body}` : body
  return {
    kind: 'sequence',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount,
  }
}

function describeStateDiagram(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  const states = new Map<string, string>()
  const stateOrder: string[] = []
  const transitions: ParsedEdge[] = []

  const registerState = (id: string, label?: string) => {
    const cleanId = id.trim()
    if (!cleanId || cleanId === '[*]') return
    if (!states.has(cleanId)) {
      states.set(cleanId, label ? cleanLabel(label) : cleanId)
      stateOrder.push(cleanId)
    } else if (label) {
      states.set(cleanId, cleanLabel(label))
    }
  }

  for (const line of lines.slice(1)) {
    const aliasMatch = /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)/i.exec(line)
    if (aliasMatch?.[1] && aliasMatch[2]) {
      registerState(aliasMatch[2], aliasMatch[1])
      continue
    }
    const transMatch =
      /^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(
        line,
      )
    if (transMatch?.[1] && transMatch[2]) {
      const from = transMatch[1]
      const to = transMatch[2]
      registerState(from)
      registerState(to)
      transitions.push({
        from,
        to,
        label: transMatch[3] ? cleanLabel(transMatch[3]) : undefined,
      })
      continue
    }
    const descMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/.exec(line)
    if (descMatch?.[1] && !/^(?:direction|note|state)$/i.test(descMatch[1])) {
      registerState(descMatch[1])
    }
  }

  const labelOf = (id: string, isSource: boolean) => {
    if (id === '[*]') return isSource ? 'Start' : 'End'
    return states.get(id) ?? id
  }

  const nodeCount = states.size
  const edgeCount = transitions.length
  const title = customTitle ?? 'State diagram'

  let detail = ''
  if (accDescr) {
    detail = accDescr.endsWith('.') ? accDescr : `${accDescr}.`
  } else if (edgeCount > 0) {
    const shown = transitions.slice(0, 6).map((t) => {
      const from = labelOf(t.from, true)
      const to = labelOf(t.to, false)
      return t.label
        ? `${from} transitions to ${to} on ${t.label}`
        : `${from} transitions to ${to}`
    })
    const extra =
      edgeCount > 6 ? `, and ${edgeCount - 6} more transitions` : ''
    detail = `${shown.join(', ')}${extra}.`
  } else if (nodeCount > 0) {
    detail = `${stateOrder.slice(0, 6).map((s) => states.get(s) ?? s).join(', ')}.`
  }

  const sWord = nodeCount === 1 ? 'state' : 'states'
  const tWord = edgeCount === 1 ? 'transition' : 'transitions'
  const body =
    nodeCount === 0 && edgeCount === 0
      ? 'State diagram.'
      : edgeCount > 0
        ? `State diagram with ${nodeCount} ${sWord} and ${edgeCount} ${tWord}: ${detail}`
        : `State diagram with ${nodeCount} ${sWord}: ${detail}`

  const summary = customTitle ? `${customTitle}. ${body}` : body
  return {
    kind: 'state',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount,
  }
}

function describeClassDiagram(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  const classes = new Set<string>()
  const relations: ParsedEdge[] = []

  const relRe =
    /^([A-Za-z0-9_~-]+)(?:\s+"[^"]*")?\s+(<\|--|--\|>|\*--|--\*|o--|--o|<--|-->|\.\.>|\<\.\.|\.\.\|>|<\|\.\.|--|\.\.)\s+(?:"[^"]*"\s+)?([A-Za-z0-9_~-]+)(?:\s*:\s*(.+))?$/

  for (const line of lines.slice(1)) {
    const classDecl = /^class\s+([A-Za-z0-9_~-]+)/i.exec(line)
    if (classDecl?.[1]) {
      classes.add(classDecl[1])
      continue
    }
    const rel = relRe.exec(line)
    if (rel?.[1] && rel[3]) {
      classes.add(rel[1])
      classes.add(rel[3])
      relations.push({
        from: rel[1],
        to: rel[3],
        label: rel[4] ? cleanLabel(rel[4]) : undefined,
      })
      continue
    }
    const member = /^([A-Za-z0-9_~-]+)\s*:\s*.+$/.exec(line)
    if (member?.[1] && !/^(?:direction|note|namespace)$/i.test(member[1])) {
      classes.add(member[1])
    }
  }

  const classList = [...classes]
  const nodeCount = classList.length
  const edgeCount = relations.length
  const title = customTitle ?? 'Class diagram'

  const names =
    nodeCount > 0
      ? ` (${classList.slice(0, 6).join(', ')}${nodeCount > 6 ? ', and more' : ''})`
      : ''
  let detail = ''
  if (accDescr) {
    detail = accDescr.endsWith('.') ? accDescr : `${accDescr}.`
  } else if (edgeCount > 0) {
    const shown = relations.slice(0, 5).map((r) =>
      r.label
        ? `${r.from} relates to ${r.to} (${r.label})`
        : `${r.from} relates to ${r.to}`,
    )
    const extra =
      edgeCount > 5 ? `, and ${edgeCount - 5} more relationships` : ''
    detail = `${shown.join(', ')}${extra}.`
  }

  const cWord = nodeCount === 1 ? 'class' : 'classes'
  const rWord = edgeCount === 1 ? 'relationship' : 'relationships'
  const body =
    nodeCount === 0
      ? 'Class diagram.'
      : edgeCount > 0
        ? `Class diagram with ${nodeCount} ${cWord}${names} and ${edgeCount} ${rWord}: ${detail}`
        : `Class diagram with ${nodeCount} ${cWord}${names}.`

  const summary = customTitle ? `${customTitle}. ${body}` : body
  return {
    kind: 'class',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount,
  }
}

function describeErDiagram(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  const entities = new Set<string>()
  const relations: ParsedEdge[] = []

  const relRe =
    /^([A-Za-z0-9_-]+)\s+[}|o]{1,2}(?:--|\.\.)[|{o]{1,2}\s+([A-Za-z0-9_-]+)(?:\s*:\s*(.+))?$/

  for (const line of lines.slice(1)) {
    const rel = relRe.exec(line)
    if (rel?.[1] && rel[2]) {
      entities.add(rel[1])
      entities.add(rel[2])
      relations.push({
        from: rel[1],
        to: rel[2],
        label: rel[3] ? cleanLabel(rel[3]) : undefined,
      })
      continue
    }
    const entityBlock = /^([A-Za-z0-9_-]+)\s*\{$/.exec(line)
    if (entityBlock?.[1]) {
      entities.add(entityBlock[1])
    }
  }

  const entityList = [...entities]
  const nodeCount = entityList.length
  const edgeCount = relations.length
  const title = customTitle ?? 'Entity-relationship diagram'

  const names =
    nodeCount > 0
      ? ` (${entityList.slice(0, 6).join(', ')}${nodeCount > 6 ? ', and more' : ''})`
      : ''
  let detail = ''
  if (accDescr) {
    detail = accDescr.endsWith('.') ? accDescr : `${accDescr}.`
  } else if (edgeCount > 0) {
    const shown = relations.slice(0, 5).map((r) =>
      r.label ? `${r.from} ${r.label} ${r.to}` : `${r.from} relates to ${r.to}`,
    )
    const extra =
      edgeCount > 5 ? `, and ${edgeCount - 5} more relationships` : ''
    detail = `${shown.join(', ')}${extra}.`
  }

  const eWord = nodeCount === 1 ? 'entity' : 'entities'
  const rWord = edgeCount === 1 ? 'relationship' : 'relationships'
  const body =
    nodeCount === 0
      ? 'Entity-relationship diagram.'
      : edgeCount > 0
        ? `Entity-relationship diagram with ${nodeCount} ${eWord}${names} and ${edgeCount} ${rWord}: ${detail}`
        : `Entity-relationship diagram with ${nodeCount} ${eWord}${names}.`

  const summary = customTitle ? `${customTitle}. ${body}` : body
  return {
    kind: 'er',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount,
  }
}

function describeGantt(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  let ganttTitle = customTitle
  const sections: string[] = []
  const tasks: string[] = []

  for (const line of lines.slice(1)) {
    const titleMatch = /^title\s+(.+)$/i.exec(line)
    if (titleMatch?.[1]) {
      ganttTitle ??= cleanLabel(titleMatch[1])
      continue
    }
    const sectionMatch = /^section\s+(.+)$/i.exec(line)
    if (sectionMatch?.[1]) {
      sections.push(cleanLabel(sectionMatch[1]))
      continue
    }
    if (
      /^(?:dateFormat|axisFormat|tickInterval|excludes|includes|todayMarker|weekday|weekend)\b/i.test(
        line,
      )
    ) {
      continue
    }
    const taskMatch = /^([^:]+?)\s*:\s*.+$/.exec(line)
    if (taskMatch?.[1]) {
      tasks.push(cleanLabel(taskMatch[1]))
    }
  }

  const nodeCount = tasks.length
  const edgeCount = sections.length
  const title = ganttTitle ?? 'Gantt chart'
  const taskWord = nodeCount === 1 ? 'task' : 'tasks'
  const secPart =
    sections.length > 0
      ? ` across ${sections.length} ${sections.length === 1 ? 'section' : 'sections'}`
      : ''
  const taskDetail = accDescr
    ? accDescr.endsWith('.')
      ? accDescr
      : `${accDescr}.`
    : nodeCount > 0
      ? `${tasks.slice(0, 5).join(', ')}${nodeCount > 5 ? `, and ${nodeCount - 5} more` : ''}.`
      : ''
  const prefix = ganttTitle ? `Gantt chart "${ganttTitle}"` : 'Gantt chart'
  const summary =
    nodeCount > 0
      ? `${prefix} with ${nodeCount} ${taskWord}${secPart}: ${taskDetail}`
      : `${prefix}.`

  return {
    kind: 'gantt',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount,
  }
}

function describePie(
  lines: string[],
  customTitle: string | undefined,
  accDescr: string | undefined,
): MermaidDescription {
  let pieTitle = customTitle
  const headerTitle = /^pie(?:\s+showData)?\s+title\s+(.+)$/i.exec(
    lines[0] ?? '',
  )
  if (headerTitle?.[1]) pieTitle ??= cleanLabel(headerTitle[1])

  const slices: Array<{ label: string; value: string }> = []
  for (const line of lines.slice(1)) {
    const titleMatch = /^title\s+(.+)$/i.exec(line)
    if (titleMatch?.[1]) {
      pieTitle ??= cleanLabel(titleMatch[1])
      continue
    }
    const sliceMatch = /^"([^"]+)"\s*:\s*([0-9.]+)$/.exec(line)
    if (sliceMatch?.[1] && sliceMatch[2]) {
      slices.push({ label: cleanLabel(sliceMatch[1]), value: sliceMatch[2] })
    }
  }

  const nodeCount = slices.length
  const title = pieTitle ?? 'Pie chart'
  const prefix = pieTitle ? `Pie chart "${pieTitle}"` : 'Pie chart'
  const sliceWord = nodeCount === 1 ? 'slice' : 'slices'
  const detail = accDescr
    ? accDescr.endsWith('.')
      ? accDescr
      : `${accDescr}.`
    : nodeCount > 0
      ? `${slices
          .slice(0, 6)
          .map((s) => `${s.label} (${s.value})`)
          .join(', ')}${nodeCount > 6 ? `, and ${nodeCount - 6} more` : ''}.`
      : ''

  const summary =
    nodeCount > 0
      ? `${prefix} with ${nodeCount} ${sliceWord}: ${detail}`
      : `${prefix}.`

  return {
    kind: 'pie',
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount: 0,
  }
}

/**
 * Parses Mermaid diagram source into a concise structural summary and spoken
 * description suitable for accessibility (`<title>`, `<desc>`, `aria-label`)
 * and Read Aloud narration.
 */
export function describeMermaidDiagram(code: string): MermaidDescription {
  const { title: frontmatterTitle, body } = extractFrontmatterTitle(code)
  const { accTitle, accDescr, lines } = preprocessLines(body)
  const customTitle = accTitle ?? frontmatterTitle
  const header = lines[0] ?? ''

  if (/^(?:flowchart|graph)\b/i.test(header)) {
    return describeFlowchart(lines, customTitle, accDescr)
  }
  if (/^sequenceDiagram\b/i.test(header)) {
    return describeSequenceDiagram(lines, customTitle, accDescr)
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(header)) {
    return describeStateDiagram(lines, customTitle, accDescr)
  }
  if (/^classDiagram\b/i.test(header)) {
    return describeClassDiagram(lines, customTitle, accDescr)
  }
  if (/^erDiagram\b/i.test(header)) {
    return describeErDiagram(lines, customTitle, accDescr)
  }
  if (/^gantt\b/i.test(header)) {
    return describeGantt(lines, customTitle, accDescr)
  }
  if (/^pie\b/i.test(header)) {
    return describePie(lines, customTitle, accDescr)
  }

  // Generic fallback for other Mermaid diagram types (mindmap, timeline, gitGraph, etc.)
  const kindToken = /^([A-Za-z][A-Za-z0-9_-]*)/.exec(header)?.[1]
  const kind = kindToken ? kindToken.toLowerCase() : 'diagram'
  const itemLines = lines.slice(1)
  const nodeCount = itemLines.length
  const title = customTitle ?? (kindToken ? `${kindToken} diagram` : 'Mermaid diagram')
  const detail = accDescr
    ? accDescr.endsWith('.')
      ? accDescr
      : `${accDescr}.`
    : nodeCount > 0
      ? `with ${nodeCount} ${nodeCount === 1 ? 'item' : 'items'}.`
      : ''
  const summary = customTitle
    ? `${customTitle}. ${detail || 'Mermaid diagram.'}`.trim()
    : detail
      ? `${title.charAt(0).toUpperCase()}${title.slice(1)} ${detail}`
      : 'Mermaid diagram.'

  return {
    kind,
    title,
    summary,
    spokenText: summary,
    nodeCount,
    edgeCount: 0,
  }
}
