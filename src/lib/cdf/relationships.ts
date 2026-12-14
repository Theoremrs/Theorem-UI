// SOURCING: CDF 1.2 §2 & §4 (CDF12-R03..05, CDF12-R09..11, CDF12-R36; CDF-GRA-01..08).
// Bounded, serializable constructive relationship grammar with unit-checked AST
// validation, acyclic dependency resolution, deterministic fallback, and CSS-first lowering.

export const CDF_EXPRESSION_LIMITS = {
  maxDepth: 16,
  maxNodes: 128,
  maxRelationships: 256,
  maxArrangementChoices: 16,
  maxFeedbackRetries: 3,
} as const

export type CdfNumericBasis =
  | 'px'
  | 'rem'
  | 'em'
  | 'container-inline'
  | 'container-block'
  | 'scalar'
  | 'angle-deg'
  | 'duration-ms'

export type CdfValueBasis = CdfNumericBasis | 'boolean' | 'enum'

export type CdfConstructionKind =
  | 'invariant'
  | 'proportional'
  | 'preference'
  | 'conditional'

export type CdfStrength = 'required' | 'preferred'

export type CdfTypedValue =
  | { basis: CdfNumericBasis; value: number }
  | { basis: 'boolean'; value: boolean }
  | { basis: 'enum'; value: string }

export type CdfComparisonOp = '<' | '<=' | '==' | '!=' | '>=' | '>'

export type CdfExpression =
  | { op: 'literal'; basis: CdfNumericBasis; value: number }
  | { op: 'literal'; basis: 'boolean'; value: boolean }
  | { op: 'literal'; basis: 'enum'; value: string }
  | { op: 'ref'; name: string }
  | { op: 'add'; left: CdfExpression; right: CdfExpression }
  | { op: 'sub'; left: CdfExpression; right: CdfExpression }
  | { op: 'mul'; left: CdfExpression; right: CdfExpression }
  | { op: 'div'; left: CdfExpression; right: CdfExpression }
  | { op: 'min'; left: CdfExpression; right: CdfExpression }
  | { op: 'max'; left: CdfExpression; right: CdfExpression }
  | {
      op: 'clamp'
      min: CdfExpression
      preferred: CdfExpression
      max: CdfExpression
    }
  | {
      op: 'cmp'
      comparator: CdfComparisonOp
      left: CdfExpression
      right: CdfExpression
    }
  | { op: 'and'; left: CdfExpression; right: CdfExpression }
  | { op: 'or'; left: CdfExpression; right: CdfExpression }
  | { op: 'not'; operand: CdfExpression }
  | {
      op: 'cond'
      condition: CdfExpression
      whenTrue: CdfExpression
      whenFalse: CdfExpression
    }

export type CdfRelationship = {
  id: string
  version: number
  kind: CdfConstructionKind
  target: string
  basis: CdfValueBasis
  strength: CdfStrength
  priority?: number
  applicability?: CdfExpression
  expression: CdfExpression
  fallback?: CdfTypedValue
  sourceProfileId: string
  sourceRevision: string
  verificationPolicyId?: string
  rationale?: string
}

export type CdfDiagnosticKind =
  | 'invalid_input'
  | 'incompatible_units'
  | 'cycle_detected'
  | 'limit_exceeded'
  | 'missing_reference'
  | 'competing_writers'
  | 'division_by_zero'
  | 'invalid_bounds'
  | 'unsatisfied_required'
  | 'missed_preference'
  | 'unsupported_feature'

export type CdfDiagnostic = {
  kind: CdfDiagnosticKind
  relationshipId?: string
  target?: string
  message: string
  blocking: boolean
}

export type ResolvedPropertyExplanation = {
  target: string
  requested: CdfTypedValue
  effective: CdfTypedValue
  writerId: string
  kind: CdfConstructionKind
  strength: CdfStrength
  sourceProfileId: string
  sourceRevision: string
  derivation: string
  overriddenWriters: string[]
  fallbackUsed: boolean
  fallbackReason?: string
  violation?: string
}

export type CdfEvaluationResult = {
  canActivate: boolean
  values: Record<string, CdfTypedValue>
  explanations: Record<string, ResolvedPropertyExplanation>
  diagnostics: CdfDiagnostic[]
  evaluationOrder: string[]
}

const NUMERIC_BASES: ReadonlySet<string> = new Set<CdfNumericBasis>([
  'px',
  'rem',
  'em',
  'container-inline',
  'container-block',
  'scalar',
  'angle-deg',
  'duration-ms',
])

export function isNumericBasis(basis: CdfValueBasis): basis is CdfNumericBasis {
  return NUMERIC_BASES.has(basis)
}

