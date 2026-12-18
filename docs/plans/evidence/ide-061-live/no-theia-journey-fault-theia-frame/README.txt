Fault control for ../no-theia-journey/: the same journey, binding and built stack, with
THEOREM_IDE_ADAPTER_FAULT=theia-frame (scripts/e2e/terminal-ide-adapter/mounted.mjs), which appends an
iframe loading /theia/index.html once a Code module is mounted.

Result: FAILED (exit 1), as required. Only row 6 failed: the request log holds GET /theia/index.html
(document) and the requests made from that frame. Every other row held. So the clean run's row 6 cannot
pass by capturing nothing.
