IDE-068 launch/debug journey in the mounted /code route, live run on the local stack
(SPEC-THEOREM-IDE-0.1 rev 0.4: IDE-068 launch/debug row; IDE-034 debugger workflow).

Driver: scripts/e2e/terminal-ide-adapter/ide-068-debug-journey.mjs over adapter.mjs (Chrome 158 driven by
playwright-core against http://localhost:3102/code). Server and host as recorded on the hello line of
run.ndjson: ui dd4115807eb0, host bd8d76fb389a, termide 2fd461415a0e; terminal wasm 90cf375e...,
host 93e8c693..., termide integration 4e894549... The host binding
(/Volumes/SSD Samsung/theorem-e2e/environment-hosts.json) grants the e2e principal and offers the
lldb-dap debug adapter profile. macOS Developer Mode on.

Arrangement: the journey writes Modes/code.page.json through the Files API (PUT /api/files/v1/content
from the signed-in page) so /code mounts a Debug panel, and restores or deletes the file afterwards. It
does not use the page owner: the e2e OAuth client has no pages:read/pages:write scope, so
/api/pages/v1 answers 403 page_operation_forbidden.

Result: HELD, 10 of 10 (journey-summary.json; stdout in run.ndjson). Run at about 04:08-04:19Z
2026-12-16.
  1. The program is built in the mounted Terminal (Start Shell, `cc -g -O0`): dbg-38a6d4d2/prog is a
     Mach-O executable on disk (magic cffaedfe) and the build marker is on screen.
  2. An unknown profile id is refused on the page (notice code forbidden, the server's reason "No debug
     adapter profile with this id is configured ..."); lldb-dap starts a session that reaches stopped.
  3. The host session launched the workspace program (process name is the sandbox path of
     dbg-38a6d4d2/prog, startMethod launch), with a live thread and the sandbox as cwd.
  4. The breakpoint stops in add at line 4 on the page (Stopped (breakpoint), frames add:4, main:9) and in
     the host session (stopped reason breakpoint).
  5. Variables at the breakpoint: a=2 b=3 on the page and in the host.
  6. Step over: Stopped (step) at add line 5, sum=5, on the page and in the host (reason step).
  7. Pressing frame 0 opens dbg-38a6d4d2/prog.c in the Editor at Ln 5.
  8. Closing and reopening the Debug tab re-reads the same stopped session (add line 5, sum=5); the host
     event count is unchanged (96 before, 96 after).
  9. A debug-adapter request naming a raw command (/usr/bin/true) is refused with 403
     environment_debug_adapter_command_refused; host events, frames and variables unchanged.
 10. Continue: the host session exited with exitCode 5 and stdout "sum=5"; the page shows "Terminated,
     last stop: step, exit code 5".

Journey revision: this run used an earlier revision of ide-068-debug-journey.mjs than the committed one.
The committed revision (a) adds a network clause to row 8 (observe.network must show at least one
finished POST .../operations/debug.request with status 200 after the reopen, so the re-read is proven to
come from the host), (b) bounds the Terminal input-line read at the first blank row and verifies the
typed build line before Enter (the first keystrokes after the shell opens can be dropped), and (c) waits
for the on-screen build marker before reading the executable from disk. The committed revision has not
completed a run: see ../debug-journey-start-timeout/README.txt.

Evidence URIs inside run.ndjson and journey-summary.json name the scratchpad directory the run wrote to
(.../scratchpad/ide068-explore9/); the files were copied here unchanged under the same names.

Fault control: NOT RUN for this revision; run with the committed revision in ../debug-journey-fault-frame-wrong-line/ (row 7 failed alone, as intended). Original note: THEOREM_IDE_ADAPTER_FAULT=debug-frame-wrong-line (mounted.mjs: a frame press is
redirected to the next frame in the list) should fail row 7 alone. It is blocked by the same macOS
removable-volume access failure that stopped later runs. Until it runs, row 7 has no negative control.

Not covered here: deployed (theorem.rs) evidence; attach-to-process; breakpoints set from the Editor
gutter (the breakpoint comes from the launch configuration).