function collectExpressionRefs(
  expr: CdfExpression,
  depth = 1,
  counter = { nodes: 0, maxDepth: 1 },
): { refs: Set<string>; nodes: number; maxDepth: number } {
  counter.nodes += 1
  if (depth > counter.maxDepth) counter.maxDepth = depth
  const refs = new Set<string>()
  const visit = (child: CdfExpression) => {
    const sub = collectExpressionRefs(child, depth + 1, counter)
    for (const r of sub.refs) refs.add(r)
  }
  switch (expr.op) {
    case 'literal':
      break
    case 'ref':
      refs.add(expr.name)
      break
    case 'not':
      visit(expr.operand)
      break
    case 'add':
    case 'sub':
    case 'mul':
    case 'div':
    case 'min':
    case 'max':
    case 'cmp':
    case 'and':
    case 'or':
      visit(expr.left)
      visit(expr.right)
      break
    case 'clamp':
      visit(expr.min)
      visit(expr.preferred)
      visit(expr.max)
      break
    case 'cond':
      visit(expr.condition)
      visit(expr.whenTrue)
      visit(expr.whenFalse)
      break
  }
  return { refs, nodes: counter.nodes, maxDepth: counter.maxDepth }
}

export function inferExpressionBasis(
  expr: CdfExpression,
  knownBases: ReadonlyMap<string, CdfValueBasis>,
  relationshipId?: string,
): { basis?: CdfValueBasis; diagnostics: CdfDiagnostic[] } {
  const diagnostics: CdfDiagnostic[] = []
  const err = (kind: CdfDiagnosticKind, message: string) => {
    diagnostics.push({ kind, relationshipId, message, blocking: true })
    return { diagnostics }
  }

  switch (expr.op) {
    case 'literal': {
      if (isNumericBasis(expr.basis)) {
        if (typeof expr.value !== 'number' || !Number.isFinite(expr.value)) {
          return err(
            'invalid_input',
            `Non-finite numeric literal in ${relationshipId ?? 'expression'}.`,
          )
        }
      } else if (expr.basis === 'boolean') {
        if (typeof expr.value !== 'boolean') {
          return err('invalid_input', 'Boolean literal must hold a boolean.')
        }
      } else if (expr.basis === 'enum') {
        if (typeof expr.value !== 'string' || expr.value.length === 0) {
          return err('invalid_input', 'Enum literal must hold a non-empty string.')
        }
      } else {
        return err('invalid_input', `Unsupported basis "${String((expr as { basis: unknown }).basis)}".`)
      }
      return { basis: expr.basis, diagnostics }
    }
    case 'ref': {
      const basis = knownBases.get(expr.name)
      if (!basis) {
        return err(
          'missing_reference',
          `Unknown reference "${expr.name}" in ${relationshipId ?? 'expression'}.`,
        )
      }
      return { basis, diagnostics }
    }
    case 'add':
    case 'sub':
    case 'min':
    case 'max': {
      const l = inferExpressionBasis(expr.left, knownBases, relationshipId)
      const r = inferExpressionBasis(expr.right, knownBases, relationshipId)
      diagnostics.push(...l.diagnostics, ...r.diagnostics)
      if (!l.basis || !r.basis) return { diagnostics }
      if (!isNumericBasis(l.basis) || !isNumericBasis(r.basis)) {
        return err(
          'incompatible_units',
          `Operator "${expr.op}" requires numeric operands, got ${l.basis} and ${r.basis}.`,
        )
      }
      if (l.basis !== r.basis) {
        return err(
          'incompatible_units',
          `Cannot combine incompatible units "${l.basis}" and "${r.basis}" in "${expr.op}".`,
        )
      }
      return { basis: l.basis, diagnostics }
    }
    case 'mul': {
      const l = inferExpressionBasis(expr.left, knownBases, relationshipId)
      const r = inferExpressionBasis(expr.right, knownBases, relationshipId)
      diagnostics.push(...l.diagnostics, ...r.diagnostics)
      if (!l.basis || !r.basis) return { diagnostics }
      if (!isNumericBasis(l.basis) || !isNumericBasis(r.basis)) {
        return err(
          'incompatible_units',
          `Multiplication requires numeric operands, got ${l.basis} and ${r.basis}.`,
        )
      }
      if (l.basis === 'scalar') return { basis: r.basis, diagnostics }
      if (r.basis === 'scalar') return { basis: l.basis, diagnostics }
      return err(
        'incompatible_units',
        `Cannot multiply two dimensional values (${l.basis} * ${r.basis}); one factor must be a dimensionless scalar.`,
      )
    }
    case 'div': {
      const l = inferExpressionBasis(expr.left, knownBases, relationshipId)
      const r = inferExpressionBasis(expr.right, knownBases, relationshipId)
      diagnostics.push(...l.diagnostics, ...r.diagnostics)
      if (!l.basis || !r.basis) return { diagnostics }
      if (!isNumericBasis(l.basis) || !isNumericBasis(r.basis)) {
        return err(
          'incompatible_units',
          `Division requires numeric operands, got ${l.basis} and ${r.basis}.`,
        )
      }
      if (
        expr.right.op === 'literal' &&
        typeof expr.right.value === 'number' &&
        expr.right.value <= 0
      ) {
        return err(
          'division_by_zero',
          'Division requires a strictly positive divisor.',
        )
      }
      if (r.basis === 'scalar') return { basis: l.basis, diagnostics }
      if (l.basis === r.basis) return { basis: 'scalar', diagnostics }
      return err(
        'incompatible_units',
        `Cannot divide "${l.basis}" by incompatible unit "${r.basis}".`,
      )
    }
    case 'clamp': {
      const lo = inferExpressionBasis(expr.min, knownBases, relationshipId)
      const pref = inferExpressionBasis(expr.preferred, knownBases, relationshipId)
      const hi = inferExpressionBasis(expr.max, knownBases, relationshipId)
      diagnostics.push(...lo.diagnostics, ...pref.diagnostics, ...hi.diagnostics)
      if (!lo.basis || !pref.basis || !hi.basis) return { diagnostics }
      if (
        !isNumericBasis(lo.basis) ||
        lo.basis !== pref.basis ||
        lo.basis !== hi.basis
      ) {
        return err(
          'incompatible_units',
          `clamp() requires matching numeric units, got (${lo.basis}, ${pref.basis}, ${hi.basis}).`,
        )
      }
      if (
        expr.min.op === 'literal' &&
        expr.max.op === 'literal' &&
        typeof expr.min.value === 'number' &&
        typeof expr.max.value === 'number' &&
        expr.min.value > expr.max.value
      ) {
        return err(
          'invalid_bounds',
          `clamp() minimum (${expr.min.value}) exceeds maximum (${expr.max.value}).`,
        )
      }
      return { basis: lo.basis, diagnostics }
    }
    case 'cmp': {
      const l = inferExpressionBasis(expr.left, knownBases, relationshipId)
      const r = inferExpressionBasis(expr.right, knownBases, relationshipId)
      diagnostics.push(...l.diagnostics, ...r.diagnostics)
      if (!l.basis || !r.basis) return { diagnostics }
      if (l.basis !== r.basis) {
        return err(
          'incompatible_units',
          `Comparison "${expr.comparator}" requires matching units, got ${l.basis} and ${r.basis}.`,
        )
      }
      if (
        (l.basis === 'boolean' || l.basis === 'enum') &&
        expr.comparator !== '==' &&
        expr.comparator !== '!='
      ) {
        return err(
          'incompatible_units',
          `Ordered comparison "${expr.comparator}" is invalid on ${l.basis}.`,
        )
      }
      return { basis: 'boolean', diagnostics }
    }
    case 'and':
    case 'or': {
      const l = inferExpressionBasis(expr.left, knownBases, relationshipId)
      const r = inferExpressionBasis(expr.right, knownBases, relationshipId)
      diagnostics.push(...l.diagnostics, ...r.diagnostics)
      if (!l.basis || !r.basis) return { diagnostics }
      if (l.basis !== 'boolean' || r.basis !== 'boolean') {
        return err('incompatible_units', `"${expr.op}" requires boolean operands.`)
      }
      return { basis: 'boolean', diagnostics }
    }
    case 'not': {
      const o = inferExpressionBasis(expr.operand, knownBases, relationshipId)
      diagnostics.push(...o.diagnostics)
      if (!o.basis) return { diagnostics }
      if (o.basis !== 'boolean') {
        return err('incompatible_units', '"not" requires a boolean operand.')
      }
      return { basis: 'boolean', diagnostics }
    }
    case 'cond': {
      const c = inferExpressionBasis(expr.condition, knownBases, relationshipId)
      const t = inferExpressionBasis(expr.whenTrue, knownBases, relationshipId)
      const f = inferExpressionBasis(expr.whenFalse, knownBases, relationshipId)
      diagnostics.push(...c.diagnostics, ...t.diagnostics, ...f.diagnostics)
      if (!c.basis || !t.basis || !f.basis) return { diagnostics }
      if (c.basis !== 'boolean') {
        return err('incompatible_units', 'Conditional test must be boolean.')
      }
      if (t.basis !== f.basis) {
        return err(
          'incompatible_units',
          `Conditional branches must share one unit/type, got ${t.basis} and ${f.basis}.`,
        )
      }
      return { basis: t.basis, diagnostics }
    }
    default:
      return err(
        'unsupported_feature',
        `Unsupported expression operator "${String((expr as { op: unknown }).op)}".`,
      )
  }
}

