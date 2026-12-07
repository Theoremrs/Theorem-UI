//! The generated adapter module: one Nu command per operation the workspace host listed, projected
//! from its own capability listing (SDK §4.3: "Generate command signatures, help and typed bindings
//! from admitted canonical capability descriptors").
//!
//! This is a projection, not a second catalog. Every generated command names one operation the host
//! listed and dispatches it through `theorem invoke` on the canonical envelope, so the owner's
//! outcomes, receipts, revision conflicts, idempotency keys and exact integer encoding stay the
//! bridge's rules. The output is deterministic: the same listing always produces the same bytes, so
//! a generated module can be checked in, diffed, and cached.
//!
//! Nothing here is a promise about what the host will serve. Admission is re-checked when a command
//! runs, by the same gate `theorem invoke` uses, so a command generated while its operation was
//! unready refuses with the host's reason until the host readies it, and one whose operation has
//! left the listing refuses with `unlisted` instead of sending anything.

use std::collections::HashMap;
use std::fmt::Write as _;

use theorem_bridge::catalog::{Availability, Capabilities, Declaration};

/// The schema word the generated source records about itself.
pub const SCHEMA_MARK: &str = "theorem.nu-adapters/0";

/// The helper every generated command merges its flags through. A prefixed name, because a bare
/// `merge` would shadow nothing in Nu but reads as a builtin a later Nu could add.
const MERGE_HELPER: &str = "theorem-adapters-merge";

/// The variables a generated command body uses. A declared property whose flag would bind one of
/// these gets no flag: `--input` and `--request-id` are the envelope's own, and `$flags` and
/// `$arguments` are the merge's. Reserving the variable catches both spellings of a name (`input`,
/// `request-id`, and any dashed form that collapses to the same identifier).
const RESERVED_VARIABLES: [&str; 4] = ["arguments", "flags", "input", "request_id"];

/// The JSON Schema types the canonical registry uses for an operation argument, in the order a
/// generated description names them. `null` is last because it declares an absence, not a shape.
const VALUE_TYPES: [&str; 6] = ["string", "integer", "number", "boolean", "object", "array"];

/// Whether a host operation word can be a Nu command name. Every operation the hosts advertise is
/// built from dots and alphanumerics; a word outside this set cannot be called, so it is reported
/// rather than emitted — one unparseable `export def` would break the whole module.
fn is_command_word(operation: &str) -> bool {
    !operation.is_empty()
        && operation
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | '/' | ':'))
}

/// Whether a declared property name can be a Nu flag: ASCII letters, digits, `-` and `_`, starting
/// with a letter or underscore.
fn is_flag_name(property: &str) -> bool {
    let mut chars = property.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The variable Nu binds a flag to: `--bad-name` is `$bad_name`.
fn flag_variable(flag: &str) -> String {
    flag.replace('-', "_")
}

/// The types one property schema declares, as the host's own words, ordered by `VALUE_TYPES` with
/// unrecognised words after them. An absent type yields nothing, which the caller describes as
/// "any type the host declared" rather than inventing one.
fn declared_types(schema: &serde_json::Value) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    let mut consider = |value: Option<&serde_json::Value>| {
        if let Some(word) = value.and_then(serde_json::Value::as_str)
            && !found.iter().any(|f| f == word)
        {
            found.push(word.to_owned());
        }
    };
    let direct = schema.get("type");
    consider(direct);
    // `"type": ["string", "null"]` is the same declaration written inline.
    if let Some(types) = direct.and_then(serde_json::Value::as_array) {
        for word in types {
            consider(Some(word));
        }
    }
    for combinator in ["anyOf", "oneOf", "allOf"] {
        if let Some(branches) = schema.get(combinator).and_then(serde_json::Value::as_array) {
            for branch in branches {
                consider(branch.get("type"));
            }
        }
    }
    found.sort_by_key(|word| (type_rank(word), word.clone()));
    found
}

