// SOURCING: `cadrs_featurescript::syntax` (`netrondev/cadrs` at `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`,
// MIT License; see `spatial/LICENSE-cadrs.md`) parses the script; this module walks the tree it
// gives. Hand-rolled: finding each call's text in the source, because the tree keeps only the
// line an expression starts on, and a form that edits a value has to know where that value is.
//
// A part's features are the modelling calls its script makes, in the order it makes them:
// `fCuboid`, `opExtrude`, `newSketchOnPlane` and every other `op…`, `f…` and `sk…` call. Each
// comes with the entries of the map it is given, so a form can be built for any feature the
// script uses, including one nobody has seen before, the way Onshape builds a feature's dialog
// from the feature's own declaration. An entry knows the parameters it reads, through `var`s
// too, and a plain number with its unit is read as a value a form can set.

use std::collections::{BTreeMap, BTreeSet};

use cadrs_featurescript::syntax::{self, Expr, ExprKind, Function, Item, Source, Stmt, StmtKind};
use serde::Serialize;

/// Units a plain number may carry in a feature's entry.
const UNITS: [&str; 9] = [
    "meter", "centimeter", "millimeter", "inch", "foot", "yard", "degree", "radian", "meters",
];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Literal {
    pub value: f64,
    /// The unit the number is multiplied by, as the script names it.
    pub unit: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureEntry {
    pub key: String,
    /// The entry's value as the script writes it.
    pub text: String,
    /// Where `text` is in the script, in UTF-16 code units (JavaScript string indices).
    pub start: usize,
    pub end: usize,
    /// The parameters (`definition.x`) the value reads, directly or through a `var`.
    pub reads: Vec<String>,
    /// A plain number, with its unit, or a `true`/`false`.
    pub literal: Option<Literal>,
    pub flag: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    /// The function called: `opExtrude`, `fCylinder`, `newSketchOnPlane`.
    pub op: String,
    /// The id it is given, as the script writes it: `makeId("bolt" ~ i)` reads `"bolt" ~ i`.
    pub id: String,
    pub line: usize,
    /// The whole call, in UTF-16 code units.
    pub start: usize,
    pub end: usize,
    /// Made inside a loop, so it may be made more than once.
    pub repeated: bool,
    pub entries: Vec<FeatureEntry>,
    /// A sketch's entities (`skLineSegment`, `skCircle`, …), in order.
    pub sketch: Vec<Feature>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureList {
    pub features: Vec<Feature>,
    /// Why the script could not be read, when it could not.
    pub problem: Option<String>,
}

fn is_feature(name: &str) -> bool {
    let starts = |p: &str| name.starts_with(p) && name[p.len()..].starts_with(char::is_uppercase);
    (starts("op") || starts("f") || starts("sk") || name.starts_with("newSketch")) && name != "skSolve"
}

/// The calls found, before their text is placed.
struct Found {
    op: String,
    line: usize,
    repeated: bool,
    /// For an `sk…` call, the `var` its sketch is held in.
    on_sketch: Option<String>,
    /// For a sketch, the `var` it is held in.
    held_in: Option<String>,
    /// The map argument's entries: key and what the value reads.
    entries: Vec<(String, Vec<String>, Option<Literal>, Option<bool>)>,
    map_arg: Option<usize>,
    id_arg: Option<usize>,
}

struct Walk {
    /// What each `var` reads from `definition`, in the function being walked.
    vars: BTreeMap<String, BTreeSet<String>>,
    definition: String,
    found: Vec<Found>,
}

impl Walk {
    fn reads(&self, e: &Expr, out: &mut BTreeSet<String>) {
        match &e.kind {
            ExprKind::Member(base, field) => {
                if matches!(&base.kind, ExprKind::Name(n) if **n == *self.definition) {
                    out.insert(field.to_string());
                } else {
                    self.reads(base, out);
                }
            }
            ExprKind::Name(n) => {
                if let Some(r) = self.vars.get(&**n) {
                    out.extend(r.iter().cloned());
                }
            }
            ExprKind::Array(items) => items.iter().for_each(|i| self.reads(i, out)),
            ExprKind::Map(entries) => entries.iter().for_each(|(k, v)| {
                self.reads(k, out);
                self.reads(v, out);
            }),
            ExprKind::NewBox(x)
            | ExprKind::Unary(_, x)
            | ExprKind::Deref(x)
            | ExprKind::Is(x, _)
            | ExprKind::As(x, _)
            | ExprKind::Try(x) => self.reads(x, out),
            ExprKind::Binary(_, a, b) | ExprKind::Index(a, b) => {
                self.reads(a, out);
                self.reads(b, out);
            }
            ExprKind::Ternary(a, b, c) => {
                self.reads(a, out);
                self.reads(b, out);
                self.reads(c, out);
            }
            ExprKind::Call(f, args) => {
                self.reads(f, out);
                args.iter().for_each(|a| self.reads(a, out));
            }
            _ => {}
        }
    }

    fn function(&mut self, f: &Function) {
        let saved = (std::mem::take(&mut self.vars), self.definition.clone());
        if let Some(p) = f.params.get(1) {
            self.definition = p.name.to_string();
        }
        if let Some(pre) = &f.precondition {
            self.stmts(pre, false);
        }
        self.stmts(&f.body, false);
        (self.vars, self.definition) = saved;
    }

    fn stmts(&mut self, body: &[Stmt], looped: bool) {
        for s in body {
            self.stmt(s, looped);
        }
    }

    fn stmt(&mut self, s: &Stmt, looped: bool) {
        match &s.kind {
            StmtKind::Let(name, value, _) => {
                if let Some(v) = value {
                    let mut r = BTreeSet::new();
                    self.reads(v, &mut r);
                    self.vars.insert(name.to_string(), r);
                    self.expr(v, looped, Some(name));
                }
            }
            StmtKind::Assign(target, _, value) => {
                if let ExprKind::Name(n) = &target.kind {
                    let mut r = BTreeSet::new();
                    self.reads(value, &mut r);
                    self.vars.entry(n.to_string()).or_default().extend(r);
                }
                self.expr(target, looped, None);
                self.expr(value, looped, None);
            }
            StmtKind::Expr(e) | StmtKind::Throw(e) => self.expr(e, looped, None),
            StmtKind::Return(e) => {
                if let Some(e) = e {
                    self.expr(e, looped, None)
                }
            }
            StmtKind::If(c, then, otherwise) => {
                self.expr(c, looped, None);
                self.stmt(then, looped);
                if let Some(o) = otherwise {
                    self.stmt(o, looped);
                }
            }
            StmtKind::While(c, body) => {
                self.expr(c, true, None);
                self.stmt(body, true);
            }
            StmtKind::For(init, cond, step, body) => {
                if let Some(i) = init {
                    self.stmt(i, looped);
                }
                if let Some(c) = cond {
                    self.expr(c, true, None);
                }
                if let Some(s) = step {
                    self.stmt(s, true);
                }
                self.stmt(body, true);
            }
            StmtKind::ForIn(_, _, e, body) => {
                self.expr(e, looped, None);
                self.stmt(body, true);
            }
            StmtKind::Try(body, catch) => {
                self.stmts(body, looped);
                if let Some((_, c)) = catch {
                    self.stmts(c, looped);
                }
            }
            StmtKind::Block(body) => self.stmts(body, looped),
            StmtKind::Break | StmtKind::Continue => {}
        }
    }

    fn expr(&mut self, e: &Expr, looped: bool, held_in: Option<&str>) {
        match &e.kind {
            ExprKind::Call(callee, args) => {
                // Arguments first: a call inside another's arguments is made before it.
                for a in args {
                    self.expr(a, looped, None);
                }
                if let ExprKind::Name(name) = &callee.kind {
                    if is_feature(name) {
                        self.found.push(self.found_call(name, e.line, args, looped, held_in));
                    }
                } else {
                    self.expr(callee, looped, None);
                }
            }
            ExprKind::Lambda(f) => self.function(f),
            ExprKind::Array(items) => items.iter().for_each(|i| self.expr(i, looped, None)),
            ExprKind::Map(entries) => entries.iter().for_each(|(k, v)| {
                self.expr(k, looped, None);
                self.expr(v, looped, None);
            }),
            ExprKind::NewBox(x)
            | ExprKind::Unary(_, x)
            | ExprKind::Deref(x)
            | ExprKind::Is(x, _)
            | ExprKind::As(x, _)
            | ExprKind::Try(x)
            | ExprKind::Member(x, _) => self.expr(x, looped, None),
            ExprKind::Binary(_, a, b) | ExprKind::Index(a, b) => {
                self.expr(a, looped, None);
                self.expr(b, looped, None);
            }
            ExprKind::Ternary(a, b, c) => {
                self.expr(a, looped, None);
                self.expr(b, looped, None);
                self.expr(c, looped, None);
            }
            _ => {}
        }
    }

    fn found_call(
        &self,
        name: &str,
        line: usize,
        args: &[Expr],
        looped: bool,
        held_in: Option<&str>,
    ) -> Found {
        let map_arg = args.iter().rposition(|a| matches!(a.kind, ExprKind::Map(_)));
        let entries = map_arg
            .and_then(|i| match &args[i].kind {
                ExprKind::Map(entries) => Some(entries),
                _ => None,
            })
            .map(|entries| {
                entries
                    .iter()
                    .map(|(k, v)| {
                        let key = match &k.kind {
                            ExprKind::Str(s) | ExprKind::Name(s) => s.to_string(),
                            _ => String::new(),
                        };
                        let mut r = BTreeSet::new();
                        self.reads(v, &mut r);
                        let flag = match v.kind {
                            ExprKind::Bool(b) => Some(b),
                            _ => None,
                        };
                        (key, r.into_iter().collect(), literal(v), flag)
                    })
                    .collect()
            })
            .unwrap_or_default();
        let sketch_call = name.starts_with("sk");
        Found {
            op: name.to_string(),
            line,
            repeated: looped,
            on_sketch: match args.first().map(|a| &a.kind) {
                Some(ExprKind::Name(n)) if sketch_call => Some(n.to_string()),
                _ => None,
            },
            held_in: name.starts_with("newSketch").then(|| held_in.map(str::to_string)).flatten(),
            entries,
            map_arg,
            id_arg: (!sketch_call && args.len() > 1).then_some(1),
        }
    }
}

/// A plain number, or a number times a unit.
fn literal(e: &Expr) -> Option<Literal> {
    let number = |e: &Expr| match &e.kind {
        ExprKind::Num(n) => Some(*n),
        ExprKind::Unary("-", x) => match x.kind {
            ExprKind::Num(n) => Some(-n),
            _ => None,
        },
        _ => None,
    };
    let unit = |e: &Expr| match &e.kind {
        ExprKind::Name(n) if UNITS.contains(&&**n) => Some(n.to_string()),
        _ => None,
    };
    if let Some(value) = number(e) {
        return Some(Literal { value, unit: None });
    }
    if let ExprKind::Binary("*", a, b) = &e.kind {
        if let (Some(value), Some(unit)) = (number(a), unit(b)) {
            return Some(Literal { value, unit: Some(unit) });
        }
        if let (Some(unit), Some(value)) = (unit(a), number(b)) {
            return Some(Literal { value, unit: Some(unit) });
        }
    }
    None
}

/// Reads the script's features. A script that does not parse has none, and says why.
pub fn read_features(script: &str) -> FeatureList {
    let parsed = match syntax::parse(script) {
        Ok(p) => p,
        Err(e) => {
            return FeatureList {
                features: Vec::new(),
                problem: Some(format!("line {}: {}", e.line, e.message)),
            };
        }
    };
    let mut walk = Walk {
        vars: BTreeMap::new(),
        definition: "definition".to_string(),
        found: Vec::new(),
    };
    match &parsed {
        Source::Lambda(f) => walk.function(f),
        Source::Module(items) => {
            for item in items {
                if let Item::Function(f) | Item::Predicate(f) = item {
                    walk.function(f);
                }
            }
        }
    }

    let text = Text::new(script);
    let mut placed: Vec<(Found, Feature)> = Vec::new();
    // Several calls of one function on one line are found in the order the walk met them.
    let mut seen: BTreeMap<(usize, String), usize> = BTreeMap::new();
    for found in walk.found {
        let nth = seen.entry((found.line, found.op.clone())).or_default();
        let Some(call) = text.call(found.line, &found.op, *nth) else {
            continue;
        };
        *nth += 1;
        let args = text.split(call.open + 1, call.close);
        let id = found
            .id_arg
            .and_then(|i| args.get(i))
            .map(|&(s, e)| id_text(text.slice(s, e)))
            .unwrap_or_default();
        let mut entries = Vec::new();
        if let Some(&(s, e)) = found.map_arg.and_then(|i| args.get(i)) {
            let (s, e) = trim(text.src, s, e);
            if text.src[s..].starts_with('{') && e > s + 1 {
                let pairs = text.split(s + 1, e - 1);
                for ((key, reads, literal, flag), (ps, pe)) in found.entries.iter().zip(pairs) {
                    let Some(colon) = text.colon(ps, pe) else { continue };
                    let (vs, ve) = trim(text.src, colon + 1, pe);
                    entries.push(FeatureEntry {
                        key: key.clone(),
                        text: text.slice(vs, ve).to_string(),
                        start: text.utf16(vs),
                        end: text.utf16(ve),
                        reads: reads.clone(),
                        literal: literal.clone(),
                        flag: *flag,
                    });
                }
            }
        }
        let feature = Feature {
            op: found.op.clone(),
            id,
            line: found.line,
            start: text.utf16(call.name),
            end: text.utf16(call.close + 1),
            repeated: found.repeated,
            entries,
            sketch: Vec::new(),
        };
        placed.push((found, feature));
    }

    // A sketch's entities go with the sketch held in the `var` they draw on.
    let mut features: Vec<Feature> = Vec::new();
    let mut sketches: BTreeMap<String, usize> = BTreeMap::new();
    for (found, feature) in placed {
        if let Some(on) = &found.on_sketch {
            if let Some(&at) = sketches.get(on) {
                features[at].sketch.push(feature);
                continue;
            }
        }
        if let Some(held) = &found.held_in {
            sketches.insert(held.clone(), features.len());
        }
        features.push(feature);
    }
    FeatureList { features, problem: None }
}

/// `makeId("bolt" ~ i)` reads `"bolt" ~ i`; `id + "cut"` reads as written.
fn id_text(arg: &str) -> String {
    let arg = arg.trim();
    match arg.strip_prefix("makeId").map(str::trim_start) {
        Some(rest) if rest.starts_with('(') && rest.ends_with(')') => {
            rest[1..rest.len() - 1].trim().to_string()
        }
        _ => arg.to_string(),
    }
}

fn trim(src: &str, mut s: usize, mut e: usize) -> (usize, usize) {
    let b = src.as_bytes();
    while s < e && b[s].is_ascii_whitespace() {
        s += 1;
    }
    while e > s && b[e - 1].is_ascii_whitespace() {
        e -= 1;
    }
    (s, e)
}

struct Call {
    name: usize,
    open: usize,
    close: usize,
}

/// The script's text, read the way the lexer reads it: strings and comments are not code.
struct Text<'a> {
    src: &'a str,
    /// Byte offset each line starts at.
    lines: Vec<usize>,
    /// For each byte, whether it is code (not in a string or comment).
    code: Vec<bool>,
}

impl<'a> Text<'a> {
    fn new(src: &'a str) -> Self {
        let b = src.as_bytes();
        let mut lines = vec![0];
        let mut code = vec![true; b.len()];
        let mut i = 0;
        while i < b.len() {
            match b[i] {
                b'\n' => {
                    lines.push(i + 1);
                    i += 1;
                }
                b'/' if b.get(i + 1) == Some(&b'/') => {
                    while i < b.len() && b[i] != b'\n' {
                        code[i] = false;
                        i += 1;
                    }
                }
                b'/' if b.get(i + 1) == Some(&b'*') => {
                    let start = i;
                    i += 2;
                    while i < b.len() && !(b[i] == b'*' && b.get(i + 1) == Some(&b'/')) {
                        if b[i] == b'\n' {
                            lines.push(i + 1);
                        }
                        i += 1;
                    }
                    i = (i + 2).min(b.len());
                    code[start..i].iter_mut().for_each(|c| *c = false);
                }
                q @ (b'"' | b'\'') => {
                    let start = i;
                    i += 1;
                    while i < b.len() && b[i] != q {
                        i += if b[i] == b'\\' { 2 } else { 1 };
                    }
                    i = (i + 1).min(b.len());
                    // A string's quotes are code, its insides are not.
                    code[start + 1..i.saturating_sub(1).max(start + 1)]
                        .iter_mut()
                        .for_each(|c| *c = false);
                }
                _ => i += 1,
            }
        }
        Text { src, lines, code }
    }

    fn slice(&self, s: usize, e: usize) -> &'a str {
        &self.src[s..e]
    }

    fn utf16(&self, byte: usize) -> usize {
        self.src[..byte].encode_utf16().count()
    }

    fn is_ident(b: u8) -> bool {
        b.is_ascii_alphanumeric() || b == b'_'
    }

    /// The `nth` call of `name` that starts on `line` (1-based), with its parentheses.
    fn call(&self, line: usize, name: &str, nth: usize) -> Option<Call> {
        let b = self.src.as_bytes();
        let from = *self.lines.get(line.checked_sub(1)?)?;
        let to = self.lines.get(line).copied().unwrap_or(b.len());
        let mut count = 0;
        let mut at = from;
        while let Some(off) = self.src[at..to].find(name) {
            let s = at + off;
            at = s + name.len();
            let before_ok = s == 0 || !Self::is_ident(b[s - 1]);
            let after_ok = at >= b.len() || !Self::is_ident(b[at]);
            if !self.code[s] || !before_ok || !after_ok {
                continue;
            }
            let mut open = at;
            while open < b.len() && b[open].is_ascii_whitespace() {
                open += 1;
            }
            if b.get(open) != Some(&b'(') {
                continue;
            }
            if count < nth {
                count += 1;
                continue;
            }
            let close = self.closing(open)?;
            return Some(Call { name: s, open, close });
        }
        None
    }

    /// The bracket that closes the one at `open`.
    fn closing(&self, open: usize) -> Option<usize> {
        let b = self.src.as_bytes();
        let mut depth = 0i32;
        for i in open..b.len() {
            if !self.code[i] {
                continue;
            }
            match b[i] {
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(i);
                    }
                }
                _ => {}
            }
        }
        None
    }

    /// The comma-separated parts of `s..e`, at the top level.
    fn split(&self, s: usize, e: usize) -> Vec<(usize, usize)> {
        let b = self.src.as_bytes();
        let mut out = Vec::new();
        let mut depth = 0i32;
        let mut from = s;
        for i in s..e {
            if !self.code[i] {
                continue;
            }
            match b[i] {
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth -= 1,
                b',' if depth == 0 => {
                    out.push((from, i));
                    from = i + 1;
                }
                _ => {}
            }
        }
        if !self.src[from..e].trim().is_empty() {
            out.push((from, e));
        }
        out
    }

    /// The `:` between a map entry's key and value.
    fn colon(&self, s: usize, e: usize) -> Option<usize> {
        let b = self.src.as_bytes();
        let mut depth = 0i32;
        for i in s..e {
            if !self.code[i] {
                continue;
            }
            match b[i] {
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth -= 1,
                b':' if depth == 0 => return Some(i),
                _ => {}
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FLANGE: &str = r#"function(context is Context, definition) {
  var sketch = newSketchOnPlane(context, makeId("profile"), { "sketchPlane" : plane(vector(0, 0, 0) * meter, vector(0, -1, 0), vector(1, 0, 0)) });
  var r0 = definition.bore / 2;
  var t = definition.thickness;
  for (var i = 0; i < 6; i += 1) {
    skLineSegment(sketch, "edge" ~ i, { "start" : vector(r0, 0 * meter), "end" : vector(r0, t) });
  }
  skSolve(sketch);
  // opRevolve(context, makeId("not this"), {});
  opRevolve(context, makeId("flange"), {
    "entities" : qSketchRegion(makeId("profile")),
    "axis" : line(vector(0, 0, 0) * meter, vector(0, 0, 1)),
    "angleForward" : 360 * degree
  });
  for (var i = 0; i < definition.bolts; i += 1) {
    fCylinder(context, makeId("bolt" ~ i), { "bottomCenter" : vector(0, 0, 0) * meter, "topCenter" : vector(0, 0, 1) * meter, "radius" : definition.boltHole / 2 });
  }
  opFillet(context, makeId("round"), { "entities" : qCreatedBy(makeId("flange"), EntityType.EDGE), "radius" : 1.5 * millimeter, "isTangent" : true });
}"#;

    #[test]
    fn a_scripts_features_are_its_modelling_calls_in_order() {
        let list = read_features(FLANGE);
        assert!(list.problem.is_none());
        let ops: Vec<_> = list.features.iter().map(|f| (f.op.as_str(), f.id.as_str())).collect();
        assert_eq!(
            ops,
            [
                ("newSketchOnPlane", "\"profile\""),
                ("opRevolve", "\"flange\""),
                ("fCylinder", "\"bolt\" ~ i"),
                ("opFillet", "\"round\""),
            ]
        );
        assert!(list.features[2].repeated && !list.features[1].repeated);
        // The sketch's line is the sketch's, not a feature of its own.
        assert_eq!(list.features[0].sketch.len(), 1);
        assert_eq!(list.features[0].sketch[0].op, "skLineSegment");
        assert_eq!(
            list.features[0].sketch[0].entries[1].reads,
            ["bore".to_string(), "thickness".to_string()]
        );
    }

    #[test]
    fn an_entry_knows_where_it_is_what_it_reads_and_its_value() {
        let list = read_features(FLANGE);
        let utf16: Vec<u16> = FLANGE.encode_utf16().collect();
        let at = |e: &FeatureEntry| String::from_utf16(&utf16[e.start..e.end]).unwrap();
        let revolve = &list.features[1];
        let angle = &revolve.entries[2];
        assert_eq!((angle.key.as_str(), at(angle).as_str()), ("angleForward", "360 * degree"));
        assert_eq!(angle.literal, Some(Literal { value: 360.0, unit: Some("degree".into()) }));
        let radius = &list.features[2].entries[2];
        assert_eq!(at(radius), "definition.boltHole / 2");
        assert_eq!(radius.reads, ["boltHole".to_string()]);
        assert_eq!(radius.literal, None);
        let fillet = &list.features[3];
        assert_eq!(fillet.entries[1].literal, Some(Literal { value: 1.5, unit: Some("millimeter".into()) }));
        assert_eq!(fillet.entries[2].flag, Some(true));
        let call = String::from_utf16(&utf16[fillet.start..fillet.end]).unwrap();
        assert!(call.starts_with("opFillet(") && call.ends_with("})"));
    }

    #[test]
    fn a_script_that_does_not_parse_says_why() {
        let list = read_features("function(context is Context, definition) {\n  opExtrude(context, \n}");
        assert!(list.features.is_empty());
        assert!(list.problem.unwrap().starts_with("line "));
    }
}