function isNumericTypedValue(
  v: CdfTypedValue | undefined,
): v is { basis: CdfNumericBasis; value: number } {
  return Boolean(v && isNumericBasis(v.basis))
}

function evaluateExpr(
  expr: CdfExpression,
  env: ReadonlyMap<string, CdfTypedValue>,
  relationshipId: string,
): { value?: CdfTypedValue; derivation: string; diagnostic?: CdfDiagnostic } {
  switch (expr.op) {
    case 'literal':
      if (isNumericBasis(expr.basis) && !Number.isFinite(expr.value)) {
        return {
          derivation: 'non-finite',
          diagnostic: {
            kind: 'invalid_input',
            relationshipId,
            message: 'Non-finite literal value.',
            blocking: true,
          },
        }
      }
      return {
        value: { basis: expr.basis, value: expr.value } as CdfTypedValue,
        derivation:
          typeof expr.value === 'number'
            ? `${expr.value}${expr.basis === 'scalar' ? '' : expr.basis}`
            : String(expr.value),
      }
    case 'ref': {
      const found = env.get(expr.name)
      if (!found) {
        return {
          derivation: expr.name,
          diagnostic: {
            kind: 'missing_reference',
            relationshipId,
            message: `Missing input reference "${expr.name}".`,
            blocking: true,
          },
        }
      }
      return { value: found, derivation: `${expr.name}(${found.value})` }
    }
    case 'not': {
      const inner = evaluateExpr(expr.operand, env, relationshipId)
      if (!inner.value || inner.value.basis !== 'boolean') return inner
      return {
        value: { basis: 'boolean', value: !inner.value.value },
        derivation: `!${inner.derivation}`,
      }
    }
    case 'and':
    case 'or': {
      const l = evaluateExpr(expr.left, env, relationshipId)
      if (!l.value || l.value.basis !== 'boolean') return l
      const r = evaluateExpr(expr.right, env, relationshipId)
      if (!r.value || r.value.basis !== 'boolean') return r
      const value =
        expr.op === 'and'
          ? l.value.value && r.value.value
          : l.value.value || r.value.value
      return {
        value: { basis: 'boolean', value },
        derivation: `(${l.derivation} ${expr.op} ${r.derivation})`,
      }
    }
    case 'cmp': {
      const l = evaluateExpr(expr.left, env, relationshipId)
      if (!l.value) return l
      const r = evaluateExpr(expr.right, env, relationshipId)
      if (!r.value) return r
      let result = false
      if (expr.comparator === '==') result = l.value.value === r.value.value
      else if (expr.comparator === '!=') result = l.value.value !== r.value.value
      else if (
        typeof l.value.value === 'number' &&
        typeof r.value.value === 'number'
      ) {
        if (expr.comparator === '<') result = l.value.value < r.value.value
        else if (expr.comparator === '<=') result = l.value.value <= r.value.value
        else if (expr.comparator === '>') result = l.value.value > r.value.value
        else if (expr.comparator === '>=') result = l.value.value >= r.value.value
      }
      return {
        value: { basis: 'boolean', value: result },
        derivation: `(${l.derivation} ${expr.comparator} ${r.derivation})`,
      }
    }
    case 'add':
    case 'sub':
    case 'min':
    case 'max': {
      const l = evaluateExpr(expr.left, env, relationshipId)
      if (!isNumericTypedValue(l.value)) return l
      const r = evaluateExpr(expr.right, env, relationshipId)
      if (!isNumericTypedValue(r.value)) return r
      const lv = l.value.value
      const rv = r.value.value
      const out =
        expr.op === 'add'
          ? lv + rv
          : expr.op === 'sub'
            ? lv - rv
            : expr.op === 'min'
              ? Math.min(lv, rv)
              : Math.max(lv, rv)
      if (!Number.isFinite(out)) {
        return {
          derivation: `${expr.op}(${l.derivation}, ${r.derivation})`,
          diagnostic: {
            kind: 'invalid_input',
            relationshipId,
            message: `Non-finite result in "${expr.op}".`,
            blocking: true,
          },
        }
      }
      return {
        value: { basis: l.value.basis, value: out },
        derivation:
          expr.op === 'min' || expr.op === 'max'
            ? `${expr.op}(${l.derivation}, ${r.derivation})`
            : `(${l.derivation} ${expr.op === 'add' ? '+' : '-'} ${r.derivation})`,
      }
    }
    case 'mul': {
      const l = evaluateExpr(expr.left, env, relationshipId)
      if (!isNumericTypedValue(l.value)) return l
      const r = evaluateExpr(expr.right, env, relationshipId)
      if (!isNumericTypedValue(r.value)) return r
      const basis = l.value.basis === 'scalar' ? r.value.basis : l.value.basis
      const out = l.value.value * r.value.value
      if (!Number.isFinite(out)) {
        return {
          derivation: 'mul',
          diagnostic: {
            kind: 'invalid_input',
            relationshipId,
            message: 'Non-finite product.',
            blocking: true,
          },
        }
      }
      return {
        value: { basis, value: out },
        derivation: `(${l.derivation} * ${r.derivation})`,
      }
    }
    case 'div': {
      const l = evaluateExpr(expr.left, env, relationshipId)
      if (!isNumericTypedValue(l.value)) return l
      const r = evaluateExpr(expr.right, env, relationshipId)
      if (!isNumericTypedValue(r.value)) return r
      if (r.value.value <= 0 || !Number.isFinite(r.value.value)) {
        return {
          derivation: `(${l.derivation} / ${r.derivation})`,
          diagnostic: {
            kind: 'division_by_zero',
            relationshipId,
            message: `Runtime divisor must be > 0, got ${r.value.value}.`,
            blocking: true,
          },
        }
      }
      const basis: CdfNumericBasis =
        r.value.basis === 'scalar' ? l.value.basis : 'scalar'
      const out = l.value.value / r.value.value
      return {
        value: { basis, value: out },
        derivation: `(${l.derivation} / ${r.derivation})`,
      }
    }
    case 'clamp': {
      const lo = evaluateExpr(expr.min, env, relationshipId)
      if (!isNumericTypedValue(lo.value)) return lo
      const pref = evaluateExpr(expr.preferred, env, relationshipId)
      if (!isNumericTypedValue(pref.value)) return pref
      const hi = evaluateExpr(expr.max, env, relationshipId)
      if (!isNumericTypedValue(hi.value)) return hi
      if (lo.value.value > hi.value.value) {
        return {
          derivation: `clamp(${lo.derivation}, ${pref.derivation}, ${hi.derivation})`,
          diagnostic: {
            kind: 'invalid_bounds',
            relationshipId,
            message: `clamp() runtime min ${lo.value.value} > max ${hi.value.value}.`,
            blocking: true,
          },
        }
      }
      const clamped = Math.min(
        hi.value.value,
        Math.max(lo.value.value, pref.value.value),
      )
      return {
        value: { basis: lo.value.basis, value: clamped },
        derivation: `clamp(${lo.derivation}, ${pref.derivation}, ${hi.derivation})`,
      }
    }
    case 'cond': {
      const c = evaluateExpr(expr.condition, env, relationshipId)
      if (!c.value || c.value.basis !== 'boolean') return c
      const branch = c.value.value ? expr.whenTrue : expr.whenFalse
      const chosen = evaluateExpr(branch, env, relationshipId)
      return {
        ...chosen,
        derivation: `if(${c.derivation} => ${chosen.derivation})`,
      }
    }
  }
}

