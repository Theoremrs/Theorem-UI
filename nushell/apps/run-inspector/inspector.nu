# Run inspector: the shared commands both entries use. Every value comes from the run owner through
# `nu_plugin_theorem`; nothing here caches, invents or relabels a run.

# The runs the owner holds, as a snapshot. Each row keeps its `ref` and `query`.
export def runs []: nothing -> table {
  theorem runs list
  | each {|r| {
      handle: $r.handle
      configuration: ($r.configuration? | default "")
      state: $r.state
      exit_code: $r.exit_code?
      started_at_ms: $r.started_at_ms?
      ref: $r.ref
      query: $r.query
    } }
}

# One run's state and output so far (cumulative, not a delta).
export def detail [handle: string]: nothing -> record {
  theorem runs show $handle
}

# Text for the preview pane. A failed read is shown as the owner's words, not as an empty run.
export def describe [row: record]: nothing -> string {
  let d = try { detail $row.handle } catch {|e| return $"unavailable: ($e.msg)" }
  [
    $"run ($d.handle)  state: ($d.state)  exit: ($d.exit_code? | default '-')"
    $"read ($d.query.coverage) at ($d.query.read_at_ms) ms, epoch ($d.query.epoch)"
    ""
    "stdout:" ($d.stdout? | default "")
    "stderr:" ($d.stderr? | default "")
  ] | str join "\n"
}

# Stop a run through the run owner. The outcome record is returned as the owner gave it; an
# `uncertain` outcome must be resent with the same request id, never a new one.
export def stop [handle: string, --request-id: string]: nothing -> record {
  if $request_id == null { theorem runs stop $handle } else { theorem runs stop $handle --request-id $request_id }
}

# The interactive view, without running it, so `tui debug` can render and replay it headlessly.
# `x` proposes stopping the highlighted run; nothing is sent from inside the view.
export def view [rows: table]: nothing -> any {
  let read = ($rows | get 0?.query?.read_at_ms? | default "never")
  $rows
  | select handle configuration state exit_code
  | tui label --titlebar "Run inspector"
  | tui label --status $"snapshot read at ($read) ms | enter: open | x: propose stop | q: quit"
  | tui split --sizes ["45%" "1fr"] [
      (tui table --id runs --focus --columns [handle configuration state exit_code])
      (tui preview --from runs --title output {|row| describe $row })
    ]
  | tui bind x {|s| {action: submit, selected: {intent: stop, handle: $s.selected.handle}} }
}