/// Where a declared type word sits in the order a generated description names them: value types
/// first, `null` next because it declares an absence rather than a shape, and anything the host
/// called by another word last, in its own spelling.
fn type_rank(word: &str) -> usize {
    match VALUE_TYPES.iter().position(|w| *w == word) {
        Some(i) => i,
        None if word == "null" => VALUE_TYPES.len(),
        None => VALUE_TYPES.len() + 1,
    }
}

/// The flag a declared property becomes: its Nu type, or a switch for a declared boolean (Nu allows
/// no type annotation on one).
///
/// Only a declared string, object or array gets a typed flag, because those are the types whose Nu
/// parsing cannot change what the caller wrote. An integer is `any`: Nu parses `--count 10` as an
/// int and would refuse the same field given as IntegerText, which the exact-value rules require
/// the bridge to carry through. A nullable property is `any`: no Nu flag type holds both a value
/// and an explicit null, and `--rev null` would arrive as the string "null".
fn flag_type(schema: &serde_json::Value) -> Option<&'static str> {
    let types = declared_types(schema);
    if types.len() != 1 {
        return Some("any");
    }
    match types[0].as_str() {
        "string" => Some("string"),
        "object" => Some("record"),
        "array" => Some("list<any>"),
        // A declared boolean is a switch, which carries no type; `None` says so.
        "boolean" => None,
        _ => Some("any"),
    }
}

/// One declared property that became a flag.
struct Flag {
    /// The owner's own field name, which is what reaches the host.
    name: String,
    /// The Nu type, or `None` for a switch.
    nu_type: Option<&'static str>,
    /// The host's words for what it declared, in the flag's description.
    declares: String,
}

/// What a declaration's input schema yields for a generated signature.
struct Input {
    /// Flags, ordered by the owner's field name.
    flags: Vec<Flag>,
    /// Every property the owner declared required, whether or not it got a flag. A required
    /// property with no flag is still required, and the merge checks it in `--input`.
    required: Vec<String>,
    /// Declared properties with no flag of their own, named in the help so they are not lost.
    unflaggable: Vec<String>,
}