/**
 * Validates and deterministically evaluates a set of constructive design relationships
 * against typed input facts (CDF12-R03, CDF12-R04, CDF12-R36).
 */
export function evaluateRelationships(
  relationships: readonly CdfRelationship[],
  inputs: Record<string, CdfTypedValue>,
): CdfEvaluationResult {
  const diagnostics: CdfDiagnostic[] = []
  if (relationships.length > CDF_EXPRESSION_LIMITS.maxRelationships) {
    diagnostics.push({
      kind: 'limit_exceeded',
      message: `Relationship count ${relationships.length} exceeds limit ${CDF_EXPRESSION_LIMITS.maxRelationships}.`,
      blocking: true,
    })
    return {
      canActivate: false,
      values: { ...inputs },
      explanations: {},
      diagnostics,
      evaluationOrder: [],
    }
  }

  // Validate input facts first.
  const knownBases = new Map<string, CdfValueBasis>()
  for (const [key, val] of Object.entries(inputs)) {
    if (isNumericBasis(val.basis) && !Number.isFinite(val.value)) {
      diagnostics.push({
        kind: 'invalid_input',
        target: key,
        message: `Input "${key}" has non-finite value.`,
        blocking: true,
      })
    }
    knownBases.set(key, val.basis)
  }

  // Check duplicate IDs and expression limits; resolve single winning writer per target.
  const seenIds = new Set<string>()
  const byTarget = new Map<string, CdfRelationship[]>()
  for (const rel of relationships) {
    if (seenIds.has(rel.id)) {
      diagnostics.push({
        kind: 'invalid_input',
        relationshipId: rel.id,
        target: rel.target,
        message: `Duplicate relationship ID "${rel.id}".`,
        blocking: true,
      })
    }
    seenIds.add(rel.id)
    const stats = collectExpressionRefs(rel.expression)
    if (
      stats.maxDepth > CDF_EXPRESSION_LIMITS.maxDepth ||
      stats.nodes > CDF_EXPRESSION_LIMITS.maxNodes
    ) {
      diagnostics.push({
        kind: 'limit_exceeded',
        relationshipId: rel.id,
        target: rel.target,
        message: `Expression in "${rel.id}" exceeds limits (depth ${stats.maxDepth}/${CDF_EXPRESSION_LIMITS.maxDepth}, nodes ${stats.nodes}/${CDF_EXPRESSION_LIMITS.maxNodes}).`,
        blocking: true,
      })
    }
    if (rel.applicability) {
      const appStats = collectExpressionRefs(rel.applicability)
      if (
        appStats.maxDepth > CDF_EXPRESSION_LIMITS.maxDepth ||
        appStats.nodes > CDF_EXPRESSION_LIMITS.maxNodes
      ) {
        diagnostics.push({
          kind: 'limit_exceeded',
          relationshipId: rel.id,
          target: rel.target,
          message: `Applicability expression in "${rel.id}" exceeds limits.`,
          blocking: true,
        })
      }
    }
    const list = byTarget.get(rel.target) ?? []
    list.push(rel)
    byTarget.set(rel.target, list)
  }

  // Register target bases and detect ambiguous equal-priority writers without applicability conditions.
  for (const [target, writers] of byTarget) {
    const firstWriter = writers[0]
    if (!firstWriter) continue
    const firstBasis = firstWriter.basis
    if (writers.some((w) => w.basis !== firstBasis)) {
      diagnostics.push({
        kind: 'incompatible_units',
        target,
        message: `Target "${target}" has writers declaring conflicting units.`,
        blocking: true,
      })
    }
    knownBases.set(target, firstBasis)
    if (writers.length > 1) {
      const unconditional = writers.filter((w) => !w.applicability)
      if (unconditional.length > 1) {
        const priorities = unconditional.map((w) => w.priority ?? 0)
        const uniquePriorities = new Set(priorities)
        if (uniquePriorities.size !== unconditional.length) {
          diagnostics.push({
            kind: 'competing_writers',
            target,
            message: `Target "${target}" has competing unconditional writers at equal priority: ${unconditional.map((w) => w.id).join(', ')}.`,
            blocking: true,
          })
        }
      }
    }
  }

  // Type-check every relationship expression against declared bases.
  const depsByTarget = new Map<string, Set<string>>()
  for (const [target, writers] of byTarget) {
    const deps = new Set<string>()
    for (const rel of writers) {
      const check = inferExpressionBasis(rel.expression, knownBases, rel.id)
      diagnostics.push(...check.diagnostics)
      if (check.basis && check.basis !== rel.basis) {
        diagnostics.push({
          kind: 'incompatible_units',
          relationshipId: rel.id,
          target,
          message: `Relationship "${rel.id}" declares basis "${rel.basis}" but expression resolves to "${check.basis}".`,
          blocking: true,
        })
      }
      if (rel.applicability) {
        const appCheck = inferExpressionBasis(rel.applicability, knownBases, rel.id)
        diagnostics.push(...appCheck.diagnostics)
        if (appCheck.basis && appCheck.basis !== 'boolean') {
          diagnostics.push({
            kind: 'incompatible_units',
            relationshipId: rel.id,
            target,
            message: `Applicability of "${rel.id}" must resolve to boolean.`,
            blocking: true,
          })
        }
        for (const r of collectExpressionRefs(rel.applicability).refs) {
          if (byTarget.has(r)) deps.add(r)
        }
      }
      for (const r of collectExpressionRefs(rel.expression).refs) {
        if (byTarget.has(r)) deps.add(r)
      }
    }
    depsByTarget.set(target, deps)
  }

  // Topological sort over targets to reject dependency cycles deterministically.
  const state = new Map<string, 'visiting' | 'done'>()
  const order: string[] = []
  let hasCycle = false

  const visitTarget = (target: string, trail: string[]) => {
    const current = state.get(target)
    if (current === 'done') return
    if (current === 'visiting') {
      hasCycle = true
      diagnostics.push({
        kind: 'cycle_detected',
        target,
        message: `Dependency cycle detected: ${[...trail, target].join(' -> ')}.`,
        blocking: true,
      })
      return
    }
    state.set(target, 'visiting')
    const deps = depsByTarget.get(target)
    if (deps) {
      for (const dep of deps) visitTarget(dep, [...trail, target])
    }
    state.set(target, 'done')
    order.push(target)
  }

  for (const target of byTarget.keys()) {
    if (!state.has(target)) visitTarget(target, [])
  }

  if (hasCycle || diagnostics.some((d) => d.blocking)) {
    return {
      canActivate: false,
      values: { ...inputs },
      explanations: {},
      diagnostics,
      evaluationOrder: [],
    }
  }

  // Evaluate in topological order.
  const env = new Map<string, CdfTypedValue>(Object.entries(inputs))
  const explanations: Record<string, ResolvedPropertyExplanation> = {}
  const evaluatedIds: string[] = []

  for (const target of order) {
    const writers = [...(byTarget.get(target) ?? [])].sort(
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    )
    const applicable: CdfRelationship[] = []
    for (const writer of writers) {
      if (!writer.applicability) {
        applicable.push(writer)
        continue
      }
      const cond = evaluateExpr(writer.applicability, env, writer.id)
      if (cond.diagnostic) diagnostics.push(cond.diagnostic)
      if (cond.value?.basis === 'boolean' && cond.value.value) {
        applicable.push(writer)
      }
    }
    const winner = applicable[0]
    if (!winner) continue

    evaluatedIds.push(winner.id)
    const overriddenWriters = applicable.slice(1).map((w) => w.id)
    const evaluated = evaluateExpr(winner.expression, env, winner.id)

    if (evaluated.diagnostic || !evaluated.value) {
      if (evaluated.diagnostic) diagnostics.push(evaluated.diagnostic)
      if (winner.fallback) {
        env.set(target, winner.fallback)
        explanations[target] = {
          target,
          requested: winner.fallback,
          effective: winner.fallback,
          writerId: winner.id,
          kind: winner.kind,
          strength: winner.strength,
          sourceProfileId: winner.sourceProfileId,
          sourceRevision: winner.sourceRevision,
          derivation: evaluated.derivation,
          overriddenWriters,
          fallbackUsed: true,
          fallbackReason: evaluated.diagnostic?.message ?? 'Evaluation fallback',
          violation:
            winner.strength === 'required'
              ? evaluated.diagnostic?.message
              : undefined,
        }
        if (winner.strength === 'required') {
          diagnostics.push({
            kind: 'unsatisfied_required',
            relationshipId: winner.id,
            target,
            message: `Required relationship "${winner.id}" failed and cannot be relabeled satisfied by fallback.`,
            blocking: true,
          })
        }
      }
      continue
    }

    // Detect preference clamping when winner is a preference using clamp().
    let requested = evaluated.value
    let fallbackUsed = false
    let fallbackReason: string | undefined
    if (winner.kind === 'preference' && winner.expression.op === 'clamp') {
      const rawPref = evaluateExpr(winner.expression.preferred, env, winner.id)
      if (
        isNumericTypedValue(rawPref.value) &&
        isNumericTypedValue(evaluated.value) &&
        Math.abs(rawPref.value.value - evaluated.value.value) > 1e-6
      ) {
        requested = rawPref.value
        fallbackUsed = true
        fallbackReason = `Preferred ${rawPref.value.value}${rawPref.value.basis} bounded to ${evaluated.value.value}${evaluated.value.basis}.`
        diagnostics.push({
          kind: 'missed_preference',
          relationshipId: winner.id,
          target,
          message: fallbackReason,
          blocking: false,
        })
      }
    }

    env.set(target, evaluated.value)
    explanations[target] = {
      target,
      requested,
      effective: evaluated.value,
      writerId: winner.id,
      kind: winner.kind,
      strength: winner.strength,
      sourceProfileId: winner.sourceProfileId,
      sourceRevision: winner.sourceRevision,
      derivation: evaluated.derivation,
      overriddenWriters,
      fallbackUsed,
      fallbackReason,
    }
  }

  return {
    canActivate: !diagnostics.some((d) => d.blocking),
    values: Object.fromEntries(env),
    explanations,
    diagnostics,
    evaluationOrder: evaluatedIds,
  }
}

