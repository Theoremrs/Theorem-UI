IDE-068 launch/debug journey, fault control THEOREM_IDE_ADAPTER_FAULT=debug-frame-wrong-line, run
right after ../debug-journey-run9/ on the same stack, sandbox and journey revision.

The fault (mounted.mjs) redirects a frame press to the next frame in the list, so pressing add:5 opens
main's line.

Result: FAILED as intended, on row 7 alone (journey-summary.json; exit 1). The Editor opened
dbg-f3373043/prog.c at "Ln 9, Col 1" where the journey expects Ln 5. The other nine rows held:
build, profile refusal and start, live process, breakpoint, variables, step, remount re-read,
raw-command refusal, continue to exit 5. This is row 7's negative control: the check reads the
Editor's own line, not the frame that was pressed.

Evidence URIs name .../scratchpad/debug-fault1/; files copied unchanged.
