// NP-BASE-03: every `theoremJson` call under src/lib/theorem, resolved to a
// method and route, and checked against the routes the vendored SDK has a
// client for. Paths pass through helpers (`const reviewPath = (id) => ...`,
// `withQuery(...)`, a `const path = ...` earlier in the function, a wrapper
// like `send(path, method, body)`), so each call's path expression is
// evaluated, not just matched as a literal. A call that cannot be resolved is
// reported as unresolved, never skipped.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** A route as the SDK and the UI both spell it: no leading slash, no query, `{}` for every parameter. */
export const normRoute = (p) =>
  p
    .replace(/^\//, '')
    .replace(/\$\{[^}]*\}/g, '{}')
    .replace(/\{[^}]*\}/g, '{}')
    .replace(/\?.*$/, '')
    .replace(/\/$/, '')

/** The "METHOD route" keys of every route the vendored SDK implements. */
export function sdkRoutes(root) {
  const sdk = readFileSync(join(root, 'node_modules/@theoremharness/sdk/dist/index.js'), 'utf8')
  const covered = new Set()
  for (const m of sdk.matchAll(/(["`])(api\/[^"`]+)\1[\s\S]{0,260}?method: "(GET|POST|PUT|PATCH|DELETE)"/g))
    covered.add(`${m[3]} ${normRoute(m[2])}`)
  return covered
}

const walk = (d) =>
  readdirSync(d).flatMap((name) => {
    const p = join(d, name)
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : []
  })

/** Index of the bracket closing the one at `open`, skipping strings and template text. */
function closeOf(text, open) {
  if ("'\"`".includes(text[open])) return stringEnd(text, open)
  const pairs = { '(': ')', '[': ']', '{': '}' }
  const stack = []
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (c === "'" || c === '"') {
      i++
      while (i < text.length && text[i] !== c) i += text[i] === '\\' ? 2 : 1
    } else if (c === '`') {
      i++
      while (i < text.length && text[i] !== '`') {
        if (text[i] === '\\') i += 2
        else if (text[i] === '$' && text[i + 1] === '{') {
          const end = closeOf(text, i + 1)
          if (end < 0) return -1
          i = end + 1
        }
        else i++
      }
    } else if (pairs[c]) stack.push(pairs[c])
    else if (c === stack[stack.length - 1]) {
      stack.pop()
      if (!stack.length) return i
    }
  }
  return -1
}

/** The top-level comma-separated pieces of the text between a call's parentheses. */
function splitArgs(inner) {
  const out = []
  let start = 0
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if ("([{`'\"".includes(c)) {
      const close = c === '`' || c === "'" || c === '"' ? closeOf(inner, i) : closeOf(inner, i)
      i = close < 0 ? inner.length : close
    } else if (c === ',') {
      out.push(inner.slice(start, i).trim())
      start = i + 1
    }
  }
  if (inner.slice(start).trim()) out.push(inner.slice(start).trim())
  return out
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length

export function scanTheoremJson(root) {
  const covered = sdkRoutes(root)
  const rows = []
  for (const file of walk(join(root, 'src/lib/theorem'))) {
    const rel = file.replace(`${root}/`, '')
    if (rel.endsWith('passthrough.ts')) continue
    const text = readFileSync(file, 'utf8')
    const sites = []
    for (const m of text.matchAll(/theoremJson\s*(?:<[^()]*?>)?\s*\(/g)) {
      const lineStart = text.lastIndexOf('\n', m.index) + 1
      if (/^\s*(\/\/|\*|\/\*)/.test(text.slice(lineStart, m.index + 1))) continue
      const open = m.index + m[0].length - 1
      sites.push({ index: m.index, args: splitArgs(text.slice(open + 1, closeOf(text, open))) })
    }
    for (const site of sites) {
      const results = resolveSite(text, site)
      for (const r of results) {
        const route = r.route === undefined ? undefined : r.route
        const key = route === undefined || r.method === undefined ? undefined : `${r.method} ${normRoute(route)}`
        rows.push({
          file: rel,
          line: lineOf(text, site.index),
          method: r.method,
          route,
          unresolved: key === undefined ? r.why ?? 'unresolved' : undefined,
          covered: key !== undefined && covered.has(key),
        })
      }
    }
  }
  // a wrapper called from several places resolves each call; one row per distinct site, route and method
  const seen = new Set()
  return rows.filter((r) => {
    const key = `${r.file}:${r.line} ${r.method} ${r.route} ${r.unresolved}`
    return seen.has(key) ? false : seen.add(key)
  })
}

/** The text of a `const name = ...` (or `function name`) definition nearest before `index`. */
function definition(text, name, index) {
  const re = new RegExp(`(?:const|let)\\s+${name}\\b[^=\\n]*=\\s*|function\\s+${name}\\b`, 'g')
  const all = [...text.matchAll(re)]
  const found = all.filter((m) => m.index < index).pop() ?? all[0]
  if (!found) return undefined
  const start = found.index + found[0].length
  return { start, header: found[0], text: text.slice(start, start + 1200), index: found.index }
}

/** Evaluate a path or method expression to a string with `{}` standing for each parameter. `params` maps a name to a value supplied by a caller. */
function evalExpr(text, expr, index, params = {}, depth = 0) {
  expr = expr.trim()
  if (depth > 8) return undefined
  let m
  if ((m = /^(['"])(.*)\1$/s.exec(expr))) return m[2]
  if (expr.startsWith('`')) {
    let out = ''
    for (let i = 1; i < expr.length - 1; i++) {
      if (expr[i] === '$' && expr[i + 1] === '{') {
        const close = closeOf(expr, i + 1)
        if (close < 0) return undefined
        out += evalPart(text, expr.slice(i + 2, close), index, params, depth + 1)
        i = close
      } else out += expr[i]
    }
    return out
  }
  if (/^[\w.]+\(/.test(expr)) {
    const fn = /^([\w.]+)\(/.exec(expr)[1]
    const open = fn.length
    const args = splitArgs(expr.slice(open + 1, closeOf(expr, open)))
    if (fn === 'withQuery') return evalExpr(text, args[0], index, params, depth + 1)
    const def = definition(text, fn, index)
    if (def) {
      const arrow = /^\(([^)]*)\)(?:\s*:\s*[^=]+)?\s*=>\s*/.exec(def.text) ?? /^(\w+)\s*=>\s*/.exec(def.text)
      const names = arrow ? arrow[1].split(',').map((s) => s.trim().replace(/[?:=].*$/, '')) : []
      const body = arrow ? def.text.slice(arrow[0].length) : undefined
      if (body && /^[`'"]/.test(body.trim())) {
        const lit = body.trim()
        const end = closeOf(lit, 0) >= 0 ? closeOf(lit, 0) : lit.length - 1
        const inner = {}
        names.forEach((n, i) => (inner[n] = args[i] === undefined ? '{}' : evalExpr(text, args[i], index, params, depth + 1) ?? '{}'))
        return evalExpr(text, lit.slice(0, end + 1), def.index, inner, depth + 1)
      }
    }
    return undefined
  }
  if (/^[A-Za-z_$][\w$]*$/.test(expr)) {
    if (expr in params) return params[expr]
    const def = definition(text, expr, index)
    if (def && !/^(async\s*)?(<[^>]*>\s*)?(\([^)]*\)|\w+)\s*(:[^=]+)?=>/.test(def.text)) {
      const value = def.text.trimStart()
      const end = expr2end(value)
      return evalExpr(text, value.slice(0, end), def.index, params, depth + 1)
    }
    return undefined
  }
  if ((m = /^(.+?)\s*\?\s*(.+?)\s*:\s*(.+)$/s.exec(expr))) return undefined
  return undefined
}

/** Where a const's initialiser ends: at the newline before the next statement, brackets balanced. */
function expr2end(value) {
  let i = 0
  while (i < value.length) {
    const c = value[i]
    if ("([{`'\"".includes(c)) {
      const close = closeOf(value, i)
      if (close < 0) return value.length
      i = close + 1
    } else if (c === '\n' || c === ';') {
      // a continuation line starts with an operator
      if (c === '\n' && /^\s*[+?:.]/.test(value.slice(i + 1, i + 40))) i++
      else return i
    } else i++
  }
  return value.length
}

/** A `${...}` part: a literal or constant substitutes its text, anything else is a parameter. */
function evalPart(text, expr, index, params, depth) {
  const v = /^\s*[\w.]+\s*$/.test(expr) || /^\s*[\w.]+\(/.test(expr) ? evalExpr(text, expr, index, params, depth) : undefined
  // a call such as encodeURIComponent(id) or part(id) is a parameter, not a path
  if (/^\s*(encodeURIComponent|enc|part|String)\s*\(/.test(expr)) return '{}'
  return v === undefined ? '{}' : v
}

/** The method expression of a call: an options literal, a shorthand, or a named options object. */
function methodOf(text, site) {
  const opts = site.args[1]
  if (opts === undefined) return 'GET'
  const lit = /method:\s*['"](\w+)['"]/.exec(opts)
  if (lit) return lit[1]
  if (!/method/.test(opts) && opts.startsWith('{')) return 'GET'
  return undefined
}

/** The enclosing function's name and parameter names for a call at `index`. */
function enclosing(text, index) {
  const head = text.slice(0, index)
  const re = /(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:<[^>]*>\s*)?\(([^)]*)\)\s*(?::[^=]+)?=>|function\s+(\w+)\s*(?:<[^>]*>)?\(([^)]*)\)/g
  let last
  for (const m of head.matchAll(re)) last = m
  if (!last) return undefined
  const params = (last[2] ?? last[4]).split(',').map((s) => s.trim().replace(/[?:=].*$/s, '')).filter(Boolean)
  return { name: last[1] ?? last[3], params }
}

function resolveSite(text, site) {
  const method = methodOf(text, site)
  const pathExpr = site.args[0]
  const route = evalExpr(text, pathExpr, site.index)
  if (route !== undefined && method !== undefined) return [{ route, method }]
  // `const { path, init } = fooRequest(...)`: the request builder returns the route and method.
  const built = new RegExp(`const\\s*\\{[^}]*\\}\\s*=\\s*(\\w+)\\(`, 'g')
  const builder = [...text.slice(0, site.index).matchAll(built)].pop()
  if (builder && /^\w+$/.test(pathExpr.trim()) && /\bpath\b/.test(pathExpr)) {
    const def = definition(text, builder[1], site.index)
    const end = def && text.indexOf('\n}', def.start)
    if (def && end > 0) {
      const body = text.slice(def.start, end)
      const rows = []
      for (const m of body.matchAll(/\bpath:\s*([^\n]+?),?\n[\s\S]*?method:\s*['"](\w+)['"]/g))
        rows.push({ route: evalExpr(text, m[1], def.index), method: m[2] })
      if (rows.length) return rows
    }
  }
  // The path or method arrives through a wrapper's parameters: resolve each call of the wrapper.
  const fn = enclosing(text, site.index)
  const optsText = site.args[1] ?? ''
  const methodParam = /\bmethod\b/.test(optsText) ? 'method' : undefined
  if (fn && fn.params.length) {
    const calls = []
    for (const m of text.matchAll(new RegExp(`(?<![\\w.])${fn.name}\\s*(?:<[^()]*?>)?\\(`, 'g'))) {
      const open = m.index + m[0].length - 1
      if (/(?:const|let|function)\s+$/.test(text.slice(0, m.index))) continue
      calls.push({ at: m.index, args: splitArgs(text.slice(open + 1, closeOf(text, open))) })
    }
    const pi = fn.params.indexOf(pathExpr.trim())
    const mi = methodParam ? fn.params.indexOf('method') : -1
    if (calls.length && (pi >= 0 || mi >= 0)) {
      return calls.map((c) => {
        const params = {}
        const pathValue = pi >= 0 ? evalExpr(text, c.args[pi] ?? '', c.at) : route
        const methodValue = mi >= 0 ? evalExpr(text, c.args[mi] ?? "'GET'", c.at) ?? undefined : method
        return { route: pathValue, method: methodValue ?? (mi >= 0 && c.args[mi] === undefined ? 'GET' : undefined), why: `wrapper ${fn.name}` }
      })
    }
  }
  // A shared options object (`init`) built earlier in the function: read its method literal.
  if (route !== undefined && /^\w+$/.test(optsText)) {
    const body = text.slice(Math.max(0, site.index - 1500), site.index)
    const methods = new Set([...body.matchAll(/method:\s*['"](\w+)['"]/g)].map((m) => m[1]))
    if (methods.size === 1) return [{ route, method: [...methods][0] }]
  }
  return [{ route, method, why: route === undefined ? `path ${pathExpr.slice(0, 60)}` : `method ${optsText.slice(0, 40)}` }]
}

/** Index of the quote or backtick closing the string that opens at `open`. */
function stringEnd(text, open) {
  const q = text[open]
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (q === '`' && text[i] === '$' && text[i + 1] === '{') { i = closeOf(text, i + 1); if (i < 0) return -1 }
    else if (text[i] === q) return i
  }
  return -1
}
