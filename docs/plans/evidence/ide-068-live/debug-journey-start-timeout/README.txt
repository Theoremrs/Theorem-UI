IDE-068 launch/debug journey, FAILED attempt with the committed journey revision (about 04:28Z 2026-12-16).

Driver: scripts/e2e/terminal-ide-adapter/ide-068-debug-journey.mjs (committed revision), same stack and
host binding as ../debug-journey/. The run first wrote to ../debug-journey/ and was moved here, so the
evidence URIs inside run.ndjson and journey-summary.json name debug-journey/; the files listed are the
ide-068-debug-1797395290768-* files in this directory.

Result: FAILED (journey-summary.json). The build row held (dbg-44e07cfc/prog, Mach-O cffaedfe). lldb-dap
debug.start returned ide_operation_failed "timed out waiting for breakpoint"; the breakpoint, variables
and step rows failed, and the run ended on an infrastructure error (no frame to press).

Cause, from the host and the system log, not from this journey: the debuggee was stuck in dyld open() of
its own executable on /Volumes/SSD Samsung. From 04:14Z the system log records
tcc_server_message_request_authorization(kTCCServiceSystemPolicyRemovableVolumes) failing and then
"(Sandbox) watchdog expired for approval entry" for this process tree; every readdir on the volume hangs
about 20 s and returns EINTR. lldb and lldb-dap on the internal disk work (0.95 s). This is a machine
permission state, not a product defect; it blocks further live runs until removable-volume access is
restored for the stack's processes in System Settings.

Secondary product findings shown by this run: the host's debug.start waits a fixed 10 s by default and the
Debug panel passes no timeout_ms, so a slow launch surfaces as a failed start; after the failed start the
host's lldb-dap process stays alive until disconnect.

Later (2026-12-16): the committed revision held 10 of 10 on an internal-disk sandbox; see ../debug-journey-run9/.