export type TwoPaneMode = 'columns' | 'overlay'

export type TwoPaneAllocationInput = {
  /** Allocated content-box width W (container padding/border already excluded). */
  contentWidth: number
  minMain: number
  minInspector: number
  maxInspector: number
  preferredInspectorFraction: number
  trackGap: number
  groupGap: number
  sectionToGroupRatio?: number
  /** Optional hysteresis band (in CSS px) to avoid threshold oscillation on resize, while never violating minMain. */
  previousMode?: TwoPaneMode
  hysteresisPx?: number
}

export type TwoPaneAllocationResult = {
  mode: TwoPaneMode
  contentWidth: number
  mainWidth: number
  inspectorWidth: number
  consumedInlineGap: number
  residual: number
  groupGap: number
  sectionGap: number
  fallbackTriggered: boolean
  explanation: string
}

/**
 * Content-aware two-pane proportion solver (CDF12-R09..R11, CDF12-A01):
 *   inspector = clamp(minInspector, preferredFraction * W, maxInspector)
 *   main = W - inspector - gap
 *   If main < minMain -> choose overlay, main = W, consumedInlineGap = 0.
 * Never double-subtracts container decoration or deducts overlay inspector width.
 */
export function resolveTwoPaneAllocation(
  input: TwoPaneAllocationInput,
): TwoPaneAllocationResult {
  const W = Math.max(0, input.contentWidth)
  const inspectorWidth = Math.min(
    input.maxInspector,
    Math.max(input.minInspector, input.preferredInspectorFraction * W),
  )
  const proposedMain = W - inspectorWidth - input.trackGap
  const hysteresis = Math.max(0, input.hysteresisPx ?? 0)
  // Hard floor: proposedMain must ALWAYS satisfy >= minMain. When returning from
  // overlay -> columns during live resize, optional hysteresis waits until
  // proposedMain >= minMain + hysteresis so threshold jitter never oscillates.
  const threshold =
    input.previousMode === 'overlay'
      ? input.minMain + hysteresis
      : input.minMain
  const fitsColumns = proposedMain >= threshold && proposedMain >= input.minMain
  const mode: TwoPaneMode = fitsColumns ? 'columns' : 'overlay'
  const mainWidth = mode === 'columns' ? proposedMain : W
  const consumedInlineGap = mode === 'columns' ? input.trackGap : 0
  const residual =
    mode === 'columns' ? W - mainWidth - inspectorWidth - consumedInlineGap : 0
  const sectionGap = (input.sectionToGroupRatio ?? 2) * input.groupGap

  return {
    mode,
    contentWidth: W,
    mainWidth,
    inspectorWidth,
    consumedInlineGap,
    residual,
    groupGap: input.groupGap,
    sectionGap,
    fallbackTriggered: mode === 'overlay',
    explanation:
      mode === 'columns'
        ? `Columns fit: main ${mainWidth}px + gap ${consumedInlineGap}px + inspector ${inspectorWidth}px = ${W}px (minMain ${input.minMain}px).`
        : `Overlay fallback: proposed main ${proposedMain}px < required ${threshold}px; main takes full ${W}px and inspector (${inspectorWidth}px) floats as overlay with 0px consumed inline gap.`,
  }
}

