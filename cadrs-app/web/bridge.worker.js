// cadrs-app/bridge in a worker of the CADrs page: making a part's document and rebuilding a
// saved one take the app's own rebuild, which would otherwise stall the app's frames.
// `{ id, call, args }` in, `{ id, value }` or `{ id, error }` out.
import init, * as bridge from "./theorem_cadrs_bridge.js?v=dev";

const ready = (async () => {
  const response = await fetch(new URL("theorem_cadrs_bridge_bg.wasm.gz?v=dev", import.meta.url));
  if (!response.ok) throw new Error(`theorem_cadrs_bridge_bg.wasm.gz: ${response.status}`);
  const wasm = response.body.pipeThrough(new DecompressionStream("gzip"));
  await init({ module_or_path: new Response(wasm, { headers: { "content-type": "application/wasm" } }) });
})();

const CALLS = new Set(["new_document", "rebase", "export_step"]);

onmessage = async ({ data: { id, call, args } }) => {
  try {
    await ready;
    if (!CALLS.has(call)) throw new Error(`no ${call}`);
    postMessage({ id, value: bridge[call](...args) });
  } catch (e) {
    postMessage({ id, error: String(e?.message ?? e) });
  }
};