/// Reads a declaration's input schema into flags, required names and the properties that cannot be
/// flags. A declaration with no inline schema yields no flags: `input_schema_ref` alone names a
/// type and cannot produce a typed binding, so the whole input goes in `--input`.
fn input_of(declaration: Option<&Declaration>) -> Input {
    let schema = declaration.and_then(|d| d.input_schema.as_ref());
    let properties = schema.and_then(|s| s.get("properties"));
    let names: Vec<String> = properties
        .and_then(serde_json::Value::as_object)
        .map(|map| map.keys().cloned().collect())
        .unwrap_or_default();
    let required = schema
        .map(|s| {
            s.get("required")
                .and_then(serde_json::Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter_map(serde_json::Value::as_str)
                        .map(str::to_owned)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default()
        })
        .unwrap_or_default();

    // Two properties whose flags would bind the same variable (`bad-name` and `bad_name` both bind
    // `$bad_name`) cannot share one flag, so neither is generated; both stay reachable in `--input`.
    let mut variables: HashMap<String, usize> = HashMap::new();
    for name in &names {
        if is_flag_name(name) {
            *variables.entry(flag_variable(name)).or_default() += 1;
        }
    }
    let mut unflaggable: Vec<String> = names
        .iter()
        .filter(|name| {
            !is_flag_name(name)
                || variables[&flag_variable(name)] > 1
                || RESERVED_VARIABLES.contains(&flag_variable(name).as_str())
        })
        .cloned()
        .collect();
    unflaggable.sort();

    let mut flags: Vec<Flag> = names
        .iter()
        .filter(|name| !unflaggable.contains(name))
        .map(|name| {
            let schema = properties
                .and_then(|p| p.get(name.as_str()))
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            let types = declared_types(&schema)
                .iter()
                .map(|t| one_line(t))
                .collect::<Vec<_>>()
                .join(" or ");
            let declares = match flag_type(&schema) {
                None if types.is_empty() => "boolean (a switch)".to_owned(),
                None => format!("{types} (a switch: giving it asserts true)"),
                Some(_) if types.is_empty() => "any type the host declared".to_owned(),
                Some(_) => types,
            };
            Flag {
                name: name.clone(),
                nu_type: flag_type(&schema),
                declares,
            }
        })
        .collect();
    flags.sort_by(|a, b| a.name.cmp(&b.name));

    let mut required: Vec<String> = required;
    required.sort();
    required.dedup();
    Input {
        flags,
        required,
        unflaggable,
    }
}

/// A host's own words, collapsed onto one line so a declaration can name a reason but never write
/// a line of Nu source.
///
/// Every host string that reaches a generated comment passes through here. A Nu comment ends at the
/// line break, so one `\n` in a listing field is all a host needs to close the comment and put the
/// rest of its text on a line the parser reads as code — and `export-env { … }` written that way
/// runs when the saved module is `use`d.
fn one_line(words: &str) -> String {
    words.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A host word as a quoted Nu string literal, so it arrives at the owner as the exact bytes it was
/// declared with whatever the word contains.
///
/// Nu honours `\\`, `\"` and `\u{…}` in a plain double-quoted literal and interpolates nothing in
/// one (`$x` stays text), so a doubled quote or backslash is the only way a key can end the literal
/// early. Control characters, including a line break, are written as `\u{…}` so the literal stays
/// on one line of source. A key that cannot be written this way is not silently shortened or
/// dropped: it is the name the owner declared, and it is checked as spelled.
fn nu_literal(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            // Nu's escape is hexadecimal and brace-delimited: `\u{a}` is a line feed, `\u{10}`
            // is U+0010. Writing the code point in decimal would silently rename the owner's
            // field, which is the defect this encoder exists to prevent.
            c if c.is_control() => {
                let _ = write!(out, "\\u{{{:x}}}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// One help line reporting what the host declared, or that it declared nothing.
fn declared(key: &str, text: Option<&str>) -> String {
    match text.map(one_line) {
        Some(text) if !text.is_empty() => format!("#   {key}: {text}"),
        _ => format!("#   {key}: (none declared)"),
    }
}

/// The generated source for one listed operation.
fn command_source(caps: &Capabilities, operation: &str) -> String {
    let declaration = caps.declaration(operation);
    let kind = declaration.as_ref().and_then(|d| d.kind.as_deref());
    let classification = caps.effect_source(operation);
    let Input {
        flags,
        required,
        unflaggable,
    } = input_of(declaration.as_ref());
    let effects = match declaration.as_ref().map(|d| {
        d.ranked_effects()
            .iter()
            .map(|e| one_line(e))
            .collect::<Vec<_>>()
            .join(", ")
    }) {
        Some(text) if !text.is_empty() => text,
        _ => "none declared".to_owned(),
    };
    let scopes: Option<String> = declaration
        .as_ref()
        .filter(|d| !d.required_principal_scopes.is_empty())
        .map(|d| {
            let mut scopes = d.required_principal_scopes.clone();
            scopes.sort();
            scopes.join(", ")
        });

    let mut out = String::new();
    let summary = match kind {
        Some(kind) => format!(
            "{operation} — the host declares a {} effect, classified {classification}.",
            one_line(kind)
        ),
        None => format!("{operation} — the host lists it and declares nothing about what it does."),
    };
    let _ = writeln!(out, "# {summary}");
    let _ = writeln!(out, "#");
    let _ = writeln!(out, "{}", declared("kind", kind));
    let _ = writeln!(out, "#   effects: {effects}");
    let _ = writeln!(out, "#   effect classification: {classification}");
    let _ = writeln!(
        out,
        "{}",
        declared(
            "idempotency",
            declaration.as_ref().and_then(|d| d.idempotency.as_deref())
        )
    );
    let _ = writeln!(out, "{}", declared("scopes", scopes.as_deref()));
    let _ = writeln!(
        out,
        "{}",
        declared(
            "input schema",
            declaration
                .as_ref()
                .and_then(|d| d.input_schema_ref.as_deref())
        )
    );
    let _ = writeln!(
        out,
        "{}",
        declared(
            "output schema",
            declaration
                .as_ref()
                .and_then(|d| d.output_schema_ref.as_deref())
        )
    );
    match caps.availability(operation) {
        Availability::Available => {
            let _ = writeln!(out, "#   sendable now: yes");
        }
        Availability::Unavailable { reason, .. } => {
            let _ = writeln!(out, "#   sendable now: no");
            let _ = writeln!(out, "#   the host's reason: {}", one_line(&reason));
            let _ = writeln!(
                out,
                "#   It is generated anyway: admission is checked when it runs,"
            );
            let _ = writeln!(
                out,
                "#   so this refuses with the host's reason until the host serves it."
            );
        }
    }
    // A row that can serve may still carry the host's own words about it. They are the host's to
    // say and the caller's to read, and they are taken as one line of text that can never become
    // source: a reason naming a line break is collapsed, not emitted.
    if let Some(reason) = caps
        .entry(operation)
        .and_then(|e| e.reason.as_deref())
        .filter(|r| !one_line(r).is_empty())
    {
        let _ = writeln!(out, "#   the host says: {}", one_line(reason));
    }
    if !required.is_empty() || !unflaggable.is_empty() {
        let _ = writeln!(out, "#");
    }
    if !required.is_empty() {
        let _ = writeln!(
            out,
            "# The owner requires {}, checked against what was given before anything is sent.",
            required
                .iter()
                .map(|r| one_line(r))
                .collect::<Vec<_>>()
                .join(", ")
        );
    }
    // A declared integer or a nullable property is taken as `any`, which a reader is entitled to
    // know about, because it looks like an untyped flag and is a deliberate exactness rule.
    let loose: Vec<&Flag> = flags.iter().filter(|f| f.nu_type == Some("any")).collect();
    for flag in &loose {
        let _ = writeln!(
            out,
            "# `{}` is declared {} and taken as written, so no Nu type changes it before the host \
             sees it.",
            flag.name, flag.declares
        );
    }
    for flag in flags.iter().filter(|f| f.nu_type.is_none()) {
        let _ = writeln!(
            out,
            "# `{}` is declared boolean, so it is a switch: giving it asserts true, and an \
             explicit false goes in `--input`.",
            flag.name
        );
    }
    if !unflaggable.is_empty() {
        let _ = writeln!(
            out,
            "# These declared properties have no flag of their own, because their names cannot be \
             Nu flags or would share one variable; give them in `--input`: {}",
            unflaggable
                .iter()
                .map(|u| one_line(u))
                .collect::<Vec<_>>()
                .join(", ")
        );
    }
    let _ = writeln!(out, "export def \"theorem {operation}\" [");
    // One column for every flag's description, the envelope's own flags included, so a signature
    // reads as one table instead of three differently-indented groups.
    const ENVELOPE: [&str; 2] = ["--input: record = {}", "--request-id: string"];
    let width = flags
        .iter()
        .map(|f| match f.nu_type {
            Some(nu_type) => format!("--{}: {nu_type}", f.name).len(),
            None => f.name.len() + 2,
        })
        .chain(ENVELOPE.iter().map(|head| head.len()))
        .max()
        .unwrap_or(0);
    for flag in &flags {
        let head = match flag.nu_type {
            Some(nu_type) => format!("--{}: {nu_type}", flag.name),
            None => format!("--{}", flag.name),
        };
        let _ = writeln!(
            out,
            "  {head:<width$} # the host declares: {}",
            flag.declares,
            width = width
        );
    }
    let _ = writeln!(
        out,
        "  {:<width$} # the arguments with no flag of their own, as written",
        ENVELOPE[0],
        width = width
    );
    let _ = writeln!(
        out,
        "  {:<width$} # idempotency key; resend an uncertain write with the same one",
        ENVELOPE[1],
        width = width
    );
    let _ = writeln!(out, "] {{");
    // The merge is what enforces the owner's required arguments, so it is skipped only when there
    // is nothing to merge *and* nothing to require. A schema whose sole required property cannot
    // be a flag name (`"bad name"`, or the reserved `"input"`) has no flags but still requires an
    // argument, and its command must refuse an empty `--input` rather than send one.
    let body = if flags.is_empty() && required.is_empty() {
        // Nothing to merge and nothing to require: the record the caller wrote is the whole input.
        "$input".to_owned()
    } else {
        let _ = writeln!(out, "  let flags = {{");
        for flag in &flags {
            let variable = format!("${}", flag_variable(&flag.name));
            let value = match flag.nu_type {
                Some(_) => variable,
                // A switch is false when withheld, which is not "unset": only an asserted true
                // becomes an argument, and an explicit false belongs in `--input`.
                None => format!("(if {variable} {{ true }} else {{ null }})"),
            };
            // The owner's field name, as a literal: a flag name cannot contain a quote or a
            // backslash today, and encoding it keeps that a property of this writer rather than of
            // the name filter.
            let _ = writeln!(out, "    {}: {value}", nu_literal(&flag.name));
        }
        let _ = writeln!(out, "  }}");
        let required_list = if required.is_empty() {
            "[]".to_owned()
        } else {
            let names: Vec<String> = required.iter().map(|r| nu_literal(r)).collect();
            format!("[{}]", names.join(" "))
        };
        let _ = writeln!(
            out,
            "  let arguments = {MERGE_HELPER} $flags $input {required_list}"
        );
        "$arguments".to_owned()
    };
    // A withheld key stays withheld so the bridge generates one and prints it; an explicit one is
    // passed through verbatim, which is what lets an uncertain write be resent under the same key.
    let _ = writeln!(out, "  if $request_id == null {{");
    let _ = writeln!(out, "    theorem invoke {operation} {body}");
    let _ = writeln!(out, "  }} else {{");
    let _ = writeln!(
        out,
        "    theorem invoke {operation} {body} --request-id $request_id"
    );
    let _ = writeln!(out, "  }}");
    let _ = writeln!(out, "}}");
    out
}

/// The module source the host's listing projects: one command per listed operation whose name Nu
/// can take as a command word, plus the merge helper they share.
///
/// `plugin_version` is the emitting plugin's own version, recorded so a saved module says what
/// generated it. The output depends only on `caps` and that version: the same inputs always produce
/// the same bytes, in the same order, whatever order the host sent its rows in.
#[must_use]
pub fn module_source(caps: &Capabilities, plugin_version: &str) -> String {
    let mut operations: Vec<&str> = caps
        .operations
        .iter()
        .map(|e| e.operation.as_str())
        .collect();
    operations.sort_unstable();
    let (generated, unusable): (Vec<&str>, Vec<&str>) =
        operations.into_iter().partition(|op| is_command_word(op));
    let sendable = generated
        .iter()
        .filter(|op| caps.availability(op).is_available())
        .count();

    let mut out = String::new();
    let _ = writeln!(
        out,
        "# {SCHEMA_MARK} — generated by nu_plugin_theorem {plugin_version}, from a workspace host's \
         own capability listing. Regenerate it; do not edit it."
    );
    let _ = writeln!(out, "#");
    let _ = writeln!(out, "#   workspace: {}", one_line(&caps.workspace_id));
    let _ = writeln!(out, "#   generation: {}", one_line(&caps.epoch));
    let _ = writeln!(out, "#   cursor: {}", one_line(&caps.cursor));
    let _ = writeln!(out, "#   host version: {}", one_line(&caps.version));
    let _ = writeln!(out, "#   granted by: {}", one_line(&caps.granted_by));
    let _ = writeln!(
        out,
        "#   commands: {} generated from {} listed operations, {} sendable now",
        generated.len(),
        generated.len() + unusable.len(),
        sendable
    );
    for line in [
        "",
        "Every command below is one operation the host listed, dispatched through `theorem invoke`",
        "on the canonical envelope. Outcomes, receipts, revision conflicts, idempotency keys and",
        "exact integer encoding are the bridge's rules, not Nu's: nothing here flattens an owner's",
        "answer into \"ok\" or \"error\".",
        "",
        "An operation's effect comes from what the host declared, never from what its name sounds",
        "like. Where the host declared nothing, the command says `effects: none declared` and the",
        "bridge treats the call as a write, so a lost answer is `uncertain` and never a silent retry.",
        "",
        "Admission is checked when a command runs, not when this file was generated. A command whose",
        "operation has left the host's listing refuses with `unlisted` rather than sending anything.",
        "",
        "Usage:",
        "  plugin use theorem",
        "  use /path/to/theorem-adapters.nu *",
        "  theorem run.list",
        "  theorem run.stop r1 --request-id stop-1",
        "",
        "Arguments with no flag of their own go in `--input` and reach the owner unchanged: an",
        "explicit null, an integer beyond Nu's range as IntegerText, and any field declared under a",
        "name Nu cannot take as a flag. Giving one argument both as a flag and in `--input` is",
        "refused as `theorem::argument_conflict` rather than resolved by precedence.",
    ] {
        let _ = writeln!(
            out,
            "{}",
            if line.is_empty() {
                "#".to_owned()
            } else {
                format!("# {line}")
            }
        );
    }
    if !unusable.is_empty() {
        let _ = writeln!(out, "#");
        let _ = writeln!(
            out,
            "# These listed operations are not generated as commands, because Nu cannot take their"
        );
        let _ = writeln!(
            out,
            "# names as command words. Dispatch them with the generic route instead:"
        );
        for operation in &unusable {
            let _ = writeln!(out, "#   theorem invoke {}", one_line(operation));
        }
    }
    let _ = writeln!(out);
    for line in [
        "# Merges a generated command's flags with its `--input`, then checks the arguments the",
        "# owner declared required. A withheld flag is null and contributes nothing, so an argument",
        "# nobody gave stays missing rather than arriving as an invented empty value.",
    ] {
        let _ = writeln!(out, "{line}");
    }
    let _ = writeln!(
        out,
        "def {MERGE_HELPER} [flags: record, input: record, required: list<string>] {{"
    );
    for line in [
        "  let given = $flags | columns | where {|k| ($flags | get $k) != null}",
        "  let clash = $input | columns | where {|k| $k in $given}",
        "  if ($clash | is-not-empty) {",
        "    error make {",
        "      msg: $\"these arguments arrive twice: ($clash | str join ', '). Give each one once, as a flag or in --input.\"",
        "      code: \"theorem::argument_conflict\"",
        "    }",
        "  }",
        "  let arguments = $given | reduce -f $input {|k, acc| $acc | upsert $k ($flags | get $k)}",
        "  let missing = $required | where {|k| $k not-in ($arguments | columns)}",
        "  if ($missing | is-not-empty) {",
        "    error make {",
        "      msg: $\"the owner requires ($missing | str join ', '), and none was given\"",
        "      code: \"theorem::missing_required_argument\"",
        "    }",
        "  }",
        "  $arguments",
    ] {
        let _ = writeln!(out, "{line}");
    }
    let _ = writeln!(out, "}}");
    for operation in &generated {
        let _ = writeln!(out);
        out.push_str(&command_source(caps, operation));
    }
    out
}