export type CssLoweringReport = {
  customProperties: Record<string, string>
  requiredFeatures: string[]
  unsupportedOnTarget: string[]
}

/**
 * Lowers resolved numeric/enum values into CSS custom properties with explicit units (CDF12-R05).
 */
export function lowerValuesToCssProperties(
  values: Record<string, CdfTypedValue>,
  prefix = '--cdf',
): CssLoweringReport {
  const customProperties: Record<string, string> = {}
  const requiredFeatures = new Set<string>(['css-variables', 'css-calc'])

  for (const [key, typed] of Object.entries(values)) {
    const cssName = `${prefix}-${key.replace(/[^a-zA-Z0-9_-]/g, '-')}`
    switch (typed.basis) {
      case 'px':
        customProperties[cssName] = `${typed.value}px`
        break
      case 'rem':
        customProperties[cssName] = `${typed.value}rem`
        break
      case 'em':
        customProperties[cssName] = `${typed.value}em`
        break
      case 'container-inline':
        customProperties[cssName] = `${typed.value}cqi`
        requiredFeatures.add('container-queries')
        break
      case 'container-block':
        customProperties[cssName] = `${typed.value}cqb`
        requiredFeatures.add('container-queries')
        break
      case 'angle-deg':
        customProperties[cssName] = `${typed.value}deg`
        break
      case 'duration-ms':
        customProperties[cssName] = `${typed.value}ms`
        break
      case 'scalar':
        customProperties[cssName] = `${typed.value}`
        break
      case 'boolean':
        customProperties[cssName] = typed.value ? '1' : '0'
        break
      case 'enum':
        customProperties[cssName] = typed.value
        break
    }
  }

  return {
    customProperties,
    requiredFeatures: [...requiredFeatures],
    unsupportedOnTarget: [],
  }
}
