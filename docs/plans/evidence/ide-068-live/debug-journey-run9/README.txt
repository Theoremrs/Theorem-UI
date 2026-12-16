IDE-068 launch/debug journey in the mounted /code route, live run 9 on the local stack, with the
committed journey revision (SPEC-THEOREM-IDE-0.1 rev 0.4: IDE-068 launch/debug row; IDE-034 debugger
workflow).

Driver: scripts/e2e/terminal-ide-adapter/ide-068-debug-journey.mjs at theorem-ui ecd61590 over
adapter.mjs (Chrome 158 driven by playwright-core against http://localhost:3102/code). The hello line
of run.ndjson records ui ecd61590, host 98a662fc8d, termide 2fd46141; terminal wasm 90cf375e...,
host 2021f0f7..., termide integration 4e894549... The UI tree also held the uncommitted
vite.config.ts change committed right after as theorem-ui cbaf12da (same content); the hello line
was read before that commit. Run 2026-12-16, files written 12:57:11 to 12:57:46 local (end of run).

Sandbox: /Users/travisgilbert/.theorem/e2e-internal/sandbox-theorem-ui, on the internal disk. The
workspace was rebound to it through POST .../checkout. On the external SSD, debugserver's debuggee
hangs in dyld's open() of its own executable (removable-volume access); see
../debug-journey-start-timeout/README.txt and the closeout. macOS Developer Mode on; no security
setting was changed for this run.

Result: HELD, 10 of 10 (journey-summary.json; stdout in run.ndjson).
  1. Built in the mounted Terminal with `cc -g -O0`: dbg-e73483a1/prog is a Mach-O (magic cffaedfe);
     the build marker is on screen.
  2. An unknown profile id is refused on the page (forbidden); lldb-dap starts a session that stops.
  3. The host launched the workspace program (pid 84526, startMethod launch, cwd the sandbox).
  4. Breakpoint in add at line 4 on the page and in the host.
  5. a=2 b=3 on the page and in the host.
  6. Step over: add line 5, sum=5, on the page and in the host.
  7. Pressing frame 0 opens dbg-e73483a1/prog.c in the Editor at Ln 5, Col 1.
  8. Closing and reopening Debug re-reads the stopped session (add line 5 before and after; host
     events 96 and 96) and the network shows four POST .../debug.request answered 200 after reopen.
  9. A raw command (/usr/bin/true) is refused 403 environment_debug_adapter_command_refused; host
     session unchanged.
 10. Continue: exit code 5, stdout "sum=5"; the page shows "Terminated, last stop: step, exit code 5".

Run 8 (not kept here) passed rows 1-6 and died at row 7: the Vite dev server's dependency optimizer
found @rustyreddb/browser/worker only when the Editor's first document open loaded the app database
worker, logged "optimized dependencies changed. reloading", and reloaded the page mid-open. Fixed by
pre-bundling that dependency (theorem-ui cbaf12da). The dev server's reload count stood at 23 before
run 9 and at 23 after it.

Evidence URIs inside run.ndjson and journey-summary.json name the scratchpad directory the run wrote
to (.../scratchpad/debug-rerun9/); the files were copied here unchanged under the same names.

Negative control: ../debug-journey-fault-frame-wrong-line/.
Not covered: deployed (theorem.rs) evidence; attach-to-process; breakpoints set from the Editor gutter.
