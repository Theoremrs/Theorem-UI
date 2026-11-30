# Run inspector entry points (manifest.nuon). `nu main.nu headless` produces records without a
# terminal; `nu main.nu interactive` needs one and opens a pane-local TUI.
use inspector.nu

# Headless: the runs (or one run) as structured data. No view is mounted and no key is simulated.
def "main headless" [--handle: string]: nothing -> record {
  if $handle == null {
    let rows = inspector runs
    {entry: headless, coverage: snapshot, runs: $rows}
  } else {
    {entry: headless, coverage: snapshot, run: (inspector detail $handle)}
  }
}

# Interactive: browse runs; a proposed stop is confirmed outside the TUI, then sent once.
def "main interactive" []: nothing -> any {
  let rows = inspector runs
  let result = inspector view $rows | tui run
  if $result.action != submit { return }
  let pick = $result.selected
  if ($pick | describe) =~ "record" and ($pick.intent? == stop) {
    let answer = input $"Stop run ($pick.handle) through the run owner? [y/N] "
    if $answer != y { print "Not sent."; return }
    let outcome = inspector stop $pick.handle
    if $outcome.outcome == uncertain {
      print $"Uncertain: resend with --request-id ($outcome.request_id), not a new request."
    }
    $outcome
  } else {
    inspector detail $pick.handle
  }
}

def main [] { help main }
